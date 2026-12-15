-- Phase 9 · Task 9.2: businesses subscribe and pay through Razorpay (§16.3).
--
--   subscription_quote(tenant, plan, cycle)           what it costs each cycle (subscription.view)
--   start_subscription_checkout(tenant, plan, cycle)  a pending subscription change, priced here
--                                                      (subscription.manage: owners)
--   attach_checkout_subscription(change, plan, sub)   the Razorpay plan and subscription made for it
--                                                      (service role)
--   apply_subscription_payment(provider, sub, pay)    a verified payment (webhook): activates the
--                                                      plan, or renews the period (service role)
--
-- The amount is computed here, never taken from the browser: the plan's price
-- for the cycle, the business's add-on modules at their prices, and GST
-- (billing.gst_rate_percent). A subscription is activated only by
-- apply_subscription_payment, which runs for a verified webhook; the checkout's
-- own success message only changes what the page shows.
--
-- Error codes: 42501 not allowed · P0002 unknown business, plan or checkout ·
-- MZ008 not possible now (business suspended, already paying online) ·
-- MZ011 invalid request

-- ── public.subscription_changes ────────────────────────────────────────────
create table public.subscription_changes (
  id                       uuid primary key default gen_random_uuid(),
  tenant_id                uuid not null references public.tenants (id) on delete restrict,
  -- subscribe: start paying (from a trial, a plan set by hand, or after expiry).
  -- Upgrades and downgrades come with Task 9.4.
  kind                     text not null default 'subscribe',
  plan_id                  uuid not null references platform.plans (id) on delete restrict,
  billing_cycle            text not null,
  currency                 char(3) not null default 'INR',
  -- Charged every cycle: [{ type: plan | module, key, name, amount }], GST-exclusive.
  lines                    jsonb not null,
  subtotal                 numeric(18, 2) not null,
  tax_rate                 numeric(5, 2) not null,
  tax_amount               numeric(18, 2) not null,
  total                    numeric(18, 2) not null,
  -- pending: waiting for the payment · paid · abandoned: another checkout replaced it
  status                   text not null default 'pending',
  provider                 text not null default 'razorpay',
  provider_plan_id         text,
  provider_subscription_id text,
  -- The subscription it activated, once paid.
  subscription_id          uuid,
  paid_at                  timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  created_by               uuid references auth.users (id) on delete set null,

  constraint subscription_changes_tenant_id_id_key unique (tenant_id, id),
  constraint subscription_changes_subscription_fkey foreign key (tenant_id, subscription_id)
    references public.subscriptions (tenant_id, id) on delete restrict,
  constraint subscription_changes_kind_check check (kind in ('subscribe')),
  constraint subscription_changes_billing_cycle_check check (billing_cycle in ('monthly', 'yearly')),
  constraint subscription_changes_currency_format check (currency ~ '^[A-Z]{3}$'),
  constraint subscription_changes_lines_array check (jsonb_typeof(lines) = 'array'),
  constraint subscription_changes_amounts check (
    subtotal > 0 and tax_rate between 0 and 100 and tax_amount >= 0 and total = subtotal + tax_amount
  ),
  constraint subscription_changes_status_check check (status in ('pending', 'paid', 'abandoned')),
  constraint subscription_changes_provider_check check (provider in ('razorpay', 'stripe')),
  constraint subscription_changes_paid_check check (
    (status = 'paid') = (paid_at is not null and subscription_id is not null)
  )
);

create unique index subscription_changes_provider_subscription_idx
  on public.subscription_changes (provider, provider_subscription_id)
  where provider_subscription_id is not null;
create index subscription_changes_tenant_created_idx
  on public.subscription_changes (tenant_id, created_at desc);
create index subscription_changes_plan_id_idx on public.subscription_changes (plan_id);

create trigger set_updated_at before update on public.subscription_changes
  for each row execute function app_private.set_updated_at();

comment on table public.subscription_changes is
  'A business choosing a plan to pay for online (§16.3): priced here, paid through the provider, applied by apply_subscription_payment.';

