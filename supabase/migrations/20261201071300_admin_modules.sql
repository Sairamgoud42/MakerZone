-- Phase 4 · Task 4.4: module catalogue and dependencies for Super Admins (FR-SA-03).
--
--   admin_list_modules()                         every module with its dependencies,
--                                                plans and how many businesses have it
--   admin_update_module(key, changes)            description, is_active
--   admin_set_module_dependency(key, requires, type)   type 'hard' | 'soft' | null (remove)
--
-- Viewing: any platform admin with MFA. Changes: Super Admin, audited, and the
-- affected businesses' entitlements are recomputed in the same transaction
-- (deactivated modules drop out; dependencies are re-resolved).
--
-- Rules: platform / core modules are always on · a module cannot be switched
-- off while an active module hard-depends on it · hard dependencies stay
-- acyclic · names, kinds and releases come from the code registry (pnpm db:catalog).
--
-- Error codes: 42501 not allowed · P0002 unknown module · MZ006 still needed by
-- other modules · MZ011 invalid change (core module, cycle, self, unknown field)

-- Recomputes every business that could be affected by a change to p_module:
-- those entitled to it now, and those whose plan or add-ons include it.
create or replace function app_private.recompute_entitlements_for_module(p_module text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_count  integer := 0;
begin
  for v_tenant in
    select distinct s.tenant_id
    from public.subscriptions s
    where s.status not in ('expired', 'closed')
      and (
        exists (select 1 from public.tenant_entitlements e
                where e.tenant_id = s.tenant_id and e.module_key = p_module)
        or exists (select 1 from platform.plan_modules pm
                   where pm.plan_id = s.plan_id and pm.module_key = p_module)
        or exists (select 1 from public.subscription_items si
                   where si.subscription_id = s.id and si.item_type = 'module' and si.ref_key = p_module)
        -- Modules that hard-depend on it pull it in (soft dependencies do not).
        or exists (select 1 from platform.module_dependencies d
                   join public.tenant_entitlements e on e.module_key = d.module_key
                   where d.requires_module_key = p_module and d.type = 'hard'
                     and e.tenant_id = s.tenant_id)
      )
  loop
    perform app_private.recompute_entitlements(v_tenant);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function app_private.recompute_entitlements_for_module(text) from public;

-- ── admin_list_modules ─────────────────────────────────────────────────────
create or replace function public.admin_list_modules()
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
      'key', m.key, 'name', m.name, 'description', m.description, 'kind', m.kind,
      'release', m.release, 'is_active', m.is_active, 'is_core', m.is_core,
      'requires', coalesce((
        select jsonb_agg(jsonb_build_object('key', d.requires_module_key, 'type', d.type)
                         order by d.type, d.requires_module_key)
        from platform.module_dependencies d where d.module_key = m.key), '[]'::jsonb),
      'required_by', coalesce((
        select jsonb_agg(jsonb_build_object('key', d.module_key, 'type', d.type)
                         order by d.type, d.module_key)
        from platform.module_dependencies d where d.requires_module_key = m.key), '[]'::jsonb),
      'plans', coalesce((
        select jsonb_agg(p.key order by p.sort, p.key)
        from platform.plan_modules pm join platform.plans p on p.id = pm.plan_id
        where pm.module_key = m.key), '[]'::jsonb),
      'tenants_entitled', (select count(*) from public.tenant_entitlements e where e.module_key = m.key),
      'tenants_enabled', (select count(*) from public.tenant_modules tm
                          where tm.module_key = m.key and tm.is_enabled)
    ) order by m.sort, m.key)
    from platform.modules m
  ), '[]'::jsonb);
end;
$$;

