-- Phase 9 · Task 9.3: renewals, failed payments and the lifecycle (§16.2).
--
--   apply_subscription_event(provider, sub, event, at)   Razorpay's subscription.pending,
--                                                        halted, cancelled and completed (webhook)
--   run_subscription_lifecycle(now)                      the scheduled job: ends trials and
--                                                        cancelled periods, moves unpaid
--                                                        subscriptions through grace, read-only
--                                                        and suspended, and sends reminders
--
-- Both are for the service role. Each change of status sets status_changed_at,
-- is in the subscription history (trigger), is audited, recomputes entitlements
-- and tells the owners (in the app and by email).
--
--   trialing ──trial ends──▶ expired
--   active ──cancelled, period ends──▶ expired
--   active (manual) ──period ends──▶ grace
--   active (Razorpay) ──charge failed (pending), or no renewal 2 days after the period──▶ past_due
--   active / past_due ──retries used up (halted), or past_due 10 days after the period──▶ grace
--   grace ──grace_days──▶ read_only ──read_only_days──▶ suspended
--   any of these ──payment (apply_subscription_payment)──▶ active
--
-- access.ts's effectiveSubscriptionStatus still applies the same end dates
-- when a request comes in, so access is right even between two runs.

-- ── Helpers ────────────────────────────────────────────────────────────────
-- A date as the business reads it, in its time zone: "16 January 2027".
create or replace function app_private.tenant_date(p_tenant_id uuid, p_at timestamptz)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select to_char(p_at at time zone coalesce(
           (select ts.timezone from public.tenant_settings ts where ts.tenant_id = p_tenant_id),
           'Asia/Kolkata'),
         'FMDD FMMonth YYYY')
$$;

