-- Phase 4 · Task 4.7: entitlement & usage viewer and per-business limit overrides.
--
--   admin_get_entitlements(tenant)     modules (and why), limits (plan / override /
--                                      effective) against current usage
--   admin_set_limit_override(tenant, metric, soft, hard, reason, expires_at)
--   admin_remove_limit_override(tenant, metric, reason)
--   admin_usage_alerts(limit)          businesses at or over a warning level or hard limit
--
-- Viewing: any platform admin with MFA. Overrides: Super Admin, reason required,
-- audited, entitlements recomputed. An override replaces the plan's limits for
-- that metric (null = no limit of that kind) until it expires; quota packs
-- (add-on units) are added on top, as recompute_entitlements() already does.
--
-- Error codes: 42501 not allowed · P0002 unknown business / metric / override ·
-- MZ011 invalid request (reason, expiry in the past) · 23514 soft above hard

-- ── admin_get_entitlements ─────────────────────────────────────────────────
create or replace function public.admin_get_entitlements(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_plan  uuid;
  v_usage jsonb;
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  if not exists (select 1 from public.tenants where id = p_tenant_id) then
    raise exception 'business not found' using errcode = 'P0002';
  end if;
  select plan_id into v_plan from public.subscriptions
  where tenant_id = p_tenant_id and status not in ('expired', 'closed');
  v_usage := app_private.current_usage(p_tenant_id);

  return jsonb_build_object(
    'modules', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', m.key, 'name', m.name, 'kind', m.kind,
        'source', e.source, 'valid_until', e.valid_until, 'features', coalesce(e.features, '{}'::jsonb),
        'enabled', coalesce(tm.is_enabled, false))
        order by m.sort, m.key)
      from public.tenant_entitlements e
      join platform.modules m on m.key = e.module_key
      left join public.tenant_modules tm on tm.tenant_id = e.tenant_id and tm.module_key = e.module_key
      where e.tenant_id = p_tenant_id), '[]'::jsonb),
    'limits', coalesce((
      select jsonb_agg(jsonb_build_object(
        'metric', um.key, 'name', um.name, 'type', um.type, 'unit', um.unit, 'module', um.module_key,
        'used', coalesce((v_usage ->> um.key)::bigint, 0),
        'plan', case when pl.metric_key is null then null
                     else jsonb_build_object('soft', pl.soft_limit, 'hard', pl.hard_limit) end,
        'override', case when o.metric_key is null then null
                         else jsonb_build_object('soft', o.soft_limit, 'hard', o.hard_limit, 'reason', o.reason,
                                                 'expires_at', o.expires_at,
                                                 'active', o.expires_at is null or o.expires_at > now(),
                                                 'created_by_email', u.email::text) end,
        -- What the guard enforces now (from tenant_entitlements; null = unlimited).
        'effective', (select e.limits -> um.key from public.tenant_entitlements e
                      where e.tenant_id = p_tenant_id and e.limits ? um.key limit 1))
        order by um.module_key, um.key)
      from platform.usage_metrics um
      left join platform.plan_limits pl on pl.metric_key = um.key and pl.plan_id = v_plan
      left join public.tenant_limit_overrides o on o.metric_key = um.key and o.tenant_id = p_tenant_id
      left join auth.users u on u.id = o.created_by), '[]'::jsonb)
  );
end;
$$;

