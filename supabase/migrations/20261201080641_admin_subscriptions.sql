-- Phase 4 · Task 4.6: manual subscription management by Super Admins
-- (FR-SA-06 manual assignment, comp & extension; FR-SA-07 trial management).
--
--   admin_get_subscription(tenant)              live subscription, add-ons, history
--   admin_assign_plan(tenant, plan, cycle, reason)   set the plan; starts a paid period
--   admin_extend_trial(tenant, days, reason)    more trial days (trialing only)
--   admin_comp_subscription(tenant, days, reason)    free paid days; clears overdue states
--   admin_set_addon(tenant, module, enabled, reason) add / remove an add-on module
--
-- Super Admins with MFA (viewing: any platform admin). Every change needs a
-- reason, is audited, lands in subscription_events (the trigger logs status and
-- plan changes; the rest are logged here) and recomputes the business's
-- entitlements in the same transaction. Online billing (Razorpay) comes later
-- and will use the same subscription rows (provider stays 'manual' here).
--
-- Error codes: 42501 not allowed · P0002 unknown business / plan / module ·
-- MZ008 not possible in the subscription's status · MZ011 invalid request

-- ── Helpers ────────────────────────────────────────────────────────────────
create or replace function app_private.require_reason(p_reason text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then
    raise exception 'give a reason (3–500 characters)' using errcode = 'MZ011';
  end if;
  return btrim(p_reason);
end;
$$;

-- The business's live subscription, locked; null when it has none.
create or replace function app_private.live_subscription(p_tenant_id uuid)
returns public.subscriptions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub public.subscriptions%rowtype;
begin
  if not exists (select 1 from public.tenants where id = p_tenant_id) then
    raise exception 'business not found' using errcode = 'P0002';
  end if;
  select * into v_sub from public.subscriptions
  where tenant_id = p_tenant_id and status not in ('expired', 'closed')
  for update;
  return v_sub;
end;
$$;

create or replace function app_private.log_subscription_change(
  p_sub public.subscriptions, p_event text, p_payload jsonb, p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.subscription_events (tenant_id, subscription_id, event_type, from_status, to_status, payload, actor_id)
  values (p_sub.tenant_id, p_sub.id, p_event, p_sub.status, p_sub.status,
          p_payload || jsonb_build_object('reason', p_reason), (select auth.uid()));
  perform app_private.record_audit(p_sub.tenant_id, 'platform_admin', (select auth.uid()),
    'subscription.' || p_event, 'subscription', p_sub.id::text, p_payload || jsonb_build_object('reason', p_reason));
end;
$$;

revoke all on function app_private.require_reason(text) from public;
revoke all on function app_private.live_subscription(uuid) from public;
revoke all on function app_private.log_subscription_change(public.subscriptions, text, jsonb, text) from public;

-- ── admin_get_subscription ─────────────────────────────────────────────────
create or replace function public.admin_get_subscription(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_sub public.subscriptions%rowtype;
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  if not exists (select 1 from public.tenants where id = p_tenant_id) then
    raise exception 'business not found' using errcode = 'P0002';
  end if;
  select * into v_sub from public.subscriptions
  where tenant_id = p_tenant_id
  order by status in ('expired', 'closed'), created_at desc
  limit 1;

  return jsonb_build_object(
    'subscription', case when v_sub.id is null then null else jsonb_build_object(
      'id', v_sub.id, 'plan_key', (select key from platform.plans where id = v_sub.plan_id),
      'status', v_sub.status, 'billing_cycle', v_sub.billing_cycle, 'provider', v_sub.provider,
      'trial_ends_at', v_sub.trial_ends_at, 'current_period_start', v_sub.current_period_start,
      'current_period_end', v_sub.current_period_end, 'cancel_at_period_end', v_sub.cancel_at_period_end)
    end,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('type', i.item_type, 'key', i.ref_key, 'quantity', i.quantity,
                                          'unit_amount', i.unit_amount, 'currency', i.currency)
                       order by i.item_type, i.ref_key)
      from public.subscription_items i where i.subscription_id = v_sub.id), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('type', e.event_type, 'from_status', e.from_status,
                                          'to_status', e.to_status, 'payload', e.payload,
                                          'actor_email', u.email::text, 'at', e.created_at)
                       order by e.created_at desc)
      from (select * from public.subscription_events
            where tenant_id = p_tenant_id order by created_at desc limit 30) e
      left join auth.users u on u.id = e.actor_id), '[]'::jsonb),
    'plans', coalesce((
      select jsonb_agg(jsonb_build_object('key', p.key, 'name', p.name, 'is_public', p.is_public)
                       order by p.sort, p.key)
      from platform.plans p where p.is_active), '[]'::jsonb),
    'addons', coalesce((
      select jsonb_agg(jsonb_build_object('key', m.key, 'name', m.name) order by m.sort, m.key)
      from platform.modules m where m.is_sellable and m.is_active), '[]'::jsonb)
  );