-- Tells every active owner, in the app and by email, once per p_dedupe.
-- Returns how many notifications were queued now (0 when sent before).
create or replace function app_private.notify_owners(
  p_tenant_id uuid, p_event_key text, p_payload jsonb, p_dedupe text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner   uuid;
  v_channel text;
  v_key     text;
  v_queued  integer := 0;
begin
  for v_owner in
    select tu.user_id from public.tenant_users tu
    where tu.tenant_id = p_tenant_id and tu.is_owner and tu.status = 'active'
  loop
    foreach v_channel in array array['in_app', 'email'] loop
      v_key := p_dedupe || ':' || v_channel || ':' || v_owner;
      continue when exists (select 1 from public.notifications n where n.dedupe_key = v_key);
      perform app_private.enqueue_notification(p_tenant_id, p_event_key, v_channel, v_owner, null,
        p_payload || jsonb_build_object('link', '/settings/subscription'),
        p_dedupe_key => v_key);
      v_queued := v_queued + 1;
    end loop;
  end loop;
  return v_queued;
end;
$$;

-- Moves a live subscription to another lifecycle status. p_ends: when the new
-- status ends (grace, read_only); p_source: lifecycle or webhook.
create or replace function app_private.move_subscription(
  p_subscription_id uuid, p_to text, p_ends timestamptz, p_now timestamptz, p_source text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from  text;
  v_sub   public.subscriptions%rowtype;
  v_plan  platform.plans%rowtype;
  v_event text;
begin
  select s.status into v_from from public.subscriptions s where s.id = p_subscription_id;
  update public.subscriptions s set
    status = p_to,
    status_changed_at = p_now,
    grace_ends_at = case when p_to = 'grace' then p_ends else s.grace_ends_at end,
    read_only_ends_at = case when p_to = 'read_only' then p_ends else s.read_only_ends_at end,
    updated_by = null
  where s.id = p_subscription_id
  returning * into v_sub;
  select * into v_plan from platform.plans p where p.id = v_sub.plan_id;

  perform app_private.recompute_entitlements(v_sub.tenant_id);
  perform app_private.record_audit(v_sub.tenant_id, 'system', null, 'subscription.status_changed',
    'subscription', v_sub.id::text,
    jsonb_build_object('from', v_from, 'to', p_to, 'source', p_source, 'ends_at', p_ends));

  v_event := case
    when p_to = 'expired' and v_from = 'trialing' then 'subscription.trial_ended'
    when p_to = 'expired' then 'subscription.ended'
    else 'subscription.' || p_to
  end;
  perform app_private.notify_owners(v_sub.tenant_id, v_event,
    jsonb_build_object(
      'plan_name', v_plan.name,
      'ends_on', case when p_ends is null then '' else app_private.tenant_date(v_sub.tenant_id, p_ends) end),
    v_event || ':' || v_sub.id || ':' || extract(epoch from p_now)::bigint);
end;
$$;

-- ── recompute_entitlements: valid as long as the lifecycle allows ──────────
-- Unchanged from 20261130063302 except valid_until, which now follows the
-- lifecycle above, so modules don't lapse in the gaps it leaves:
--   active, cancelled           the period end (then expired)
--   active, paid by hand        the period end + the plan's grace days (= grace_ends_at to come)
--   active, paid through        the period end + 2 days (the renewal is charged at
--     the provider              the period end; then past_due)
--   past_due                    the period end + 10 days (Razorpay retries; then grace)
--   trialing, grace, read_only  their end; anything else the period end
create or replace function app_private.recompute_entitlements(p_tenant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub         public.subscriptions%rowtype;
  v_grace_days  integer;
  v_valid_until timestamptz;
begin
  -- One recompute per tenant at a time.
  perform 1 from public.tenants where id = p_tenant_id for update;
  if not found then
    raise exception 'tenant % not found', p_tenant_id using errcode = 'no_data_found';
  end if;

  select * into v_sub
  from public.subscriptions
  where tenant_id = p_tenant_id and status not in ('expired', 'closed');
  select p.grace_days into v_grace_days from platform.plans p where p.id = v_sub.plan_id;

  v_valid_until := case
    when v_sub.status = 'trialing' then v_sub.trial_ends_at
    when v_sub.status = 'grace' then v_sub.grace_ends_at
    when v_sub.status = 'read_only' then v_sub.read_only_ends_at
    when v_sub.status = 'active' and v_sub.cancel_at_period_end then v_sub.current_period_end
    when v_sub.status = 'active' and v_sub.provider = 'manual'
      then v_sub.current_period_end + make_interval(days => coalesce(v_grace_days, 0))
    when v_sub.status = 'active' then v_sub.current_period_end + interval '2 days'
    when v_sub.status = 'past_due' then v_sub.current_period_end + interval '10 days'
    else v_sub.current_period_end
  end;

  delete from public.tenant_entitlements where tenant_id = p_tenant_id;

  with recursive
  direct (module_key, source) as (
    select key, 'core'::text from platform.modules where is_core and is_active
    union all
    select pm.module_key, 'plan'::text
    from platform.plan_modules pm
    where pm.plan_id = v_sub.plan_id
    union all
    select si.ref_key, 'addon'::text
    from public.subscription_items si
    where si.subscription_id = v_sub.id and si.item_type = 'module'
  ),
  resolved (module_key, source) as (
    select module_key, source from direct
    union
    select d.requires_module_key, 'dependency'::text
    from resolved r
    join platform.module_dependencies d on d.module_key = r.module_key and d.type = 'hard'
  ),
  entitled as (
    select distinct on (r.module_key) r.module_key, r.source
    from resolved r
    join platform.modules m on m.key = r.module_key and m.is_active
    order by r.module_key,
      case r.source when 'core' then 1 when 'plan' then 2 when 'addon' then 3 else 4 end
  ),
  metric_limits as (
    select um.key as metric_key, um.module_key,
           case when o.metric_key is not null then o.soft_limit else pl.soft_limit end as base_soft,
           case when o.metric_key is not null then o.hard_limit else pl.hard_limit end as base_hard,
           coalesce(packs.extra, 0) as extra
    from platform.usage_metrics um
    left join platform.plan_limits pl
      on pl.metric_key = um.key and pl.plan_id = v_sub.plan_id
    left join public.tenant_limit_overrides o
      on o.metric_key = um.key and o.tenant_id = p_tenant_id
     and (o.expires_at is null or o.expires_at > now())
    left join lateral (
      select sum(si.quantity)::bigint as extra
      from public.subscription_items si
      where si.subscription_id = v_sub.id and si.item_type = 'quota_pack' and si.ref_key = um.key
    ) packs on true
    where pl.metric_key is not null or o.metric_key is not null
  )
  insert into public.tenant_entitlements (tenant_id, module_key, features, limits, source, valid_until)
  select
    p_tenant_id,
    e.module_key,
    coalesce((
      select jsonb_object_agg(pf.feature_key, coalesce(pf.value, to_jsonb(pf.enabled)))
      from platform.plan_features pf
      where pf.plan_id = v_sub.plan_id and split_part(pf.feature_key, '.', 1) = e.module_key
    ), '{}'::jsonb),
    coalesce((
      select jsonb_object_agg(ml.metric_key, jsonb_build_object(
        'soft', ml.base_soft + case when ml.base_soft is null then null else ml.extra end,
        'hard', ml.base_hard + case when ml.base_hard is null then null else ml.extra end))
      from metric_limits ml
      where ml.module_key = e.module_key
    ), '{}'::jsonb),
    e.source,
    case when e.source = 'core' then null else v_valid_until end
  from entitled e;

  -- Auto-enable newly entitled modules (§17 step 2); keep the tenant's own choices.
  insert into public.tenant_modules (tenant_id, module_key, is_enabled, enabled_at)
  select p_tenant_id, te.module_key, true, now()
  from public.tenant_entitlements te
  where te.tenant_id = p_tenant_id
  on conflict (tenant_id, module_key) do nothing;
end;
$$;

revoke all on function app_private.tenant_date(uuid, timestamptz) from public;
revoke all on function app_private.notify_owners(uuid, text, jsonb, text) from public;
revoke all on function app_private.move_subscription(uuid, text, timestamptz, timestamptz, text) from public;

-- ── apply_subscription_event ───────────────────────────────────────────────
-- What Razorpay says about a subscription besides a payment:
--   pending    a renewal charge failed; Razorpay retries      active → past_due
--   halted     the retries are used up                         active / past_due → grace
--   cancelled  ended at Razorpay (by the customer's bank or    active / past_due: cancel at
--   completed  app, or all cycles charged)                     the period end, owners told
-- p_event_at is the event's own time: a payment recorded after it makes a
-- pending or halted event out of date ('stale'). A subscription we don't know
-- is 'unknown' (a replaced or abandoned one). Returns { status: applied |
-- ignored | stale | unknown, tenant_id, subscription_id, from, to }.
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
        and not v_sub.cancel_at_period_end then
    v_to := v_sub.status;
    update public.subscriptions s set cancel_at_period_end = true, updated_by = null where s.id = v_sub.id;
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

-- ── run_subscription_lifecycle ─────────────────────────────────────────────
-- The scheduled job (GET /api/internal/subscriptions/lifecycle, hourly). Safe
-- to run often and from two places at once (rows in use are skipped). A
-- subscription long overdue goes through several steps in one run.
-- Returns { moved, reminded }.
create or replace function public.run_subscription_lifecycle(p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row      record;
  v_moved    integer := 0;
  v_reminded integer := 0;
begin
  -- Reminders, once each: a trial ending within 3 days, and a plan paid by
  -- hand (no automatic renewal) ending within 7.
  for v_row in
    select s.id, s.tenant_id, s.trial_ends_at, p.name as plan_name
    from public.subscriptions s join platform.plans p on p.id = s.plan_id
    where s.status = 'trialing' and s.trial_ends_at > p_now and s.trial_ends_at <= p_now + interval '3 days'
  loop
    v_reminded := v_reminded + app_private.notify_owners(v_row.tenant_id, 'subscription.trial_ending',
      jsonb_build_object('plan_name', v_row.plan_name,
                         'ends_on', app_private.tenant_date(v_row.tenant_id, v_row.trial_ends_at)),
      'subscription.trial_ending:' || v_row.id || ':' || extract(epoch from v_row.trial_ends_at)::bigint);
  end loop;
  for v_row in
    select s.id, s.tenant_id, s.current_period_end, p.name as plan_name
    from public.subscriptions s join platform.plans p on p.id = s.plan_id
    where s.status = 'active' and s.provider = 'manual' and not s.cancel_at_period_end
      and s.current_period_end > p_now and s.current_period_end <= p_now + interval '7 days'
  loop
    v_reminded := v_reminded + app_private.notify_owners(v_row.tenant_id, 'subscription.renewal_due',
      jsonb_build_object('plan_name', v_row.plan_name,
                         'ends_on', app_private.tenant_date(v_row.tenant_id, v_row.current_period_end)),
      'subscription.renewal_due:' || v_row.id || ':' || extract(epoch from v_row.current_period_end)::bigint);
  end loop;

  -- Trials that ended unpaid.
  for v_row in
    select s.id from public.subscriptions s
    where s.status = 'trialing' and s.trial_ends_at <= p_now
    for update skip locked
  loop
    perform app_private.move_subscription(v_row.id, 'expired', null, p_now, 'lifecycle');
    v_moved := v_moved + 1;
  end loop;

  -- Cancelled subscriptions at the end of the period they paid for.
  for v_row in
    select s.id from public.subscriptions s
    where s.status = 'active' and s.cancel_at_period_end and s.current_period_end <= p_now
    for update skip locked
  loop
    perform app_private.move_subscription(v_row.id, 'expired', null, p_now, 'lifecycle');
    v_moved := v_moved + 1;
  end loop;

  -- Paid by hand: nothing renews it, so the grace period starts at the period end.
  for v_row in
    select s.id, s.current_period_end, p.grace_days
    from public.subscriptions s join platform.plans p on p.id = s.plan_id
    where s.status = 'active' and s.provider = 'manual' and not s.cancel_at_period_end
      and s.current_period_end <= p_now
    for update of s skip locked
  loop
    perform app_private.move_subscription(v_row.id, 'grace',
      v_row.current_period_end + make_interval(days => v_row.grace_days), p_now, 'lifecycle');
    v_moved := v_moved + 1;
  end loop;

  -- Paid through the provider, but no renewal 2 days after the period ended
  -- (normally subscription.pending says so first).
  for v_row in
    select s.id from public.subscriptions s
    where s.status = 'active' and s.provider <> 'manual' and not s.cancel_at_period_end
      and s.current_period_end <= p_now - interval '2 days'
    for update skip locked
  loop
    perform app_private.move_subscription(v_row.id, 'past_due', null, p_now, 'lifecycle');
    v_moved := v_moved + 1;
  end loop;

  -- Past due for 10 days after the period ended (normally subscription.halted says so first).
  for v_row in
    select s.id, p.grace_days
    from public.subscriptions s join platform.plans p on p.id = s.plan_id
    where s.status = 'past_due' and s.current_period_end <= p_now - interval '10 days'
    for update of s skip locked
  loop
    perform app_private.move_subscription(v_row.id, 'grace',
      p_now + make_interval(days => v_row.grace_days), p_now, 'lifecycle');
    v_moved := v_moved + 1;
  end loop;

  -- Grace over: read-only.
  for v_row in
    select s.id, s.grace_ends_at, p.read_only_days
    from public.subscriptions s join platform.plans p on p.id = s.plan_id
    where s.status = 'grace' and s.grace_ends_at <= p_now
    for update of s skip locked
  loop
    perform app_private.move_subscription(v_row.id, 'read_only',
      v_row.grace_ends_at + make_interval(days => v_row.read_only_days), p_now, 'lifecycle');
    v_moved := v_moved + 1;
  end loop;

  -- Read-only over: suspended (data kept; only billing is reachable).
  for v_row in
    select s.id from public.subscriptions s
    where s.status = 'read_only' and s.read_only_ends_at <= p_now
    for update skip locked
  loop
    perform app_private.move_subscription(v_row.id, 'suspended', null, p_now, 'lifecycle');
    v_moved := v_moved + 1;
  end loop;

  return jsonb_build_object('moved', v_moved, 'reminded', v_reminded);
end;
$$;

-- ── start_subscription_checkout: pay again after a failure or a cancellation ──
-- Unchanged from 20261216090000, except that a business paying online may
-- check out again when its subscription is past due or cancelled at Razorpay:
-- the new Razorpay subscription replaces the old one once paid.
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
  if v_sub.provider = 'razorpay' and v_sub.status = 'active' and not v_sub.cancel_at_period_end then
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

revoke all on function public.apply_subscription_event(text, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.run_subscription_lifecycle(timestamptz) from public, anon, authenticated;
grant execute on function public.apply_subscription_event(text, text, text, timestamptz) to service_role;
grant execute on function public.run_subscription_lifecycle(timestamptz) to service_role;

-- Subscriptions due for the job, by status and end date.
create index subscriptions_lifecycle_idx
  on public.subscriptions (status, current_period_end)
  where status in ('trialing', 'active', 'past_due', 'grace', 'read_only');

-- ── Templates (in the app and by email) ────────────────────────────────────
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('subscription.trial_ending', 'in_app', 'en', 'Your free trial ends on {{ends_on}}',
   'Choose a plan and pay online to keep using MakerZone.'),
  ('subscription.trial_ending', 'email', 'en', 'Your MakerZone trial ends on {{ends_on}}',
   E'Hi,\n\nThe free trial of MakerZone for {{business_name}} ends on {{ends_on}}.\n\nTo keep using it, choose a plan and pay online: {{app_url}}/settings/subscription\n\nThe MakerZone team'),
  ('subscription.trial_ended', 'in_app', 'en', 'Your free trial has ended',
   'Your data is kept. Choose a plan to continue.'),
  ('subscription.trial_ended', 'email', 'en', 'Your MakerZone trial has ended',
   E'Hi,\n\nThe free trial of MakerZone for {{business_name}} has ended. Your data is kept safe.\n\nTo continue, choose a plan and pay online: {{app_url}}/settings/subscription\n\nThe MakerZone team'),
  ('subscription.renewal_due', 'in_app', 'en', 'Your {{plan_name}} plan ends on {{ends_on}}',
   'Pay online or contact MakerZone support to continue.'),
  ('subscription.renewal_due', 'email', 'en', 'Your {{plan_name}} plan ends on {{ends_on}}',
   E'Hi,\n\nThe {{plan_name}} plan of {{business_name}} on MakerZone ends on {{ends_on}}.\n\nTo continue, pay online at {{app_url}}/settings/subscription, or reply to this email.\n\nThe MakerZone team'),
  ('subscription.past_due', 'in_app', 'en', 'We couldn''t take your {{plan_name}} payment',
   'Razorpay will try again. If your card or UPI has changed, pay again on the subscription page.'),
  ('subscription.past_due', 'email', 'en', 'We couldn''t take your MakerZone payment',
   E'Hi,\n\nThe payment for the {{plan_name}} plan of {{business_name}} didn''t go through. Razorpay will try again over the next few days.\n\nIf your card or UPI has changed, pay again here: {{app_url}}/settings/subscription\n\nThe MakerZone team'),
  ('subscription.grace', 'in_app', 'en', 'Please pay by {{ends_on}}',
   'Everything works until {{ends_on}}. After that the workspace becomes read-only.'),
  ('subscription.grace', 'email', 'en', 'Your MakerZone plan needs payment by {{ends_on}}',
   E'Hi,\n\nWe haven''t received the payment for the {{plan_name}} plan of {{business_name}}. Everything works as usual until {{ends_on}}; after that the workspace becomes read-only.\n\nPay here: {{app_url}}/settings/subscription\n\nThe MakerZone team'),
  ('subscription.read_only', 'in_app', 'en', 'Your workspace is read-only',
   'You can look things up and export, but not make changes. It is suspended on {{ends_on}} unless a plan is paid.'),
  ('subscription.read_only', 'email', 'en', '{{business_name}} is read-only on MakerZone',
   E'Hi,\n\nThe {{plan_name}} plan of {{business_name}} hasn''t been paid, so the workspace is now read-only: you can look things up and export, but not make changes. Online bookings are paused.\n\nOn {{ends_on}} it will be suspended. Pay here to restore it: {{app_url}}/settings/subscription\n\nThe MakerZone team'),
  ('subscription.suspended', 'in_app', 'en', 'Your workspace is suspended',
   'Your data is kept. Pay for a plan to restore it.'),
  ('subscription.suspended', 'email', 'en', '{{business_name}} is suspended on MakerZone',
   E'Hi,\n\nThe workspace of {{business_name}} is suspended because its plan hasn''t been paid. Your data is kept safe, and only the subscription page is open.\n\nPay here to restore it: {{app_url}}/settings/subscription\n\nThe MakerZone team'),
  ('subscription.ended', 'in_app', 'en', 'Your {{plan_name}} plan has ended',
   'Your data is kept. Choose a plan to continue.'),
  ('subscription.ended', 'email', 'en', 'Your MakerZone plan has ended',
   E'Hi,\n\nThe {{plan_name}} plan of {{business_name}} has ended. Your data is kept safe.\n\nTo continue, choose a plan: {{app_url}}/settings/subscription\n\nThe MakerZone team'),
  ('subscription.cancelled', 'in_app', 'en', 'Your plan ends on {{ends_on}}',
   'The Razorpay subscription was cancelled. Everything works until {{ends_on}}; pay again to continue.'),
  ('subscription.cancelled', 'email', 'en', 'Your MakerZone plan ends on {{ends_on}}',
   E'Hi,\n\nThe Razorpay subscription for the {{plan_name}} plan of {{business_name}} was cancelled, so it won''t renew. Everything works until {{ends_on}}.\n\nTo continue after that, pay again here: {{app_url}}/settings/subscription\n\nThe MakerZone team');
