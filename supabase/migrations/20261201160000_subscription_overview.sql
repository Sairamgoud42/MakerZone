-- Phase 5 · Task 5.8: subscription and usage page (FR-BA-10, view only at MVP).
--
--   subscription_overview()   plan, status and dates, price, included modules,
--                             add-ons, usage against limits, recent changes
--
-- Plans and prices live in the platform schema, which the API does not expose,
-- so the page reads them through this function (business_admin.subscription.view).
--
-- Error codes: 28000 not signed in · 42501 not allowed

create or replace function public.subscription_overview(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user  uuid := (select auth.uid());
  v_sub   public.subscriptions%rowtype;
  v_plan  platform.plans%rowtype;
  v_usage jsonb;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if not exists (
    select 1 from app_private.user_permission_keys(v_user, p_tenant_id) k
    where k = 'business_admin.subscription.view'
  ) then
    raise exception 'you cannot see the subscription of this business' using errcode = '42501';
  end if;

  -- The live subscription: the newest one that is not closed.
  select * into v_sub from public.subscriptions
  where tenant_id = p_tenant_id and status <> 'closed'
  order by created_at desc limit 1;
  if not found then
    return null;
  end if;
  select * into v_plan from platform.plans where id = v_sub.plan_id;
  v_usage := app_private.current_usage(p_tenant_id);

  return jsonb_build_object(
    'plan', jsonb_build_object(
      'key', v_plan.key, 'name', v_plan.name, 'description', v_plan.description,
      'is_custom', v_plan.is_custom, 'is_public', v_plan.is_public),
    'subscription', jsonb_build_object(
      'status', v_sub.status,
      'billing_cycle', v_sub.billing_cycle,
      'trial_ends_at', v_sub.trial_ends_at,
      'current_period_start', v_sub.current_period_start,
      'current_period_end', v_sub.current_period_end,
      'grace_ends_at', v_sub.grace_ends_at,
      'read_only_ends_at', v_sub.read_only_ends_at,
      'cancel_at_period_end', v_sub.cancel_at_period_end,
      'provider', v_sub.provider),
    -- The plan's current GST-exclusive INR price for the billing cycle (none for custom plans).
    'price', (
      select jsonb_build_object('amount', pp.amount, 'currency', pp.currency)
      from platform.plan_prices pp
      where pp.plan_id = v_plan.id and pp.billing_cycle = v_sub.billing_cycle and pp.currency = 'INR'
        and pp.valid_from <= now() and (pp.valid_to is null or pp.valid_to > now())
      order by pp.valid_from desc limit 1),
    'plan_modules', coalesce((
      select jsonb_agg(pm.module_key order by m.sort, pm.module_key)
      from platform.plan_modules pm join platform.modules m on m.key = pm.module_key
      where pm.plan_id = v_plan.id and m.is_active), '[]'::jsonb),
    'addons', coalesce((
      select jsonb_agg(jsonb_build_object(
        'type', si.item_type, 'ref_key', si.ref_key, 'quantity', si.quantity,
        'unit_amount', si.unit_amount, 'currency', si.currency) order by si.item_type, si.ref_key)
      from public.subscription_items si
      where si.subscription_id = v_sub.id and si.item_type <> 'plan'), '[]'::jsonb),
    -- One row per metric of an entitled module: the strictest limit across
    -- entitlements (overrides are already applied there) and current usage.
    'limits', coalesce((
      select jsonb_agg(jsonb_build_object(
        'metric', um.key, 'name', um.name, 'type', um.type, 'unit', um.unit,
        'used', coalesce((v_usage ->> um.key)::bigint, 0),
        'soft', l.soft, 'hard', l.hard,
        'overridden', exists (
          select 1 from public.tenant_limit_overrides o
          where o.tenant_id = p_tenant_id and o.metric_key = um.key
            and (o.expires_at is null or o.expires_at > now()))
      ) order by m.sort, um.key)
      from platform.usage_metrics um
      join platform.modules m on m.key = um.module_key
      cross join lateral (
        select min((te.limits -> um.key ->> 'soft')::bigint) as soft,
               min((te.limits -> um.key ->> 'hard')::bigint) as hard
        from public.tenant_entitlements te
        where te.tenant_id = p_tenant_id and te.limits ? um.key
      ) l
      where exists (select 1 from public.tenant_entitlements te
                    where te.tenant_id = p_tenant_id and te.module_key = um.module_key)), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(e order by e ->> 'at' desc) from (
        select jsonb_build_object('type', se.event_type, 'from', se.from_status,
                                  'to', se.to_status, 'at', se.created_at) as e
        from public.subscription_events se
        where se.subscription_id = v_sub.id
        order by se.created_at desc limit 10) x), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.subscription_overview(uuid) from public, anon;
grant execute on function public.subscription_overview(uuid) to authenticated;
