-- Phase 3 · Task 3.8: request context for the access guard (§14) + audit writes (§8.C).
--
-- access_context(tenant) returns, in one call, everything requireAccess()
-- needs for the caller in that business: membership and branch scope,
-- effective permissions, the subscription, entitlements, enabled modules,
-- feature flags and current usage. Null when the caller is not an active
-- member (or the business is closed): the app answers NOT_A_MEMBER.
--
-- write_audit_log() is the AuditService's way in: a signed-in member writes an
-- audit row for their own business (actor = auth.uid(), never a parameter).

-- ── Usage (§8.B) ───────────────────────────────────────────────────────────
-- Gauges that can be counted live are counted (users, branches, active
-- modules); everything else comes from usage_counters (period 'all' for
-- gauges, the tenant's current calendar month for period metrics).
create or replace function app_private.current_usage(p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with month as (
    select to_char(now() at time zone coalesce(
      (select s.timezone from public.tenant_settings s where s.tenant_id = p_tenant_id), 'Asia/Kolkata'),
      'YYYY-MM') as period
  )
  select coalesce(jsonb_object_agg(m.key, u.used), '{}'::jsonb)
  from platform.usage_metrics m
  cross join month
  cross join lateral (
    select case m.key
      when 'users' then (select count(*) from public.tenant_users tu
                         where tu.tenant_id = p_tenant_id and tu.status = 'active')
      when 'branches' then (select count(*) from public.tenant_branches b
                            where b.tenant_id = p_tenant_id and b.is_active)
      when 'active_modules' then (select count(*) from public.tenant_modules tm
                                  where tm.tenant_id = p_tenant_id and tm.is_enabled)
      else (select uc.used from public.usage_counters uc
            where uc.tenant_id = p_tenant_id and uc.metric_key = m.key
              and uc.period = case when m.type = 'period' then month.period else 'all' end)
    end as used
  ) u
  where u.used is not null
$$;

revoke all on function app_private.current_usage(uuid) from public;

-- ── access_context ─────────────────────────────────────────────────────────
create or replace function public.access_context(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_member public.tenant_users%rowtype;
  v_tenant public.tenants%rowtype;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;

  select * into v_member from public.tenant_users
  where tenant_id = p_tenant_id and user_id = v_user and status = 'active';
  if not found then
    return null;
  end if;
  select * into v_tenant from public.tenants where id = p_tenant_id;
  if v_tenant.status = 'closed' then
    return null;
  end if;

  return jsonb_build_object(
    'tenant', jsonb_build_object(
      'id', v_tenant.id,
      'slug', v_tenant.slug::text,
      'display_name', v_tenant.display_name,
      'status', v_tenant.status
    ),
    'membership', jsonb_build_object(
      'id', v_member.id,
      'is_owner', v_member.is_owner,
      'all_branches', v_member.all_branches,
      -- Active branches this member may work in.
      'branch_ids', coalesce((
        select jsonb_agg(b.id order by b.is_default desc, b.name, b.id)
        from public.tenant_branches b
        where b.tenant_id = p_tenant_id and b.is_active
          and (v_member.all_branches or exists (
            select 1 from public.tenant_user_branches tub
            where tub.tenant_user_id = v_member.id and tub.branch_id = b.id))
      ), '[]'::jsonb),
      'default_branch_id', (
        select b.id from public.tenant_branches b
        where b.tenant_id = p_tenant_id and b.is_default and b.is_active
      )
    ),
    'permissions', coalesce((
      select jsonb_agg(k order by k) from app_private.user_permission_keys(v_user, p_tenant_id) k
    ), '[]'::jsonb),
    -- The live subscription, else the most recent one (expired / closed).
    'subscription', (
      select jsonb_build_object(
        'status', s.status,
        'plan_key', p.key,
        'trial_ends_at', s.trial_ends_at,
        'current_period_end', s.current_period_end,
        'grace_ends_at', s.grace_ends_at,
        'read_only_ends_at', s.read_only_ends_at,
        'cancel_at_period_end', s.cancel_at_period_end
      )
      from public.subscriptions s
      join platform.plans p on p.id = s.plan_id
      where s.tenant_id = p_tenant_id
      order by s.status in ('expired', 'closed'), s.created_at desc
      limit 1
    ),
    'entitlements', coalesce((
      select jsonb_object_agg(te.module_key, jsonb_build_object(
        'features', te.features, 'limits', te.limits, 'source', te.source, 'valid_until', te.valid_until))
      from public.tenant_entitlements te
      where te.tenant_id = p_tenant_id and (te.valid_until is null or te.valid_until > now())
    ), '{}'::jsonb),
    'enabled_modules', coalesce((
      select jsonb_agg(tm.module_key order by tm.module_key)
      from public.tenant_modules tm
      where tm.tenant_id = p_tenant_id and tm.is_enabled
    ), '[]'::jsonb),
    'flags', coalesce((
      select jsonb_object_agg(f.key, app_private.feature_flag_enabled(f.key, p_tenant_id))
      from platform.feature_flags f
    ), '{}'::jsonb),
    'usage', app_private.current_usage(p_tenant_id)
  );
end;
$$;

revoke all on function public.access_context(uuid) from public, anon;
grant execute on function public.access_context(uuid) to authenticated;

-- ── write_audit_log (AuditService) ─────────────────────────────────────────
create or replace function public.write_audit_log(
  p_tenant_id   uuid,
  p_action      text,
  p_entity_type text,
  p_entity_id   text default null,
  p_changes     jsonb default '{}'::jsonb,
  p_ip          inet default null,
  p_user_agent  text default null,
  p_request_id  text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if not exists (
    select 1 from public.tenant_users
    where tenant_id = p_tenant_id and user_id = v_user and status = 'active'
  ) then
    raise exception 'not a member of this business' using errcode = '42501';
  end if;
  if p_action !~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$' then
    raise exception 'action must look like entity.verb' using errcode = '22023';
  end if;
  if p_entity_type !~ '^[a-z][a-z0-9_]*$' then
    raise exception 'entity type must be a lowercase word' using errcode = '22023';
  end if;

  return app_private.record_audit(
    p_tenant_id, 'user', v_user, p_action, p_entity_type, p_entity_id,
    coalesce(p_changes, '{}'::jsonb), p_ip, left(p_user_agent, 500), left(p_request_id, 100));
end;
$$;

revoke all on function public.write_audit_log(uuid, text, text, text, jsonb, inet, text, text) from public, anon;
grant execute on function public.write_audit_log(uuid, text, text, text, jsonb, inet, text, text) to authenticated;
