-- Phase 9 · Task 9.4: changing plan and cancelling in the app (§16.3).
--
--   subscription_quote(tenant, plan, cycle)           also says how the change would happen
--   start_subscription_checkout(tenant, plan, cycle)  subscribe · upgrade · scheduled (below)
--   confirm_scheduled_change(provider, sub)           the owner authorised a scheduled change
--   cancel_subscription(tenant)                       cancel at the end of the period (owners)
--   resume_subscription(tenant)                       undo it, for a plan paid by hand (owners)
--   subscriptions_to_stop()                           provider subscriptions not to renew
--   mark_provider_cancel_requested(sub, provider sub) the provider was told
--   claim_subscription_refunds(ids, limit)            upgrade credits to refund
--   finish_subscription_refund(refund, provider id, error)
--
-- Razorpay can't change the plan of a subscription paid by UPI or e-mandate,
-- so every change is a new Razorpay subscription that replaces the old one.
-- For a business paying through Razorpay, with its period running:
--   upgrade    a plan ranked higher (platform.plans.sort): starts now and is charged in
--              full; the unused part of the last payment is refunded
--              (billing.upgrade_credit_percent of it; 100 unless set)
--   scheduled  a lower plan, the same plan on the other cycle, or keeping a cancelled
--              subscription: starts when the paid period ends. The owner authorises
--              the payment now; the old Razorpay subscription stops at its cycle end.
-- Everything else (a trial, a plan paid by hand, past due, after expiry) is
-- subscribe (Task 9.2): starts now, charged in full.
--
-- A plan whose limits are below what the business uses now is refused (MZ026,
-- the metrics in the error detail): nothing is deleted to fit (§16.3).
--
-- Error codes: 42501 not allowed · P0002 unknown business, plan or checkout ·
-- MZ008 not possible now · MZ011 invalid request · MZ026 usage over the plan's limits

-- ── Schema ─────────────────────────────────────────────────────────────────
alter table public.subscription_changes drop constraint subscription_changes_kind_check;
alter table public.subscription_changes drop constraint subscription_changes_status_check;
alter table public.subscription_changes
  add column starts_at timestamptz,
  add column authorized_at timestamptz,
  add column replaces_provider_subscription_id text;
alter table public.subscription_changes
  add constraint subscription_changes_kind_check check (kind in ('subscribe', 'upgrade', 'scheduled')),
  -- cancelled: an authorised scheduled change that won't start (replaced, or the plan was cancelled)
  add constraint subscription_changes_status_check
    check (status in ('pending', 'paid', 'abandoned', 'cancelled')),
  add constraint subscription_changes_scheduled_start check ((kind = 'scheduled') = (starts_at is not null)),
  add constraint subscription_changes_authorized_scheduled check (authorized_at is null or kind = 'scheduled');

comment on column public.subscription_changes.starts_at is
  'scheduled: when the new plan starts (the end of the period paid for).';
comment on column public.subscription_changes.authorized_at is
  'scheduled: when the owner authorised the payment; the old provider subscription then stops at its cycle end.';
comment on column public.subscription_changes.replaces_provider_subscription_id is
  'scheduled: the provider subscription it takes over from.';

alter table public.subscriptions add column provider_cancel_requested_at timestamptz;
comment on column public.subscriptions.provider_cancel_requested_at is
  'When the provider was told not to renew provider_subscription_id (or ended it itself).';
-- Ended at Razorpay before this migration (Task 9.3).
update public.subscriptions set provider_cancel_requested_at = updated_at
where cancel_at_period_end and provider <> 'manual' and status not in ('expired', 'closed');

-- ── public.subscription_refunds ────────────────────────────────────────────
create table public.subscription_refunds (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete restrict,
  -- The payment refunded, in part.
  payment_id         uuid not null,
  -- The upgrade it credits.
  change_id          uuid,
  -- upgrade_credit: the unused part of the period paid for before an upgrade
  reason             text not null default 'upgrade_credit',
  amount             numeric(18, 2) not null,
  currency           char(3) not null,
  -- pending → processing (being sent) → processed · failed (gave up: see last_error)
  status             text not null default 'pending',
  provider           text not null,
  provider_refund_id text,
  attempts           integer not null default 0,
  last_error         text,
  claimed_at         timestamptz,
  processed_at       timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint subscription_refunds_tenant_id_id_key unique (tenant_id, id),
  constraint subscription_refunds_payment_fkey foreign key (tenant_id, payment_id)
    references public.subscription_payments (tenant_id, id) on delete restrict,
  constraint subscription_refunds_change_fkey foreign key (tenant_id, change_id)
    references public.subscription_changes (tenant_id, id) on delete restrict,
  constraint subscription_refunds_reason_check check (reason in ('upgrade_credit')),
  constraint subscription_refunds_amount_positive check (amount > 0),
  constraint subscription_refunds_currency_format check (currency ~ '^[A-Z]{3}$'),
  constraint subscription_refunds_status_check
    check (status in ('pending', 'processing', 'processed', 'failed')),
  constraint subscription_refunds_provider_check check (provider in ('razorpay', 'stripe')),
  constraint subscription_refunds_processed_check
    check ((status = 'processed') = (provider_refund_id is not null and processed_at is not null))
);

