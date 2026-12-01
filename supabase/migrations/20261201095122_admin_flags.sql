-- Phase 4 · Task 4.8: feature flag manager (FR-SA-12, §8.Q).
--
--   admin_list_flags()                         flags with their rules
--   admin_save_flag(key, flag)                 create, or edit description / type / default / module
--   admin_delete_flag(key, reason)             remove a flag (code treats unknown flags as off)
--   admin_set_flag_rule(key, scope, target, enabled, rollout, reason)
--       scope 'global' (target null; rollout 0–100 optional) · 'plan' (target = plan key)
--       · 'tenant' (target = business slug); enabled null removes the rule
--   admin_explain_flag(key, slug)              on or off for one business, and which rule decided
--
-- Viewing: any platform admin with MFA. Changes: Super Admin, audited. The
-- guard reads flags per request (access_context), so changes apply at once.
-- Evaluation is app_private.feature_flag_enabled(): tenant → plan → global
-- (rollout: a stable 0–99 bucket per flag and business) → default.
--
-- Error codes: 42501 not allowed · P0002 unknown flag / plan / business ·
-- MZ011 invalid request · 23514 bad key / type / rollout · 22023 unknown field

-- ── admin_list_flags ───────────────────────────────────────────────────────
create or replace function public.admin_list_flags()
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
    select jsonb_agg(jsonb_build_object(
      'key', f.key, 'description', f.description, 'type', f.type,
      'default_enabled', f.default_enabled, 'module_key', f.module_key, 'updated_at', f.updated_at,
      'global', (select jsonb_build_object('enabled', r.enabled, 'rollout_percent', r.rollout_percent)
                 from platform.feature_flag_rules r where r.flag_key = f.key and r.scope = 'global'),
      'plans', coalesce((
        select jsonb_agg(jsonb_build_object('plan_key', p.key, 'plan_name', p.name, 'enabled', r.enabled)
                         order by p.sort, p.key)
        from platform.feature_flag_rules r join platform.plans p on p.id = r.plan_id
        where r.flag_key = f.key and r.scope = 'plan'), '[]'::jsonb),
      'tenants', coalesce((
        select jsonb_agg(jsonb_build_object('tenant_id', t.id, 'slug', t.slug::text,
                                            'display_name', t.display_name, 'enabled', r.enabled)
                         order by t.display_name)
        from platform.feature_flag_rules r join public.tenants t on t.id = r.tenant_id
        where r.flag_key = f.key and r.scope = 'tenant'), '[]'::jsonb)
    ) order by f.key)
    from platform.feature_flags f
  ), '[]'::jsonb);
end;
$$;