-- ── admin_update_module ────────────────────────────────────────────────────
-- p_changes: { "description": text | null, "is_active": boolean }
create or replace function public.admin_update_module(p_key text, p_changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin    uuid := (select auth.uid());
  v_before   platform.modules%rowtype;
  v_after    platform.modules%rowtype;
  v_needed   text[];
  v_affected integer := 0;
begin
  if not app_private.is_platform_admin(array['super_admin']) then
    raise exception 'Super Admins only' using errcode = '42501';
  end if;
  perform app_private.reject_unknown_keys(p_changes, array['description', 'is_active']);
  if p_changes ? 'is_active' and jsonb_typeof(p_changes -> 'is_active') <> 'boolean' then
    raise exception 'is_active must be true or false' using errcode = 'MZ011';
  end if;
  if p_changes ? 'description' and jsonb_typeof(p_changes -> 'description') not in ('string', 'null') then
    raise exception 'description must be text' using errcode = 'MZ011';
  end if;

  select * into v_before from platform.modules where key = p_key for update;
  if not found then
    raise exception 'unknown module %', p_key using errcode = 'P0002';
  end if;

  if (p_changes ->> 'is_active')::boolean is false and v_before.is_active then
    if v_before.is_core then
      raise exception '% is a core module and is always on', v_before.name using errcode = 'MZ011';
    end if;
    select array_agg(m.name order by m.name) into v_needed
    from platform.module_dependencies d
    join platform.modules m on m.key = d.module_key and m.is_active
    where d.requires_module_key = p_key and d.type = 'hard';
    if v_needed is not null then
      raise exception 'still needed by: %', array_to_string(v_needed, ', ')
        using errcode = 'MZ006', detail = json_build_object('required_by', v_needed)::text;
    end if;
  end if;

  update platform.modules set
    description = case when p_changes ? 'description'
                       then nullif(btrim(p_changes ->> 'description'), '') else description end,
    is_active = coalesce((p_changes ->> 'is_active')::boolean, is_active)
  where key = p_key
  returning * into v_after;

  if v_after.is_active is distinct from v_before.is_active then
    v_affected := app_private.recompute_entitlements_for_module(p_key);
  end if;

  perform app_private.record_audit(null, 'platform_admin', v_admin,
    case when v_after.is_active and not v_before.is_active then 'module.activated'
         when v_before.is_active and not v_after.is_active then 'module.deactivated'
         else 'module.updated' end,
    'module', p_key,
    jsonb_build_object(
      'before', jsonb_build_object('description', v_before.description, 'is_active', v_before.is_active),
      'after', jsonb_build_object('description', v_after.description, 'is_active', v_after.is_active),
      'businesses_recomputed', v_affected));

  return jsonb_build_object('businesses_recomputed', v_affected);
end;
$$;

-- ── admin_set_module_dependency ────────────────────────────────────────────
create or replace function public.admin_set_module_dependency(p_key text, p_requires text, p_type text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin    uuid := (select auth.uid());
  v_before   text;
  v_affected integer;
begin
  if not app_private.is_platform_admin(array['super_admin']) then
    raise exception 'Super Admins only' using errcode = '42501';
  end if;
  if p_type is not null and p_type not in ('hard', 'soft') then
    raise exception 'type must be hard or soft' using errcode = 'MZ011';
  end if;
  if not exists (select 1 from platform.modules where key = p_key)
     or not exists (select 1 from platform.modules where key = p_requires) then
    raise exception 'unknown module' using errcode = 'P0002';
  end if;
  if p_key = p_requires then
    raise exception 'a module cannot depend on itself' using errcode = 'MZ011';
  end if;

  -- A new hard dependency must not close a loop: p_requires may not (indirectly) need p_key.
  if p_type = 'hard' and exists (
    with recursive needs (key) as (
      select d.requires_module_key from platform.module_dependencies d
      where d.module_key = p_requires and d.type = 'hard'
      union
      select d.requires_module_key from platform.module_dependencies d
      join needs n on d.module_key = n.key
      where d.type = 'hard'
    )
    select 1 from needs where key = p_key
  ) then
    raise exception 'that would make a dependency loop' using errcode = 'MZ011';
  end if;

  select type into v_before from platform.module_dependencies
  where module_key = p_key and requires_module_key = p_requires;

  if p_type is null then
    delete from platform.module_dependencies where module_key = p_key and requires_module_key = p_requires;
  else
    insert into platform.module_dependencies (module_key, requires_module_key, type)
    values (p_key, p_requires, p_type)
    on conflict (module_key, requires_module_key) do update set type = excluded.type;
  end if;

  v_affected := app_private.recompute_entitlements_for_module(p_key);

  perform app_private.record_audit(null, 'platform_admin', v_admin, 'module.dependency_changed', 'module', p_key,
    jsonb_build_object('requires', p_requires, 'before', v_before, 'after', p_type,
                       'businesses_recomputed', v_affected));
  return jsonb_build_object('businesses_recomputed', v_affected);
end;
$$;

revoke all on function public.admin_list_modules() from public, anon;
revoke all on function public.admin_update_module(text, jsonb) from public, anon;
revoke all on function public.admin_set_module_dependency(text, text, text) from public, anon;
grant execute on function public.admin_list_modules() to authenticated;
grant execute on function public.admin_update_module(text, jsonb) to authenticated;
grant execute on function public.admin_set_module_dependency(text, text, text) to authenticated;