-- ── Overrides ──────────────────────────────────────────────────────────────
create or replace function public.admin_set_limit_override(
  p_tenant_id uuid, p_metric text, p_soft bigint, p_hard bigint, p_reason text,
  p_expires_at timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_super_admin();
  v_reason text := app_private.require_reason(p_reason);
  v_before jsonb;
begin
  if not exists (select 1 from public.tenants where id = p_tenant_id) then
    raise exception 'business not found' using errcode = 'P0002';
  end if;
  if not exists (select 1 from platform.usage_metrics where key = p_metric) then
    raise exception 'unknown metric %', p_metric using errcode = 'P0002';
  end if;
  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'the expiry must be in the future' using errcode = 'MZ011';
  end if;

  select to_jsonb(o) - 'tenant_id' into v_before from public.tenant_limit_overrides o
  where tenant_id = p_tenant_id and metric_key = p_metric;

  insert into public.tenant_limit_overrides (tenant_id, metric_key, soft_limit, hard_limit, reason, expires_at, created_by)
  values (p_tenant_id, p_metric, p_soft, p_hard, v_reason, p_expires_at, v_admin)
  on conflict (tenant_id, metric_key) do update
    set soft_limit = excluded.soft_limit, hard_limit = excluded.hard_limit, reason = excluded.reason,
        expires_at = excluded.expires_at, created_by = excluded.created_by;

  perform app_private.record_audit(p_tenant_id, 'platform_admin', v_admin, 'limit_override.set', 'limit_override',
    p_metric, jsonb_build_object('before', v_before,
      'after', jsonb_build_object('soft', p_soft, 'hard', p_hard, 'expires_at', p_expires_at),
      'reason', v_reason));
  perform app_private.recompute_entitlements(p_tenant_id);
end;
$$;

create or replace function public.admin_remove_limit_override(p_tenant_id uuid, p_metric text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_super_admin();
  v_reason text := app_private.require_reason(p_reason);
  v_before jsonb;
begin
  delete from public.tenant_limit_overrides o
  where o.tenant_id = p_tenant_id and o.metric_key = p_metric
  returning to_jsonb(o) - 'tenant_id' into v_before;
  if v_before is null then
    raise exception 'no override for % on this business', p_metric using errcode = 'P0002';
  end if;

  perform app_private.record_audit(p_tenant_id, 'platform_admin', v_admin, 'limit_override.removed', 'limit_override',
    p_metric, jsonb_build_object('before', v_before, 'reason', v_reason));
  perform app_private.recompute_entitlements(p_tenant_id);
end;
$$;

-- ── admin_usage_alerts ─────────────────────────────────────────────────────
-- Businesses (active, with a live subscription) whose usage has reached a
-- warning level or hard limit, the fullest first.
create or replace function public.admin_usage_alerts(p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(a order by a.ratio desc nulls last, a.display_name)
    from (select * from (
      select t.id as tenant_id, t.slug::text as slug, t.display_name,
             lim.key as metric, um.name as metric_name, um.unit,
             (usage.value)::bigint as used,
             (lim.value ->> 'soft')::bigint as soft, (lim.value ->> 'hard')::bigint as hard,
             case when (lim.value ->> 'hard') is not null and (usage.value)::bigint >= (lim.value ->> 'hard')::bigint
                  then 'at_limit' else 'warning' end as level,
             round((usage.value)::numeric / nullif(coalesce((lim.value ->> 'hard')::numeric, (lim.value ->> 'soft')::numeric), 0), 3) as ratio
      from public.tenants t
      join public.subscriptions s on s.tenant_id = t.id and s.status not in ('expired', 'closed')
      cross join lateral app_private.current_usage(t.id) cu (u)
      join public.tenant_entitlements e on e.tenant_id = t.id
      cross join lateral jsonb_each(e.limits) lim (key, value)
      cross join lateral (select cu.u -> lim.key) usage (value)
      join platform.usage_metrics um on um.key = lim.key
      where t.status = 'active'
        and usage.value is not null
        and (
          ((lim.value ->> 'soft') is not null and (usage.value)::bigint >= (lim.value ->> 'soft')::bigint)
          or ((lim.value ->> 'hard') is not null and (usage.value)::bigint >= (lim.value ->> 'hard')::bigint)
        )
    ) ranked
    order by ratio desc nulls last, display_name
    limit greatest(1, least(coalesce(p_limit, 50), 200))
    ) a
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_get_entitlements(uuid) from public, anon;
revoke all on function public.admin_set_limit_override(uuid, text, bigint, bigint, text, timestamptz) from public, anon;
revoke all on function public.admin_remove_limit_override(uuid, text, text) from public, anon;
revoke all on function public.admin_usage_alerts(integer) from public, anon;
grant execute on function public.admin_get_entitlements(uuid) to authenticated;
grant execute on function public.admin_set_limit_override(uuid, text, bigint, bigint, text, timestamptz) to authenticated;
grant execute on function public.admin_remove_limit_override(uuid, text, text) to authenticated;
grant execute on function public.admin_usage_alerts(integer) to authenticated;