-- ── public.subscription_payments ───────────────────────────────────────────
create table public.subscription_payments (
  id                       uuid primary key default gen_random_uuid(),
  tenant_id                uuid not null references public.tenants (id) on delete restrict,
  subscription_id          uuid not null,
  -- The checkout it paid for (the first payment); null for renewals.
  change_id                uuid,
  provider                 text not null,
  provider_payment_id      text not null,
  provider_subscription_id text,
  provider_invoice_id      text,
  -- As charged: GST included.
  amount                   numeric(18, 2) not null,
  currency                 char(3) not null,
  method                   text,
  -- The period it paid for (null when it reactivated nothing).
  period_start             timestamptz,
  period_end               timestamptz,
  paid_at                  timestamptz not null,
  created_at               timestamptz not null default now(),

  constraint subscription_payments_tenant_id_id_key unique (tenant_id, id),
  constraint subscription_payments_provider_payment_key unique (provider, provider_payment_id),
  constraint subscription_payments_subscription_fkey foreign key (tenant_id, subscription_id)
    references public.subscriptions (tenant_id, id) on delete restrict,
  constraint subscription_payments_change_fkey foreign key (tenant_id, change_id)
    references public.subscription_changes (tenant_id, id) on delete restrict,
  constraint subscription_payments_provider_check check (provider in ('razorpay', 'stripe')),
  constraint subscription_payments_amount_non_negative check (amount >= 0),
  constraint subscription_payments_currency_format check (currency ~ '^[A-Z]{3}$'),
  constraint subscription_payments_period_order check (period_end is null or period_end > period_start)
);

create index subscription_payments_tenant_paid_idx
  on public.subscription_payments (tenant_id, paid_at desc);

comment on table public.subscription_payments is
  'Payments for the platform subscription, recorded from verified webhooks (one row per provider payment).';

-- ── Access ─────────────────────────────────────────────────────────────────
alter table public.subscription_changes enable row level security;
alter table public.subscription_payments enable row level security;

grant select on public.subscription_changes, public.subscription_payments to authenticated;
grant select, insert, update, delete on public.subscription_changes, public.subscription_payments
  to service_role;

create policy subscription_changes_select_permitted on public.subscription_changes
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.subscription.view')));
create policy subscription_payments_select_permitted on public.subscription_payments
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.subscription.view')));

-- ── Helpers ────────────────────────────────────────────────────────────────
-- GST on platform subscriptions, in percent (platform setting; 18 if unset).
create or replace function app_private.gst_rate()
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select (s.value #>> '{}')::numeric from platform.platform_settings s
     where s.key = 'billing.gst_rate_percent'),
    18)
$$;

-- "₹1,17,882.50", "₹11,790": rupees as people in India write them.
create or replace function app_private.format_inr(p_amount numeric)
returns text
language sql
stable
set search_path = ''
as $$
  select '₹' || case when p_amount = trunc(p_amount)
                     then to_char(p_amount, 'FM99,99,99,99,99,990')
                     else to_char(p_amount, 'FM99,99,99,99,99,990.00') end
$$;