end;
$$;

-- ── admin_assign_plan ──────────────────────────────────────────────────────
-- Changes the live subscription to the plan and cycle and starts a paid period
-- from now (a trial becomes a paid subscription). Without a live subscription
-- a new one is created (resubscribing after expiry keeps the old row as history).
create or replace function public.admin_assign_plan(
  p_tenant_id uuid, p_plan_key text, p_billing_cycle text, p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_super_admin();
  v_reason text := app_private.require_reason(p_reason);
  v_plan   platform.plans%rowtype;
  v_sub    public.subscriptions%rowtype;
  v_end    timestamptz;
  v_price  numeric;
begin
  if p_billing_cycle not in ('monthly', 'yearly') then
    raise exception 'billing cycle must be monthly or yearly' using errcode = 'MZ011';
  end if;
  select * into v_plan from platform.plans where key = p_plan_key and is_active;
  if not found then
    raise exception 'unknown or inactive plan %', p_plan_key using errcode = 'P0002';
  end if;
  v_sub := app_private.live_subscription(p_tenant_id);
  v_end := now() + case p_billing_cycle when 'yearly' then interval '1 year' else interval '1 month' end;

  if v_sub.id is null then
    insert into public.subscriptions (tenant_id, plan_id, status, billing_cycle, current_period_start,
                                      current_period_end, provider, created_by, updated_by)
    values (p_tenant_id, v_plan.id, 'active', p_billing_cycle, now(), v_end, 'manual', v_admin, v_admin)
    returning * into v_sub;
  else
    update public.subscriptions set
      plan_id = v_plan.id, billing_cycle = p_billing_cycle, status = 'active',
      current_period_start = now(), current_period_end = v_end,
      grace_ends_at = null, read_only_ends_at = null, cancel_at_period_end = false,
      provider = 'manual', updated_by = v_admin
    where id = v_sub.id
    returning * into v_sub;
  end if;

  -- The agreed price, for invoicing (custom plans: 0, priced per contract).
  select amount into v_price from platform.plan_prices pp
  where pp.plan_id = v_plan.id and pp.billing_cycle = p_billing_cycle and pp.currency = 'INR' and pp.valid_to is null;
  delete from public.subscription_items where subscription_id = v_sub.id and item_type = 'plan';
  insert into public.subscription_items (tenant_id, subscription_id, item_type, ref_key, unit_amount)
  values (p_tenant_id, v_sub.id, 'plan', v_plan.key, coalesce(v_price, 0));

  perform app_private.log_subscription_change(v_sub, 'plan_assigned',
    jsonb_build_object('plan_key', v_plan.key, 'billing_cycle', p_billing_cycle,
                       'unit_amount', coalesce(v_price, 0), 'period_end', v_end), v_reason);
  perform app_private.recompute_entitlements(p_tenant_id);
  return v_sub.id;
end;
$$;

-- ── admin_extend_trial ─────────────────────────────────────────────────────
create or replace function public.admin_extend_trial(p_tenant_id uuid, p_days integer, p_reason text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_super_admin();
  v_reason text := app_private.require_reason(p_reason);
  v_sub    public.subscriptions%rowtype;
  v_before timestamptz;
  v_end    timestamptz;
begin
  if p_days is null or p_days not between 1 and 90 then
    raise exception 'extend by 1–90 days' using errcode = 'MZ011';
  end if;
  v_sub := app_private.live_subscription(p_tenant_id);
  if v_sub.id is null or v_sub.status <> 'trialing' then
    raise exception 'only a trial can be extended' using errcode = 'MZ008';
  end if;

  v_before := v_sub.trial_ends_at;
  -- An ended trial (not yet moved on by the jobs) restarts from today.
  v_end := greatest(v_sub.trial_ends_at, now()) + make_interval(days => p_days);
  update public.subscriptions
     set trial_ends_at = v_end, current_period_end = greatest(current_period_end, v_end), updated_by = v_admin
   where id = v_sub.id
  returning * into v_sub;

  perform app_private.log_subscription_change(v_sub, 'trial_extended',
    jsonb_build_object('days', p_days, 'before', v_before, 'after', v_end), v_reason);
  perform app_private.recompute_entitlements(p_tenant_id);
  return v_end;
end;
$$;

-- ── admin_comp_subscription ────────────────────────────────────────────────
-- Free paid days: extends the current period and clears past-due, grace and
-- read-only (the business is active again). A trial is extended instead.
create or replace function public.admin_comp_subscription(p_tenant_id uuid, p_days integer, p_reason text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_super_admin();
  v_reason text := app_private.require_reason(p_reason);
  v_sub    public.subscriptions%rowtype;
  v_before timestamptz;
  v_end    timestamptz;
begin
  if p_days is null or p_days not between 1 and 366 then
    raise exception 'comp 1–366 days' using errcode = 'MZ011';
  end if;
  v_sub := app_private.live_subscription(p_tenant_id);
  if v_sub.id is null then
    raise exception 'there is no live subscription; assign a plan first' using errcode = 'MZ008';
  end if;
  if v_sub.status = 'trialing' then
    raise exception 'this is a trial; extend the trial or assign a plan instead' using errcode = 'MZ008';
  end if;

  v_before := v_sub.current_period_end;
  v_end := greatest(v_sub.current_period_end, now()) + make_interval(days => p_days);
  update public.subscriptions
     set status = 'active', current_period_end = v_end, grace_ends_at = null, read_only_ends_at = null,
         updated_by = v_admin
   where id = v_sub.id
  returning * into v_sub;

  perform app_private.log_subscription_change(v_sub, 'comped',
    jsonb_build_object('days', p_days, 'before', v_before, 'after', v_end), v_reason);
  perform app_private.recompute_entitlements(p_tenant_id);
  return v_end;
end;
$$;

-- ── admin_set_addon ────────────────────────────────────────────────────────
create or replace function public.admin_set_addon(
  p_tenant_id uuid, p_module_key text, p_enabled boolean, p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_super_admin();
  v_reason text := app_private.require_reason(p_reason);
  v_sub    public.subscriptions%rowtype;
  v_price  numeric;
begin
  if not exists (select 1 from platform.modules where key = p_module_key and is_sellable and is_active) then
    raise exception 'unknown add-on %', p_module_key using errcode = 'P0002';
  end if;
  v_sub := app_private.live_subscription(p_tenant_id);
  if v_sub.id is null then
    raise exception 'there is no live subscription; assign a plan first' using errcode = 'MZ008';
  end if;

  if p_enabled then
    if exists (select 1 from platform.plan_modules where plan_id = v_sub.plan_id and module_key = p_module_key) then
      raise exception 'the plan already includes this module' using errcode = 'MZ011';
    end if;
    select amount into v_price from platform.module_prices
    where module_key = p_module_key and billing_cycle = v_sub.billing_cycle and currency = 'INR' and valid_to is null;
    insert into public.subscription_items (tenant_id, subscription_id, item_type, ref_key, unit_amount)
    values (p_tenant_id, v_sub.id, 'module', p_module_key, coalesce(v_price, 0))
    on conflict (subscription_id, item_type, ref_key) do nothing;
  else
    delete from public.subscription_items
    where subscription_id = v_sub.id and item_type = 'module' and ref_key = p_module_key;
  end if;

  perform app_private.log_subscription_change(v_sub,
    case when p_enabled then 'addon_added' else 'addon_removed' end,
    jsonb_build_object('module', p_module_key, 'unit_amount', v_price), v_reason);
  perform app_private.recompute_entitlements(p_tenant_id);
end;
$$;

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.admin_get_subscription(uuid) from public, anon;
revoke all on function public.admin_assign_plan(uuid, text, text, text) from public, anon;
revoke all on function public.admin_extend_trial(uuid, integer, text) from public, anon;
revoke all on function public.admin_comp_subscription(uuid, integer, text) from public, anon;
revoke all on function public.admin_set_addon(uuid, text, boolean, text) from public, anon;
grant execute on function public.admin_get_subscription(uuid) to authenticated;
grant execute on function public.admin_assign_plan(uuid, text, text, text) to authenticated;
grant execute on function public.admin_extend_trial(uuid, integer, text) to authenticated;
grant execute on function public.admin_comp_subscription(uuid, integer, text) to authenticated;
grant execute on function public.admin_set_addon(uuid, text, boolean, text) to authenticated;