-- ── admin_save_flag ────────────────────────────────────────────────────────
-- p_flag: { description, type, default_enabled, module_key }. A new key needs a description.
create or replace function public.admin_save_flag(p_key text, p_flag jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_super_admin();
  v_before platform.feature_flags%rowtype;
  v_after  platform.feature_flags%rowtype;
begin
  perform app_private.reject_unknown_keys(p_flag, array['description', 'type', 'default_enabled', 'module_key']);
  if p_flag ? 'module_key' and p_flag ->> 'module_key' is not null
     and not exists (select 1 from platform.modules where key = p_flag ->> 'module_key') then
    raise exception 'unknown module %', p_flag ->> 'module_key' using errcode = 'P0002';
  end if;

  select * into v_before from platform.feature_flags where key = p_key for update;
  if not found then
    -- Kill switches guard risky paths: they start on, and are switched off when needed.
    insert into platform.feature_flags (key, description, type, default_enabled, module_key, updated_by)
    values (p_key, btrim(p_flag ->> 'description'), coalesce(p_flag ->> 'type', 'release'),
            coalesce((p_flag ->> 'default_enabled')::boolean, coalesce(p_flag ->> 'type', 'release') = 'kill_switch'),
            p_flag ->> 'module_key', v_admin)
    returning * into v_after;
  else
    update platform.feature_flags set
      description     = case when p_flag ? 'description' then btrim(p_flag ->> 'description') else description end,
      type            = coalesce(p_flag ->> 'type', type),
      default_enabled = coalesce((p_flag ->> 'default_enabled')::boolean, default_enabled),
      module_key      = case when p_flag ? 'module_key' then p_flag ->> 'module_key' else module_key end,
      updated_by      = v_admin
    where key = p_key
    returning * into v_after;
  end if;

  perform app_private.record_audit(null, 'platform_admin', v_admin,
    case when v_before.key is null then 'feature_flag.created' else 'feature_flag.updated' end,
    'feature_flag', p_key,
    jsonb_build_object('before', case when v_before.key is null then null else to_jsonb(v_before) end,
                       'after', to_jsonb(v_after)));
end;
$$;

-- ── admin_delete_flag ──────────────────────────────────────────────────────
create or replace function public.admin_delete_flag(p_key text, p_reason text)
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
  delete from platform.feature_flags f where f.key = p_key returning to_jsonb(f) into v_before;
  if v_before is null then
    raise exception 'unknown flag %', p_key using errcode = 'P0002';
  end if;
  perform app_private.record_audit(null, 'platform_admin', v_admin, 'feature_flag.deleted', 'feature_flag', p_key,
    jsonb_build_object('before', v_before, 'reason', v_reason));
end;
$$;

-- ── admin_set_flag_rule ────────────────────────────────────────────────────
create or replace function public.admin_set_flag_rule(
  p_key text, p_scope text, p_target text, p_enabled boolean,
  p_rollout_percent smallint default null, p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_super_admin();
  v_plan   uuid;
  v_tenant uuid;
  v_before jsonb;
begin
  if not exists (select 1 from platform.feature_flags where key = p_key) then
    raise exception 'unknown flag %', p_key using errcode = 'P0002';
  end if;
  if p_scope not in ('global', 'plan', 'tenant') then
    raise exception 'scope must be global, plan or tenant' using errcode = 'MZ011';
  end if;
  if p_rollout_percent is not null and p_scope <> 'global' then
    raise exception 'a percentage rollout is only for the global rule' using errcode = 'MZ011';
  end if;

  if p_scope = 'plan' then
    select id into v_plan from platform.plans where key = p_target;
    if v_plan is null then
      raise exception 'unknown plan %', p_target using errcode = 'P0002';
    end if;
  elsif p_scope = 'tenant' then
    select id into v_tenant from public.tenants where slug = lower(btrim(p_target));
    if v_tenant is null then
      raise exception 'no business with the address %', p_target using errcode = 'P0002';
    end if;
  end if;

  select jsonb_build_object('enabled', r.enabled, 'rollout_percent', r.rollout_percent) into v_before
  from platform.feature_flag_rules r
  where r.flag_key = p_key and r.scope = p_scope
    and r.plan_id is not distinct from v_plan and r.tenant_id is not distinct from v_tenant;

  delete from platform.feature_flag_rules r
  where r.flag_key = p_key and r.scope = p_scope
    and r.plan_id is not distinct from v_plan and r.tenant_id is not distinct from v_tenant;
  if p_enabled is not null then
    insert into platform.feature_flag_rules (flag_key, scope, plan_id, tenant_id, enabled, rollout_percent, note, created_by)
    values (p_key, p_scope, v_plan, v_tenant, p_enabled, p_rollout_percent, nullif(btrim(p_reason), ''), v_admin);
  end if;

  perform app_private.record_audit(v_tenant, 'platform_admin', v_admin, 'feature_flag.rule_changed', 'feature_flag', p_key,
    jsonb_build_object('scope', p_scope, 'target', p_target, 'before', v_before,
                       'after', case when p_enabled is null then null
                                     else jsonb_build_object('enabled', p_enabled, 'rollout_percent', p_rollout_percent) end,
                       'reason', nullif(btrim(p_reason), '')));
end;
$$;

-- ── admin_explain_flag ─────────────────────────────────────────────────────
-- Mirrors feature_flag_enabled() step by step, saying which rule decided.
create or replace function public.admin_explain_flag(p_key text, p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant  public.tenants%rowtype;
  v_flag    platform.feature_flags%rowtype;
  v_rule    platform.feature_flag_rules%rowtype;
  v_bucket  integer;
  v_result  boolean;
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  select * into v_flag from platform.feature_flags where key = p_key;
  if not found then
    raise exception 'unknown flag %', p_key using errcode = 'P0002';
  end if;
  select * into v_tenant from public.tenants where slug = lower(btrim(p_slug));
  if not found then
    raise exception 'no business with the address %', p_slug using errcode = 'P0002';
  end if;

  v_bucket := app_private.rollout_bucket(p_key, v_tenant.id);
  v_result := app_private.feature_flag_enabled(p_key, v_tenant.id);

  select * into v_rule from platform.feature_flag_rules
  where flag_key = p_key and scope = 'tenant' and tenant_id = v_tenant.id;
  if found then
    return jsonb_build_object('enabled', v_result, 'decided_by', 'tenant', 'bucket', v_bucket,
                              'business', v_tenant.display_name);
  end if;

  select r.* into v_rule from platform.feature_flag_rules r
  join public.subscriptions s on s.plan_id = r.plan_id and s.tenant_id = v_tenant.id
                              and s.status not in ('expired', 'closed')
  where r.flag_key = p_key and r.scope = 'plan';
  if found then
    return jsonb_build_object('enabled', v_result, 'decided_by', 'plan', 'bucket', v_bucket,
                              'business', v_tenant.display_name,
                              'plan_key', (select key from platform.plans where id = v_rule.plan_id));
  end if;

  select * into v_rule from platform.feature_flag_rules where flag_key = p_key and scope = 'global';
  if found and (v_rule.rollout_percent is null or v_bucket < v_rule.rollout_percent) then
    return jsonb_build_object('enabled', v_result,
                              'decided_by', case when v_rule.rollout_percent is null then 'global' else 'rollout' end,
                              'bucket', v_bucket, 'rollout_percent', v_rule.rollout_percent,
                              'business', v_tenant.display_name);
  end if;

  return jsonb_build_object('enabled', v_result,
                            'decided_by', case when found then 'outside_rollout' else 'default' end,
                            'bucket', v_bucket, 'rollout_percent', v_rule.rollout_percent,
                            'business', v_tenant.display_name);
end;
$$;

revoke all on function public.admin_list_flags() from public, anon;
revoke all on function public.admin_save_flag(text, jsonb) from public, anon;
revoke all on function public.admin_delete_flag(text, text) from public, anon;
revoke all on function public.admin_set_flag_rule(text, text, text, boolean, smallint, text) from public, anon;
revoke all on function public.admin_explain_flag(text, text) from public, anon;
grant execute on function public.admin_list_flags() to authenticated;
grant execute on function public.admin_save_flag(text, jsonb) to authenticated;
grant execute on function public.admin_delete_flag(text, text) to authenticated;
grant execute on function public.admin_set_flag_rule(text, text, text, boolean, smallint, text) to authenticated;
grant execute on function public.admin_explain_flag(text, text) to authenticated;