-- What the plan costs the business each cycle: the plan's price, the add-on
-- modules it has now (those the plan doesn't include) and GST.
create or replace function app_private.subscription_quote(
  p_tenant_id uuid, p_plan_key text, p_billing_cycle text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_plan     platform.plans%rowtype;
  v_price    numeric;
  v_rate     numeric := app_private.gst_rate();
  v_lines    jsonb;
  v_subtotal numeric;
  v_tax      numeric;
begin
  if p_billing_cycle is null or p_billing_cycle not in ('monthly', 'yearly') then
    raise exception 'billing cycle must be monthly or yearly' using errcode = 'MZ011';
  end if;
  select * into v_plan from platform.plans p
  where p.key = p_plan_key and p.is_active and p.is_public and not p.is_custom;
  if not found then
    raise exception 'that plan can''t be bought online' using errcode = 'P0002';
  end if;
  select pp.amount into v_price from platform.plan_prices pp
  where pp.plan_id = v_plan.id and pp.billing_cycle = p_billing_cycle and pp.currency = 'INR'
    and pp.valid_to is null;
  if coalesce(v_price, 0) <= 0 then
    raise exception 'the % plan has no % price', v_plan.name, p_billing_cycle using errcode = 'MZ011';
  end if;

  select jsonb_build_array(jsonb_build_object('type', 'plan', 'key', v_plan.key, 'name', v_plan.name,
                                              'amount', v_price))
         || coalesce(jsonb_agg(jsonb_build_object('type', 'module', 'key', m.key, 'name', m.name,
                                                  'amount', coalesce(mp.amount, 0))
                               order by m.sort, m.key), '[]'::jsonb)
    into v_lines
  from public.subscriptions s
  join public.subscription_items si on si.subscription_id = s.id and si.item_type = 'module'
  join platform.modules m on m.key = si.ref_key
  left join platform.module_prices mp
    on mp.module_key = m.key and mp.billing_cycle = p_billing_cycle and mp.currency = 'INR'
   and mp.valid_to is null
  where s.tenant_id = p_tenant_id and s.status not in ('expired', 'closed')
    and not exists (select 1 from platform.plan_modules pm
                    where pm.plan_id = v_plan.id and pm.module_key = m.key);

  select sum((l ->> 'amount')::numeric) into v_subtotal from jsonb_array_elements(v_lines) l;
  v_tax := round(v_subtotal * v_rate / 100, 2);
  return jsonb_build_object(
    'plan_key', v_plan.key,
    'plan_name', v_plan.name,
    'billing_cycle', p_billing_cycle,
    'currency', 'INR',
    'lines', v_lines,
    'subtotal', v_subtotal,
    'tax_rate', v_rate,
    'tax_amount', v_tax,
    'total', v_subtotal + v_tax
  );
end;
$$;

create or replace function app_private.checkout_json(
  p_change public.subscription_changes, p_reused boolean, p_abandoned text[]
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'change_id', p_change.id,
    'reused', p_reused,
    'provider_subscription_id', p_change.provider_subscription_id,
    'plan_key', p.key,
    'plan_name', p.name,
    'billing_cycle', p_change.billing_cycle,
    'currency', p_change.currency,
    'lines', p_change.lines,
    'subtotal', p_change.subtotal,
    'tax_rate', p_change.tax_rate,
    'tax_amount', p_change.tax_amount,
    'total', p_change.total,
    'abandoned_provider_subscription_ids', to_jsonb(coalesce(p_abandoned, '{}'::text[]))
  )
  from platform.plans p where p.id = p_change.plan_id
$$;

revoke all on function app_private.gst_rate() from public;
revoke all on function app_private.format_inr(numeric) from public;
revoke all on function app_private.subscription_quote(uuid, text, text) from public;
revoke all on function app_private.checkout_json(public.subscription_changes, boolean, text[]) from public;

-- ── subscription_quote ─────────────────────────────────────────────────────
create or replace function public.subscription_quote(
  p_tenant_id uuid, p_plan_key text, p_billing_cycle text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.subscription.view');
  return app_private.subscription_quote(p_tenant_id, p_plan_key, p_billing_cycle);
end;
$$;

-- ── start_subscription_checkout ────────────────────────────────────────────
-- A pending change, priced here. The same choice again within a day (a second
-- click, a reload) returns the same checkout, so the business doesn't get a
-- second provider subscription; another choice replaces the pending one
-- (abandoned), and the caller cancels its provider subscription.
create or replace function public.start_subscription_checkout(
  p_tenant_id uuid, p_plan_key text, p_billing_cycle text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := (select auth.uid());
  v_sub       public.subscriptions%rowtype;
  v_quote     jsonb;
  v_plan_id   uuid;
  v_change    public.subscription_changes%rowtype;
  v_abandoned text[];
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.subscription.manage');
  if not exists (select 1 from public.tenants t where t.id = p_tenant_id and t.status = 'active') then
    raise exception 'this business is suspended' using errcode = 'MZ008';
  end if;
  -- Locks the live subscription: one checkout at a time per business.
  v_sub := app_private.live_subscription(p_tenant_id);
  if v_sub.provider = 'razorpay' and v_sub.status in ('active', 'past_due') then
    raise exception 'you already pay online; changing the plan comes later' using errcode = 'MZ008';
  end if;

  v_quote := app_private.subscription_quote(p_tenant_id, p_plan_key, p_billing_cycle);
  select p.id into v_plan_id from platform.plans p where p.key = p_plan_key;

  select * into v_change from public.subscription_changes c
  where c.tenant_id = p_tenant_id and c.status = 'pending' and c.plan_id = v_plan_id
    and c.billing_cycle = p_billing_cycle and c.total = (v_quote ->> 'total')::numeric
    and c.provider_subscription_id is not null and c.created_at > now() - interval '24 hours'
  order by c.created_at desc
  limit 1;
  if found then
    return app_private.checkout_json(v_change, true, '{}');
  end if;

  with replaced as (
    update public.subscription_changes c set status = 'abandoned'
    where c.tenant_id = p_tenant_id and c.status = 'pending'
    returning c.provider_subscription_id
  )
  select coalesce(array_agg(r.provider_subscription_id)
                    filter (where r.provider_subscription_id is not null), '{}')
    into v_abandoned
  from replaced r;

  insert into public.subscription_changes
    (tenant_id, kind, plan_id, billing_cycle, currency, lines, subtotal, tax_rate, tax_amount, total, created_by)
  values (p_tenant_id, 'subscribe', v_plan_id, p_billing_cycle, 'INR', v_quote -> 'lines',
          (v_quote ->> 'subtotal')::numeric, (v_quote ->> 'tax_rate')::numeric,
          (v_quote ->> 'tax_amount')::numeric, (v_quote ->> 'total')::numeric, v_user)
  returning * into v_change;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'subscription.checkout_started',
    'subscription_change', v_change.id::text,
    jsonb_build_object('plan_key', p_plan_key, 'billing_cycle', p_billing_cycle, 'total', v_change.total));
  return app_private.checkout_json(v_change, false, v_abandoned);
end;
$$;

-- ── attach_checkout_subscription ───────────────────────────────────────────
create or replace function public.attach_checkout_subscription(
  p_change_id uuid, p_provider_plan_id text, p_provider_subscription_id text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.subscription_changes c
     set provider_plan_id = p_provider_plan_id, provider_subscription_id = p_provider_subscription_id
   where c.id = p_change_id and c.status = 'pending' and c.provider_subscription_id is null;
  if not found then
    raise exception 'checkout not found, or already started' using errcode = 'P0002';
  end if;
end;
$$;

-- ── apply_subscription_payment ─────────────────────────────────────────────
-- A captured payment for a provider subscription, from a verified webhook.
--   p_subscription { id, current_start, current_end }   (timestamps or null)
--   p_payment      { id, amount, currency, method, invoice_id, paid_at }   (amount in rupees)
-- The first payment of a checkout puts the business on that plan and cycle:
-- its live subscription becomes active with the paid period (a trial ends,
-- grace and read-only are cleared), or a new one starts after expiry. Later
-- payments of the same provider subscription renew the period (never moving
-- it back). One row per provider payment: a repeat is 'duplicate'.
-- Returns { status: applied | duplicate | unknown | inactive, kind: subscribed |
-- renewed, tenant_id, subscription_id, replaced_provider_subscription_id }.
create or replace function public.apply_subscription_payment(
  p_provider text, p_subscription jsonb, p_payment jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_provider_sub text := p_subscription ->> 'id';
  v_payment_id   text := p_payment ->> 'id';
  v_amount       numeric := (p_payment ->> 'amount')::numeric;
  v_paid_at      timestamptz := coalesce((p_payment ->> 'paid_at')::timestamptz, now());
  v_cur_start    timestamptz := (p_subscription ->> 'current_start')::timestamptz;
  v_cur_end      timestamptz := (p_subscription ->> 'current_end')::timestamptz;
  v_change       public.subscription_changes%rowtype;
  v_sub          public.subscriptions%rowtype;
  v_plan         platform.plans%rowtype;
  v_tenant       uuid;
  v_start        timestamptz;
  v_end          timestamptz;
  v_replaced     text;
  v_kind         text;
  v_inserted     uuid;
  v_tz           text;
  v_owner        uuid;
begin
  if v_provider_sub is null or v_payment_id is null or v_amount is null then
    raise exception 'the payment, its amount and the subscription are required' using errcode = 'MZ011';
  end if;
  if exists (select 1 from public.subscription_payments sp
             where sp.provider = p_provider and sp.provider_payment_id = v_payment_id) then
    return jsonb_build_object('status', 'duplicate');
  end if;

  select * into v_change from public.subscription_changes c
  where c.provider = p_provider and c.provider_subscription_id = v_provider_sub
  for update;

  if found and v_change.status <> 'paid' then
    -- The first payment of a checkout: the business is on that plan now.
    v_tenant := v_change.tenant_id;
    v_sub := app_private.live_subscription(v_tenant);
    select * into v_plan from platform.plans p where p.id = v_change.plan_id;
    v_start := coalesce(v_cur_start, v_paid_at);
    v_end := coalesce(v_cur_end, v_start + case v_change.billing_cycle
                                             when 'yearly' then interval '1 year'
                                             else interval '1 month' end);
    if v_sub.provider = p_provider and v_sub.provider_subscription_id is distinct from v_provider_sub then
      v_replaced := v_sub.provider_subscription_id;
    end if;

    if v_sub.id is null then
      insert into public.subscriptions (tenant_id, plan_id, status, billing_cycle, current_period_start,
                                        current_period_end, provider, provider_subscription_id, created_by)
      values (v_tenant, v_plan.id, 'active', v_change.billing_cycle, v_start, v_end, p_provider,
              v_provider_sub, v_change.created_by)
      returning * into v_sub;
    else
      update public.subscriptions s set
        plan_id = v_plan.id, billing_cycle = v_change.billing_cycle, status = 'active',
        current_period_start = v_start, current_period_end = v_end,
        grace_ends_at = null, read_only_ends_at = null, cancel_at_period_end = false,
        provider = p_provider, provider_subscription_id = v_provider_sub, updated_by = null
      where s.id = v_sub.id
      returning * into v_sub;
    end if;

    -- What it pays for: the plan and the add-ons priced in the checkout.
    delete from public.subscription_items si
    where si.subscription_id = v_sub.id
      and (si.item_type = 'plan'
           or (si.item_type = 'module' and si.ref_key not in (
                 select l ->> 'key' from jsonb_array_elements(v_change.lines) l
                 where l ->> 'type' = 'module')));
    insert into public.subscription_items (tenant_id, subscription_id, item_type, ref_key, unit_amount)
    select v_tenant, v_sub.id, l ->> 'type', l ->> 'key', (l ->> 'amount')::numeric
    from jsonb_array_elements(v_change.lines) l
    on conflict (subscription_id, item_type, ref_key) do update set unit_amount = excluded.unit_amount;

    update public.subscription_changes c
       set status = 'paid', subscription_id = v_sub.id, paid_at = v_paid_at
     where c.id = v_change.id;
    v_kind := 'subscribed';
  else
    -- A renewal: the same provider subscription charged again.
    select * into v_sub from public.subscriptions s
    where s.provider = p_provider and s.provider_subscription_id = v_provider_sub
    for update;
    if not found then
      return jsonb_build_object('status', 'unknown');
    end if;
    v_tenant := v_sub.tenant_id;
    select * into v_plan from platform.plans p where p.id = v_sub.plan_id;

    if v_sub.status in ('expired', 'closed') then
      v_kind := 'inactive';
    else
      if v_cur_end is not null and v_cur_end > v_sub.current_period_end then
        v_start := coalesce(v_cur_start, v_sub.current_period_end);
        v_end := v_cur_end;
      else
        v_start := v_sub.current_period_start;
        v_end := v_sub.current_period_end;
      end if;
      update public.subscriptions s set
        status = 'active', current_period_start = v_start, current_period_end = v_end,
        grace_ends_at = null, read_only_ends_at = null, updated_by = null
      where s.id = v_sub.id
      returning * into v_sub;
      v_kind := 'renewed';
    end if;
  end if;

  insert into public.subscription_payments
    (tenant_id, subscription_id, change_id, provider, provider_payment_id, provider_subscription_id,
     provider_invoice_id, amount, currency, method, period_start, period_end, paid_at)
  values (v_tenant, v_sub.id, case when v_kind = 'subscribed' then v_change.id end, p_provider,
          v_payment_id, v_provider_sub, p_payment ->> 'invoice_id', v_amount,
          coalesce(p_payment ->> 'currency', 'INR'), p_payment ->> 'method',
          case when v_kind <> 'inactive' then v_sub.current_period_start end,
          case when v_kind <> 'inactive' then v_sub.current_period_end end, v_paid_at)
  on conflict (provider, provider_payment_id) do nothing
  returning id into v_inserted;
  if v_inserted is null then
    -- The same payment delivered twice at once: the other one recorded it.
    return jsonb_build_object('status', 'duplicate');
  end if;

  insert into public.subscription_events
    (tenant_id, subscription_id, event_type, from_status, to_status, payload, actor_id)
  values (v_tenant, v_sub.id, 'payment_received', v_sub.status, v_sub.status,
          jsonb_build_object('provider', p_provider, 'payment_id', v_payment_id, 'amount', v_amount,
                             'kind', v_kind, 'period_end', v_sub.current_period_end),
          null);
  perform app_private.record_audit(v_tenant, 'system', null, 'subscription.payment_received',
    'subscription', v_sub.id::text,
    jsonb_build_object('provider', p_provider, 'payment_id', v_payment_id, 'amount', v_amount,
                       'kind', v_kind, 'plan_key', v_plan.key, 'period_end', v_sub.current_period_end));

  if v_kind <> 'inactive' then
    perform app_private.recompute_entitlements(v_tenant);
    select coalesce(ts.timezone, 'Asia/Kolkata') into v_tz
    from public.tenant_settings ts where ts.tenant_id = v_tenant;
    for v_owner in
      select tu.user_id from public.tenant_users tu
      where tu.tenant_id = v_tenant and tu.is_owner and tu.status = 'active'
    loop
      perform app_private.enqueue_notification(v_tenant, 'subscription.payment_received', 'in_app',
        v_owner, null,
        jsonb_build_object(
          'amount', app_private.format_inr(v_amount),
          'plan_name', v_plan.name,
          'paid_until', to_char(v_sub.current_period_end at time zone coalesce(v_tz, 'Asia/Kolkata'),
                                'FMDD FMMonth YYYY'),
          'link', '/settings/subscription'),
        p_dedupe_key => 'subscription.payment_received:' || v_payment_id || ':' || v_owner);
    end loop;
  end if;

  return jsonb_build_object(
    'status', case v_kind when 'inactive' then 'inactive' else 'applied' end,
    'kind', v_kind,
    'tenant_id', v_tenant,
    'subscription_id', v_sub.id,
    'replaced_provider_subscription_id', v_replaced
  );
end;
$$;

revoke all on function public.subscription_quote(uuid, text, text) from public, anon;
revoke all on function public.start_subscription_checkout(uuid, text, text) from public, anon;
revoke all on function public.attach_checkout_subscription(uuid, text, text) from public, anon, authenticated;
revoke all on function public.apply_subscription_payment(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.subscription_quote(uuid, text, text) to authenticated;
grant execute on function public.start_subscription_checkout(uuid, text, text) to authenticated;
grant execute on function public.attach_checkout_subscription(uuid, text, text) to service_role;
grant execute on function public.apply_subscription_payment(text, jsonb, jsonb) to service_role;

-- ── Template ───────────────────────────────────────────────────────────────
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('subscription.payment_received', 'in_app', 'en', 'Payment received',
   'We received {{amount}} for your {{plan_name}} plan. It is paid until {{paid_until}}.');