create unique index subscription_refunds_change_idx
  on public.subscription_refunds (change_id) where change_id is not null;
create unique index subscription_refunds_provider_refund_idx
  on public.subscription_refunds (provider, provider_refund_id) where provider_refund_id is not null;
create index subscription_refunds_tenant_created_idx
  on public.subscription_refunds (tenant_id, created_at desc);
create index subscription_refunds_open_idx
  on public.subscription_refunds (created_at) where status in ('pending', 'processing');

create trigger set_updated_at before update on public.subscription_refunds
  for each row execute function app_private.set_updated_at();

comment on table public.subscription_refunds is
  'Refunds of platform subscription payments, sent to the provider by the server (upgrade credits).';

alter table public.subscription_refunds enable row level security;
grant select on public.subscription_refunds to authenticated;
grant select, insert, update, delete on public.subscription_refunds to service_role;
create policy subscription_refunds_select_permitted on public.subscription_refunds
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.subscription.view')));

-- ── Setting: how much of the unused period an upgrade credits ──────────────
insert into platform.platform_settings (key, value, description) values
  ('billing.upgrade_credit_percent', '100'::jsonb,
   'On an upgrade, the share (%) of the unused paid period refunded. 100: fully prorated; 0: none.')
on conflict (key) do nothing;

-- Unchanged from 20261201103536 except billing.upgrade_credit_percent.
create or replace function app_private.check_setting_value(p_key text, p_value jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_ok boolean;
begin
  -- Nested CASE, not AND: SQL does not promise to check the type before the cast.
  v_ok := case p_key
    when 'billing.gst_rate_percent' then
      case when jsonb_typeof(p_value) = 'number'
           then (p_value #>> '{}')::numeric between 0 and 100 else false end
    when 'billing.upgrade_credit_percent' then
      case when jsonb_typeof(p_value) = 'number'
           then (p_value #>> '{}')::numeric between 0 and 100 else false end
    when 'tenants.max_owned_per_user' then
      case when jsonb_typeof(p_value) = 'number'
           then (p_value #>> '{}')::numeric = trunc((p_value #>> '{}')::numeric)
                and (p_value #>> '{}')::numeric between 1 and 100
           else false end
    when 'email.sender_name' then
      jsonb_typeof(p_value) = 'string' and char_length(btrim(p_value #>> '{}')) between 1 and 60
      and (p_value #>> '{}') !~ '[<>"\r\n]'
    when 'support.email' then
      jsonb_typeof(p_value) = 'null'
      or (jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
    when 'support.phone' then
      jsonb_typeof(p_value) = 'null'
      or (jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~ '^\+?[0-9 ]{7,20}$')
    when 'ops.maintenance_banner' then
      case when jsonb_typeof(p_value) = 'object'
                and jsonb_typeof(p_value -> 'enabled') = 'boolean'
                and jsonb_typeof(p_value -> 'message') = 'string'
           then (select count(*) from jsonb_object_keys(p_value) k where k not in ('enabled', 'message', 'level')) = 0
                and char_length(p_value ->> 'message') <= 300
                and coalesce(p_value ->> 'level', '') in ('info', 'warning', 'critical')
                and (not (p_value ->> 'enabled')::boolean or char_length(btrim(p_value ->> 'message')) > 0)
           else false end
    else null
  end;
  if v_ok is null then
    raise exception 'unknown setting %', p_key using errcode = 'P0002';
  end if;
  if not v_ok then
    raise exception 'that is not a valid value for %', p_key using errcode = 'MZ011';
  end if;
end;
$$;

-- ── Helpers ────────────────────────────────────────────────────────────────
-- What the business uses now beyond a plan's hard limits: [{ metric, name, used, limit }].
-- Counts only (users, branches, customers, storage): monthly counters start
-- again each month, and modules beyond a plan are switched off, not counted.
-- The plan's limits, or the business's own override, plus its quota packs.
create or replace function app_private.usage_over_limits(p_tenant_id uuid, p_plan_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with used as (
    select u.key as metric_key, u.value::numeric as used
    from jsonb_each_text(app_private.current_usage(p_tenant_id)) u
  ),
  limits as (
    select um.key as metric_key, um.name,
           case when o.metric_key is not null then o.hard_limit else pl.hard_limit end
           + coalesce((
               select sum(si.quantity)
               from public.subscriptions s
               join public.subscription_items si on si.subscription_id = s.id
               where s.tenant_id = p_tenant_id and s.status not in ('expired', 'closed')
                 and si.item_type = 'quota_pack' and si.ref_key = um.key), 0) as hard
    from platform.usage_metrics um
    left join platform.plan_limits pl on pl.plan_id = p_plan_id and pl.metric_key = um.key
    left join public.tenant_limit_overrides o
      on o.tenant_id = p_tenant_id and o.metric_key = um.key
     and (o.expires_at is null or o.expires_at > now())
    where um.type = 'gauge' and um.key <> 'active_modules'
  )
  select coalesce(jsonb_agg(jsonb_build_object('metric', l.metric_key, 'name', l.name,
                                               'used', u.used, 'limit', l.hard)
                            order by l.metric_key), '[]'::jsonb)
  from limits l
  join used u on u.metric_key = l.metric_key
  where l.hard is not null and u.used > l.hard
$$;

-- The payment for the subscription's current period (null fields when none).
create or replace function app_private.period_payment(p_sub public.subscriptions)
returns public.subscription_payments
language sql
stable
security definer
set search_path = ''
as $$
  select sp.* from public.subscription_payments sp
  where sp.subscription_id = p_sub.id and sp.provider = p_sub.provider
    and sp.provider_subscription_id = p_sub.provider_subscription_id
    and sp.period_end = p_sub.current_period_end
  order by sp.paid_at desc
  limit 1
$$;

-- What an upgrade at p_at credits back from the payment for the period: its
-- unused share, times billing.upgrade_credit_percent, less refunds already
-- made from it. Below ₹1 (the smallest refund) it is 0.
create or replace function app_private.upgrade_credit(p_payment public.subscription_payments, p_at timestamptz)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_percent numeric := coalesce(
    (select (s.value #>> '{}')::numeric from platform.platform_settings s
     where s.key = 'billing.upgrade_credit_percent'), 100);
  v_credit  numeric;
begin
  if p_payment.id is null or p_payment.period_start is null or p_payment.period_end <= p_at then
    return 0;
  end if;
  v_credit := round(
      p_payment.amount * v_percent / 100
      * extract(epoch from p_payment.period_end - greatest(p_at, p_payment.period_start))
      / extract(epoch from p_payment.period_end - p_payment.period_start), 2)
    - coalesce((select sum(r.amount) from public.subscription_refunds r
                where r.payment_id = p_payment.id and r.status <> 'failed'), 0);
  return case when v_credit >= 1 then v_credit else 0 end;
end;
$$;

-- How choosing a plan and cycle would happen for the live subscription:
-- kind subscribe | upgrade | scheduled | current (already on it), when a
-- scheduled one starts, and the credit an upgrade now would bring.
create or replace function app_private.change_terms(
  p_sub public.subscriptions, p_plan_id uuid, p_billing_cycle text,
  out kind text, out starts_at timestamptz, out credit numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_new_rank integer;
  v_cur_rank integer;
begin
  credit := 0;
  if p_sub.id is null or p_sub.provider = 'manual' or p_sub.status <> 'active'
     or p_sub.current_period_end <= now() then
    kind := 'subscribe';
    return;
  end if;
  select p.sort into v_new_rank from platform.plans p where p.id = p_plan_id;
  select p.sort into v_cur_rank from platform.plans p where p.id = p_sub.plan_id;
  if v_new_rank > v_cur_rank then
    kind := 'upgrade';
    credit := app_private.upgrade_credit(app_private.period_payment(p_sub), now());
  elsif p_plan_id = p_sub.plan_id and p_billing_cycle = p_sub.billing_cycle
        and not p_sub.cancel_at_period_end and p_sub.provider_cancel_requested_at is null then
    kind := 'current';
  else
    kind := 'scheduled';
    starts_at := p_sub.current_period_end;
  end if;
end;
$$;

-- Unchanged from 20261216090000 except kind and starts_at.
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
    'kind', p_change.kind,
    'starts_at', p_change.starts_at,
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

revoke all on function app_private.usage_over_limits(uuid, uuid) from public;
revoke all on function app_private.period_payment(public.subscriptions) from public;
revoke all on function app_private.upgrade_credit(public.subscription_payments, timestamptz) from public;
revoke all on function app_private.change_terms(public.subscriptions, uuid, text) from public;

-- ── subscription_quote: the price, and how the change would happen ─────────
-- Adds kind, starts_at (scheduled), credit_estimate (upgrade: what would be
-- refunded if paid now) and over_limits (what stands in the way).
create or replace function public.subscription_quote(
  p_tenant_id uuid, p_plan_key text, p_billing_cycle text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_quote   jsonb;
  v_sub     public.subscriptions%rowtype;
  v_plan_id uuid;
  v_terms   record;
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.subscription.view');
  v_quote := app_private.subscription_quote(p_tenant_id, p_plan_key, p_billing_cycle);
  select p.id into v_plan_id from platform.plans p where p.key = p_plan_key;
  select * into v_sub from public.subscriptions s
  where s.tenant_id = p_tenant_id and s.status not in ('expired', 'closed');
  select * into v_terms from app_private.change_terms(v_sub, v_plan_id, p_billing_cycle);
  return v_quote || jsonb_build_object(
    'kind', v_terms.kind,
    'starts_at', v_terms.starts_at,
    'credit_estimate', v_terms.credit,
    'over_limits', app_private.usage_over_limits(p_tenant_id, v_plan_id));
end;
$$;

-- ── start_subscription_checkout ────────────────────────────────────────────
-- As in 20261217090000, plus the kind of change, and the usage check. An
-- authorised scheduled change stays until this one is paid or authorised.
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
  v_plan      platform.plans%rowtype;
  v_terms     record;
  v_over      jsonb;
  v_change    public.subscription_changes%rowtype;
  v_abandoned text[];
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.subscription.manage');
  if not exists (select 1 from public.tenants t where t.id = p_tenant_id and t.status = 'active') then
    raise exception 'this business is suspended' using errcode = 'MZ008';
  end if;
  -- Locks the live subscription: one checkout at a time per business.
  v_sub := app_private.live_subscription(p_tenant_id);
  v_quote := app_private.subscription_quote(p_tenant_id, p_plan_key, p_billing_cycle);
  select * into v_plan from platform.plans p where p.key = p_plan_key;

  select * into v_terms from app_private.change_terms(v_sub, v_plan.id, p_billing_cycle);
  if v_terms.kind = 'current' then
    raise exception 'you are on this plan already' using errcode = 'MZ008';
  end if;
  v_over := app_private.usage_over_limits(p_tenant_id, v_plan.id);
  if jsonb_array_length(v_over) > 0 then
    raise exception 'your business uses more than the % plan allows', v_plan.name
      using errcode = 'MZ026', detail = v_over::text;
  end if;

  select * into v_change from public.subscription_changes c
  where c.tenant_id = p_tenant_id and c.status = 'pending' and c.authorized_at is null
    and c.kind = v_terms.kind and c.starts_at is not distinct from v_terms.starts_at
    and c.plan_id = v_plan.id and c.billing_cycle = p_billing_cycle
    and c.total = (v_quote ->> 'total')::numeric
    and c.provider_subscription_id is not null and c.created_at > now() - interval '24 hours'
  order by c.created_at desc
  limit 1;
  if found then
    return app_private.checkout_json(v_change, true, '{}')
           || jsonb_build_object('credit_estimate', v_terms.credit);
  end if;

  with replaced as (
    update public.subscription_changes c set status = 'abandoned'
    where c.tenant_id = p_tenant_id and c.status = 'pending' and c.authorized_at is null
    returning c.provider_subscription_id
  )
  select coalesce(array_agg(r.provider_subscription_id)
                    filter (where r.provider_subscription_id is not null), '{}')
    into v_abandoned
  from replaced r;

  insert into public.subscription_changes
    (tenant_id, kind, plan_id, billing_cycle, currency, lines, subtotal, tax_rate, tax_amount, total,
     starts_at, created_by)
  values (p_tenant_id, v_terms.kind, v_plan.id, p_billing_cycle, 'INR', v_quote -> 'lines',
          (v_quote ->> 'subtotal')::numeric, (v_quote ->> 'tax_rate')::numeric,
          (v_quote ->> 'tax_amount')::numeric, (v_quote ->> 'total')::numeric, v_terms.starts_at, v_user)
  returning * into v_change;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'subscription.checkout_started',
    'subscription_change', v_change.id::text,
    jsonb_build_object('kind', v_terms.kind, 'plan_key', p_plan_key, 'billing_cycle', p_billing_cycle,
                       'total', v_change.total, 'starts_at', v_terms.starts_at));
  return app_private.checkout_json(v_change, false, v_abandoned)
         || jsonb_build_object('credit_estimate', v_terms.credit);
end;
$$;

-- ── confirm_scheduled_change ───────────────────────────────────────────────
-- The owner authorised the payment of a scheduled change (the checkout's
-- verified response, or subscription.authenticated). Once: the change is
-- authorised, other authorised scheduled changes are cancelled, a cancelled
-- subscription is kept (it continues on the new plan), and the owners are
-- told. Returns { status: confirmed | ignored | unknown, first, tenant_id,
-- change_id, subscription_id, stop_provider_subscription_id (to stop renewing
-- at its cycle end), cancel_provider_subscription_ids (to cancel now) }.
create or replace function public.confirm_scheduled_change(p_provider text, p_provider_subscription_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_change public.subscription_changes%rowtype;
  v_sub    public.subscriptions%rowtype;
  v_plan   platform.plans%rowtype;
  v_first  boolean := false;
  v_cancel text[] := '{}';
begin
  select * into v_change from public.subscription_changes c
  where c.provider = p_provider and c.provider_subscription_id = p_provider_subscription_id
  for update;
  if not found or v_change.kind <> 'scheduled' then
    return jsonb_build_object('status', 'unknown');
  end if;
  if v_change.status <> 'pending' then
    return jsonb_build_object('status', 'ignored', 'tenant_id', v_change.tenant_id, 'change_id', v_change.id);
  end if;
  v_sub := app_private.live_subscription(v_change.tenant_id);

  if v_change.authorized_at is null then
    v_first := true;
    update public.subscription_changes c
       set authorized_at = now(),
           replaces_provider_subscription_id = case when v_sub.provider = p_provider
                                                    then v_sub.provider_subscription_id end
     where c.id = v_change.id;

    with superseded as (
      update public.subscription_changes c set status = 'cancelled'
      where c.tenant_id = v_change.tenant_id and c.status = 'pending' and c.id <> v_change.id
        and c.authorized_at is not null
      returning c.provider_subscription_id
    )
    select coalesce(array_agg(s.provider_subscription_id)
                      filter (where s.provider_subscription_id is not null), '{}')
      into v_cancel
    from superseded s;

    -- Keeping a cancelled subscription: it continues on the scheduled plan.
    if v_sub.cancel_at_period_end then
      update public.subscriptions s set cancel_at_period_end = false, updated_by = null where s.id = v_sub.id;
    end if;
    if v_sub.id is not null then
      perform app_private.recompute_entitlements(v_change.tenant_id);
    end if;

    select * into v_plan from platform.plans p where p.id = v_change.plan_id;
    perform app_private.record_audit(v_change.tenant_id, 'system', null, 'subscription.change_scheduled',
      'subscription_change', v_change.id::text,
      jsonb_build_object('plan_key', v_plan.key, 'billing_cycle', v_change.billing_cycle,
                         'starts_at', v_change.starts_at, 'total', v_change.total));
    perform app_private.notify_owners(v_change.tenant_id, 'subscription.change_scheduled',
      jsonb_build_object('plan_name', v_plan.name,
                         'starts_on', app_private.tenant_date(v_change.tenant_id, v_change.starts_at),
                         'amount', app_private.format_inr(v_change.total),
                         'cycle', case v_change.billing_cycle when 'yearly' then 'year' else 'month' end),
      'subscription.change_scheduled:' || v_change.id);
  end if;

  return jsonb_build_object(
    'status', 'confirmed',
    'first', v_first,
    'tenant_id', v_change.tenant_id,
    'change_id', v_change.id,
    'subscription_id', v_sub.id,
    'stop_provider_subscription_id',
      case when v_sub.provider = p_provider and v_sub.provider_cancel_requested_at is null
                and v_sub.status in ('active', 'past_due')
           then v_sub.provider_subscription_id end,
    'cancel_provider_subscription_ids', to_jsonb(v_cancel));
end;
$$;

-- ── Stopping renewals at the provider ──────────────────────────────────────
-- Live provider subscriptions that must not renew (cancelled, or a scheduled
-- change takes over) and the provider wasn't told yet: [{ subscription_id,
-- tenant_id, provider, provider_subscription_id }].
create or replace function public.subscriptions_to_stop()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'subscription_id', s.id, 'tenant_id', s.tenant_id, 'provider', s.provider,
           'provider_subscription_id', s.provider_subscription_id)
         order by s.current_period_end), '[]'::jsonb)
  from public.subscriptions s
  where s.status in ('active', 'past_due') and s.provider <> 'manual'
    and s.provider_subscription_id is not null and s.provider_cancel_requested_at is null
    and s.current_period_end > now()
    and (s.cancel_at_period_end or exists (
      select 1 from public.subscription_changes c
      where c.tenant_id = s.tenant_id and c.kind = 'scheduled' and c.status = 'pending'
        and c.authorized_at is not null))
$$;

create or replace function public.mark_provider_cancel_requested(
  p_subscription_id uuid, p_provider_subscription_id text
)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.subscriptions s set provider_cancel_requested_at = now()
  where s.id = p_subscription_id and s.provider_subscription_id = p_provider_subscription_id
    and s.provider_cancel_requested_at is null
$$;

-- ── cancel_subscription / resume_subscription ──────────────────────────────
-- Cancels at the end of the period paid for: everything works until then.
-- Pending changes go too (a scheduled plan won't start). Returns
-- { status: cancelled | already, subscription_id, ends_at, provider,
--   stop_provider_subscription_id, cancel_provider_subscription_ids }.
create or replace function public.cancel_subscription(p_tenant_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_sub    public.subscriptions%rowtype;
  v_plan   platform.plans%rowtype;
  v_cancel text[];
  v_status text := 'already';
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.subscription.manage');
  v_sub := app_private.live_subscription(p_tenant_id);
  if v_sub.id is null or v_sub.status <> 'active' then
    raise exception 'there is no paid plan to cancel' using errcode = 'MZ008';
  end if;

  with dropped as (
    update public.subscription_changes c
       set status = case when c.authorized_at is null then 'abandoned' else 'cancelled' end
     where c.tenant_id = p_tenant_id and c.status = 'pending'
    returning c.provider_subscription_id
  )
  select coalesce(array_agg(d.provider_subscription_id)
                    filter (where d.provider_subscription_id is not null), '{}')
    into v_cancel
  from dropped d;

  if not v_sub.cancel_at_period_end then
    v_status := 'cancelled';
    update public.subscriptions s set cancel_at_period_end = true, updated_by = v_user
    where s.id = v_sub.id;
    perform app_private.recompute_entitlements(p_tenant_id);
    perform app_private.record_audit(p_tenant_id, 'user', v_user, 'subscription.cancel_scheduled',
      'subscription', v_sub.id::text,
      jsonb_build_object('source', 'in_app', 'period_end', v_sub.current_period_end));
    select * into v_plan from platform.plans p where p.id = v_sub.plan_id;
    perform app_private.notify_owners(p_tenant_id, 'subscription.cancel_scheduled',
      jsonb_build_object('plan_name', v_plan.name,
                         'ends_on', app_private.tenant_date(p_tenant_id, v_sub.current_period_end)),
      'subscription.cancel_scheduled:' || v_sub.id || ':' || extract(epoch from now())::bigint);
  end if;

  return jsonb_build_object(
    'status', v_status,
    'subscription_id', v_sub.id,
    'ends_at', v_sub.current_period_end,
    'provider', v_sub.provider,
    'stop_provider_subscription_id',
      case when v_sub.provider <> 'manual' and v_sub.provider_cancel_requested_at is null
           then v_sub.provider_subscription_id end,
    'cancel_provider_subscription_ids', to_jsonb(v_cancel));
end;
$$;

-- Undoes a cancellation, for a plan paid by hand. Razorpay can't renew a
-- subscription it was told to stop: there, choosing a plan schedules a new one.
create or replace function public.resume_subscription(p_tenant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_sub  public.subscriptions%rowtype;
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.subscription.manage');
  v_sub := app_private.live_subscription(p_tenant_id);
  if v_sub.id is null or v_sub.status <> 'active' or not v_sub.cancel_at_period_end
     or v_sub.current_period_end <= now() then
    raise exception 'there is no cancellation to undo' using errcode = 'MZ008';
  end if;
  if v_sub.provider <> 'manual' then
    raise exception 'a cancelled online payment can''t be restarted; choose a plan to keep it'
      using errcode = 'MZ008';
  end if;
  update public.subscriptions s set cancel_at_period_end = false, updated_by = v_user where s.id = v_sub.id;
  perform app_private.recompute_entitlements(p_tenant_id);
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'subscription.cancel_undone',
    'subscription', v_sub.id::text, jsonb_build_object('source', 'in_app'));
end;
$$;

-- ── Refunds of upgrade credits ─────────────────────────────────────────────
-- Claims refunds to send: the given ones, or the oldest pending (and those
-- claimed over 10 minutes ago, whose sender died). Returns [{ id, tenant_id,
-- provider, provider_payment_id, amount, currency, attempts }].
create or replace function public.claim_subscription_refunds(
  p_ids uuid[] default null, p_limit integer default 20
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with claimed as (
    update public.subscription_refunds r
       set status = 'processing', claimed_at = now(), attempts = r.attempts + 1
     where r.id in (
       select r2.id from public.subscription_refunds r2
       where (r2.status = 'pending'
              or (r2.status = 'processing' and r2.claimed_at < now() - interval '10 minutes'))
         and (p_ids is null or r2.id = any (p_ids))
       order by r2.created_at
       limit greatest(coalesce(p_limit, 20), 1)
       for update skip locked)
    returning r.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'tenant_id', c.tenant_id, 'provider', c.provider,
           'provider_payment_id', p.provider_payment_id, 'amount', c.amount,
           'currency', c.currency, 'attempts', c.attempts)
         order by c.created_at), '[]'::jsonb)
  from claimed c
  join public.subscription_payments p on p.id = c.payment_id
$$;

-- Records what the provider said: the refund's id, or the error. After 8
-- failed attempts the refund is failed (audited) for a person to look at.
create or replace function public.finish_subscription_refund(
  p_refund_id uuid, p_provider_refund_id text default null, p_error text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refund public.subscription_refunds%rowtype;
begin
  select * into v_refund from public.subscription_refunds r where r.id = p_refund_id for update;
  if not found then
    raise exception 'refund not found' using errcode = 'P0002';
  end if;
  if v_refund.status = 'processed' then
    return jsonb_build_object('status', 'processed');
  end if;

  if p_provider_refund_id is not null then
    update public.subscription_refunds r
       set status = 'processed', provider_refund_id = p_provider_refund_id, processed_at = now(),
           last_error = null
     where r.id = p_refund_id;
    perform app_private.record_audit(v_refund.tenant_id, 'system', null, 'subscription.refund_issued',
      'subscription_refund', v_refund.id::text,
      jsonb_build_object('amount', v_refund.amount, 'reason', v_refund.reason,
                         'provider_refund_id', p_provider_refund_id));
    perform app_private.notify_owners(v_refund.tenant_id, 'subscription.credit_refunded',
      jsonb_build_object('amount', app_private.format_inr(v_refund.amount)),
      'subscription.credit_refunded:' || v_refund.id);
    return jsonb_build_object('status', 'processed');
  end if;

  update public.subscription_refunds r
     set status = case when r.attempts >= 8 then 'failed' else 'pending' end,
         last_error = left(coalesce(p_error, 'unknown error'), 1000)
   where r.id = p_refund_id
  returning * into v_refund;
  if v_refund.status = 'failed' then
    perform app_private.record_audit(v_refund.tenant_id, 'system', null, 'subscription.refund_failed',
      'subscription_refund', v_refund.id::text,
      jsonb_build_object('amount', v_refund.amount, 'error', v_refund.last_error));
  end if;
  return jsonb_build_object('status', v_refund.status);
end;
$$;

-- ── apply_subscription_payment ─────────────────────────────────────────────
-- As in 20261216090000, plus: an upgrade credits the unused part of the
-- period paid before (a pending refund, returned as refund_id); the other
-- pending changes of the business end (their provider subscriptions are
-- returned to cancel); a provider subscription already told to stop isn't
-- returned as replaced.
create or replace function public.apply_subscription_payment(
  p_provider text, p_subscription jsonb, p_payment jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_provider_sub   text := p_subscription ->> 'id';
  v_payment_id     text := p_payment ->> 'id';
  v_amount         numeric := (p_payment ->> 'amount')::numeric;
  v_paid_at        timestamptz := coalesce((p_payment ->> 'paid_at')::timestamptz, now());
  v_cur_start      timestamptz := (p_subscription ->> 'current_start')::timestamptz;
  v_cur_end        timestamptz := (p_subscription ->> 'current_end')::timestamptz;
  v_change         public.subscription_changes%rowtype;
  v_sub            public.subscriptions%rowtype;
  v_plan           platform.plans%rowtype;
  v_tenant         uuid;
  v_start          timestamptz;
  v_end            timestamptz;
  v_replaced       text;
  v_kind           text;
  v_inserted       uuid;
  v_tz             text;
  v_owner          uuid;
  v_credit_payment public.subscription_payments%rowtype;
  v_credit         numeric := 0;
  v_refund_id      uuid;
  v_cancel         text[] := '{}';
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
    if v_sub.provider = p_provider and v_sub.provider_subscription_id is distinct from v_provider_sub
       and v_sub.provider_cancel_requested_at is null then
      v_replaced := v_sub.provider_subscription_id;
    end if;
    -- An upgrade credits the unused part of the period paid for before.
    if v_change.kind = 'upgrade' and v_sub.status = 'active' then
      v_credit_payment := app_private.period_payment(v_sub);
      v_credit := app_private.upgrade_credit(v_credit_payment, v_paid_at);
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
        provider = p_provider, provider_subscription_id = v_provider_sub,
        provider_cancel_requested_at = null, updated_by = null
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

    -- The business's other changes end here: a scheduled plan won't start.
    with dropped as (
      update public.subscription_changes c
         set status = case when c.authorized_at is null then 'abandoned' else 'cancelled' end
       where c.tenant_id = v_tenant and c.status = 'pending' and c.id <> v_change.id
      returning c.provider_subscription_id
    )
    select coalesce(array_agg(d.provider_subscription_id)
                      filter (where d.provider_subscription_id is not null), '{}')
      into v_cancel
    from dropped d;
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

  if v_credit > 0 then
    insert into public.subscription_refunds (tenant_id, payment_id, change_id, amount, currency, provider)
    values (v_tenant, v_credit_payment.id, v_change.id, v_credit, v_credit_payment.currency,
            v_credit_payment.provider)
    on conflict (change_id) where change_id is not null do nothing
    returning id into v_refund_id;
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
                       'kind', v_kind, 'change_kind', case when v_kind = 'subscribed' then v_change.kind end,
                       'plan_key', v_plan.key, 'period_end', v_sub.current_period_end,
                       'credit', v_credit));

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
    'change_kind', case when v_kind = 'subscribed' then v_change.kind end,
    'tenant_id', v_tenant,
    'subscription_id', v_sub.id,
    'replaced_provider_subscription_id', v_replaced,
    'cancel_provider_subscription_ids', to_jsonb(v_cancel),
    'refund_id', v_refund_id
  );
end;
$$;

-- ── apply_subscription_event ───────────────────────────────────────────────
-- As in 20261217090000, except a cancellation we asked for (the plan was
-- cancelled here, or a scheduled change takes over) is ignored, and one
-- Razorpay made on its own is remembered (provider_cancel_requested_at).
create or replace function public.apply_subscription_event(
  p_provider text, p_provider_subscription_id text, p_event text, p_event_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub  public.subscriptions%rowtype;
  v_plan platform.plans%rowtype;
  v_now  timestamptz := now();
  v_to   text;
begin
  if p_event is null or p_event not in ('pending', 'halted', 'cancelled', 'completed') then
    raise exception 'unknown subscription event %', p_event using errcode = 'MZ011';
  end if;
  select * into v_sub from public.subscriptions s
  where s.provider = p_provider and s.provider_subscription_id = p_provider_subscription_id
  for update;
  if not found then
    return jsonb_build_object('status', 'unknown');
  end if;
  if p_event in ('pending', 'halted') and exists (
    select 1 from public.subscription_payments sp
    where sp.subscription_id = v_sub.id and sp.paid_at > p_event_at
  ) then
    return jsonb_build_object('status', 'stale', 'tenant_id', v_sub.tenant_id, 'subscription_id', v_sub.id);
  end if;
  select * into v_plan from platform.plans p where p.id = v_sub.plan_id;

  if p_event = 'pending' and v_sub.status = 'active' then
    v_to := 'past_due';
    perform app_private.move_subscription(v_sub.id, 'past_due', null, v_now, 'webhook');
  elsif p_event = 'halted' and v_sub.status in ('active', 'past_due') then
    v_to := 'grace';
    perform app_private.move_subscription(v_sub.id, 'grace',
      v_now + make_interval(days => v_plan.grace_days), v_now, 'webhook');
  elsif p_event in ('cancelled', 'completed') and v_sub.status in ('active', 'past_due')
        and not v_sub.cancel_at_period_end and v_sub.provider_cancel_requested_at is null
        and not exists (
          select 1 from public.subscription_changes c
          where c.tenant_id = v_sub.tenant_id and c.kind = 'scheduled' and c.status = 'pending'
            and c.authorized_at is not null) then
    v_to := v_sub.status;
    update public.subscriptions s
       set cancel_at_period_end = true, provider_cancel_requested_at = v_now, updated_by = null
     where s.id = v_sub.id;
    -- Modules now end with the period (no renewal leeway).
    perform app_private.recompute_entitlements(v_sub.tenant_id);
    perform app_private.record_audit(v_sub.tenant_id, 'system', null, 'subscription.cancel_scheduled',
      'subscription', v_sub.id::text,
      jsonb_build_object('source', 'webhook', 'event', p_event, 'period_end', v_sub.current_period_end));
    perform app_private.notify_owners(v_sub.tenant_id, 'subscription.cancelled',
      jsonb_build_object('plan_name', v_plan.name,
                         'ends_on', app_private.tenant_date(v_sub.tenant_id, v_sub.current_period_end)),
      'subscription.cancelled:' || v_sub.id);
  else
    return jsonb_build_object('status', 'ignored', 'tenant_id', v_sub.tenant_id,
                              'subscription_id', v_sub.id, 'from', v_sub.status);
  end if;

  return jsonb_build_object('status', 'applied', 'tenant_id', v_sub.tenant_id,
                            'subscription_id', v_sub.id, 'from', v_sub.status, 'to', v_to);
end;
$$;

-- ── Access ─────────────────────────────────────────────────────────────────
revoke all on function public.confirm_scheduled_change(text, text) from public, anon, authenticated;
revoke all on function public.subscriptions_to_stop() from public, anon, authenticated;
revoke all on function public.mark_provider_cancel_requested(uuid, text) from public, anon, authenticated;
revoke all on function public.claim_subscription_refunds(uuid[], integer) from public, anon, authenticated;
revoke all on function public.finish_subscription_refund(uuid, text, text) from public, anon, authenticated;
revoke all on function public.cancel_subscription(uuid) from public, anon;
revoke all on function public.resume_subscription(uuid) from public, anon;
grant execute on function public.confirm_scheduled_change(text, text) to service_role;
grant execute on function public.subscriptions_to_stop() to service_role;
grant execute on function public.mark_provider_cancel_requested(uuid, text) to service_role;
grant execute on function public.claim_subscription_refunds(uuid[], integer) to service_role;
grant execute on function public.finish_subscription_refund(uuid, text, text) to service_role;
grant execute on function public.cancel_subscription(uuid) to authenticated;
grant execute on function public.resume_subscription(uuid) to authenticated;

-- ── Templates ──────────────────────────────────────────────────────────────
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('subscription.change_scheduled', 'in_app', 'en', 'Your plan changes on {{starts_on}}',
   'From {{starts_on}} you''ll be on the {{plan_name}} plan, {{amount}} a {{cycle}} with GST.'),
  ('subscription.change_scheduled', 'email', 'en', 'Your MakerZone plan changes on {{starts_on}}',
   E'Hi,\n\nFrom {{starts_on}}, {{business_name}} will be on the {{plan_name}} plan, {{amount}} a {{cycle}} with GST. Until then nothing changes.\n\nSee your plan: {{app_url}}/settings/subscription\n\nThe MakerZone team'),
  ('subscription.cancel_scheduled', 'in_app', 'en', 'Your plan ends on {{ends_on}}',
   'You cancelled the {{plan_name}} plan. Everything works until {{ends_on}}; choose a plan before then to keep it.'),
  ('subscription.cancel_scheduled', 'email', 'en', 'Your MakerZone plan ends on {{ends_on}}',
   E'Hi,\n\nThe {{plan_name}} plan of {{business_name}} was cancelled and won''t renew. Everything works until {{ends_on}}, and your data is kept after that.\n\nChanged your mind? Choose a plan before then: {{app_url}}/settings/subscription\n\nThe MakerZone team'),
  ('subscription.credit_refunded', 'in_app', 'en', '{{amount}} is on its way back',
   'For the unused days of your previous plan. Refunds reach your account in 5 to 7 working days.'),
  ('subscription.credit_refunded', 'email', 'en', '{{amount}} is on its way back to you',
   E'Hi,\n\nYou changed the plan of {{business_name}} to a bigger one, so we refunded {{amount}} for the unused days of the previous plan. It reaches the account you paid from in 5 to 7 working days.\n\nYour payments: {{app_url}}/settings/subscription\n\nThe MakerZone team');
