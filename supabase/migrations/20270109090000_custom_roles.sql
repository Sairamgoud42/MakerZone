-- Phase 11 · Task 11.8: custom roles (FR-BA-07, CR) and their permissions
-- (FR-BA-08), from the permission catalogue.
--
--   create_role(tenant, role)           a custom role → its id (business_admin.role.create)
--   update_role(tenant, role_id, role)  its name, description or permissions (business_admin.role.update)
--   delete_role(tenant, role_id)        once nobody holds it (business_admin.role.delete)
--
-- role: { name, description?, permissions: [{ key, scope? }] }; every field is
-- optional when updating, but at least one is given.
--
-- Rules:
--   * System roles come with MakerZone. They can be copied into a new role (the
--     page fills one in), never changed or deleted here.
--   * Names: 1–100 characters, unique in the business whatever their case
--     (system roles too). Descriptions: up to 500 characters.
--   * At least one permission, each from the catalogue, listed once. scope 'own'
--     ("only their own records") only where a system role uses it, as that is
--     where the services enforce it; 'all' otherwise (the default).
--   * Nobody grants permissions they don't hold (§15.1): each permission added,
--     or widened from 'own' to 'all', must be one the caller holds. Permissions
--     the role already has may stay.
--   * A role held by a member (invited, active or suspended) or offered by a
--     pending invitation can't be deleted. Removed members' links go with it.
--   * At most 30 custom roles per business.
--   * Audited: role.created, role.updated (before / after), role.deleted.
--
-- Changes apply at once: permissions are read from the roles on each request.
--
-- Error codes (mapped in src/modules/tenants/services/roles.ts):
--   28000 not signed in · 42501 not allowed / granting more than you hold
--   P0002 role not found · 22023 invalid input ('<field>: <problem>')
--   MZ005 business not active · MZ029 a system role, a role in use, or too many roles

-- ── Helpers ────────────────────────────────────────────────────────────────
-- The role's name, trimmed and checked: 1–100 characters, not used by another
-- role of the business.
create or replace function app_private.role_name(p_tenant_id uuid, p_role_id uuid, p_name jsonb)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if p_name is null or jsonb_typeof(p_name) <> 'string' then
    raise exception 'name: expected text' using errcode = '22023';
  end if;
  v_name := btrim(p_name #>> '{}');
  if char_length(v_name) = 0 then
    raise exception 'name: give the role a name' using errcode = '22023';
  end if;
  if char_length(v_name) > 100 then
    raise exception 'name: at most 100 characters' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.roles r
    where r.tenant_id = p_tenant_id
      and lower(btrim(r.name)) = lower(v_name)
      and r.id is distinct from p_role_id
  ) then
    raise exception 'name: another role is already called that' using errcode = '22023';
  end if;
  return v_name;
end;
$$;

-- The description, trimmed; null when empty.
create or replace function app_private.role_description(p_description jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_text text;
begin
  if p_description is null or jsonb_typeof(p_description) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p_description) <> 'string' then
    raise exception 'description: expected text' using errcode = '22023';
  end if;
  v_text := nullif(btrim(p_description #>> '{}'), '');
  if char_length(v_text) > 500 then
    raise exception 'description: at most 500 characters' using errcode = '22023';
  end if;
  return v_text;
end;
$$;

-- The permissions asked for, checked: [{ key, scope }] → rows.
create or replace function app_private.role_permission_rows(p_permissions jsonb)
returns table (permission_key text, scope text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_item  jsonb;
  v_key   text;
  v_scope text;
  v_seen  text[] := '{}';
begin
  if p_permissions is null or jsonb_typeof(p_permissions) <> 'array' then
    raise exception 'permissions: expected a list' using errcode = '22023';
  end if;
  if jsonb_array_length(p_permissions) = 0 then
    raise exception 'permissions: choose at least one' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(p_permissions) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'permissions: expected { key, scope }' using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_item, array['key', 'scope']);
    if jsonb_typeof(v_item -> 'key') is distinct from 'string' then
      raise exception 'permissions: expected { key, scope }' using errcode = '22023';
    end if;
    v_key := v_item ->> 'key';
    v_scope := coalesce(v_item ->> 'scope', 'all');

    if not exists (select 1 from platform.permissions p where p.key = v_key) then
      raise exception 'permissions: unknown permission %', v_key using errcode = '22023';
    end if;
    if v_key = any (v_seen) then
      raise exception 'permissions: % is listed twice', v_key using errcode = '22023';
    end if;
    if v_scope not in ('all', 'own') then
      raise exception 'permissions: scope is all or own' using errcode = '22023';
    end if;
    if v_scope = 'own' and not exists (
      select 1 from platform.role_template_permissions t
      where t.permission_key = v_key and t.scope = 'own'
    ) then
      raise exception 'permissions: % can''t be limited to their own records', v_key
        using errcode = '22023';
    end if;

    v_seen := v_seen || v_key;
    permission_key := v_key;
    scope := v_scope;
    return next;
  end loop;
end;
$$;

-- What the role is, for the audit log.
create or replace function app_private.role_snapshot(p_role_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'name', r.name,
    'description', r.description,
    'permissions', coalesce((
      select jsonb_agg(jsonb_build_object('key', rp.permission_key, 'scope', rp.scope)
                       order by rp.permission_key)
      from public.role_permissions rp where rp.role_id = r.id), '[]'::jsonb))
  from public.roles r where r.id = p_role_id
$$;

-- Raises unless the caller holds every permission of p_rows that p_role_id
-- doesn't already give as widely (all of them for a new role).
create or replace function app_private.require_grantable(
  p_tenant_id uuid,
  p_role_id   uuid,
  p_rows      jsonb
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if exists (
    select x.key
    from jsonb_to_recordset(p_rows) as x (key text, scope text)
    where not exists (
      select 1 from public.role_permissions rp
      where rp.role_id = p_role_id and rp.permission_key = x.key
        and (rp.scope = 'all' or x.scope = 'own')
    )
    except select k from app_private.user_permission_keys((select auth.uid()), p_tenant_id) k
  ) then
    raise exception 'you cannot grant permissions you do not hold' using errcode = '42501';
  end if;
end;
$$;

-- Replaces the role's permissions with p_rows ([{ key, scope }]).
create or replace function app_private.replace_role_permissions(
  p_tenant_id uuid,
  p_role_id   uuid,
  p_rows      jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.role_permissions rp
  where rp.role_id = p_role_id
    and not exists (
      select 1 from jsonb_to_recordset(p_rows) as x (key text, scope text)
      where x.key = rp.permission_key and x.scope = rp.scope);
  insert into public.role_permissions (tenant_id, role_id, permission_key, scope, created_by)
  select p_tenant_id, p_role_id, x.key, x.scope, (select auth.uid())
  from jsonb_to_recordset(p_rows) as x (key text, scope text)
  on conflict (role_id, permission_key) do nothing;
end;
$$;

-- A role of the business, locked for a change; raises when it isn't one or is
-- a system role.
create or replace function app_private.custom_role_for_update(p_tenant_id uuid, p_role_id uuid)
returns public.roles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.roles%rowtype;
begin
  select * into v_role from public.roles
  where id = p_role_id and tenant_id = p_tenant_id
  for update;
  if not found then
    raise exception 'role not found' using errcode = 'P0002';
  end if;
  if v_role.is_system then
    raise exception 'system roles can''t be changed; copy one into a new role instead'
      using errcode = 'MZ029';
  end if;
  return v_role;
end;
$$;

revoke all on function app_private.role_name(uuid, uuid, jsonb) from public;
revoke all on function app_private.role_description(jsonb) from public;
revoke all on function app_private.role_permission_rows(jsonb) from public;
revoke all on function app_private.role_snapshot(uuid) from public;
revoke all on function app_private.require_grantable(uuid, uuid, jsonb) from public;
revoke all on function app_private.replace_role_permissions(uuid, uuid, jsonb) from public;
revoke all on function app_private.custom_role_for_update(uuid, uuid) from public;

-- ── create_role ────────────────────────────────────────────────────────────
create or replace function public.create_role(p_tenant_id uuid, p_role jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user        uuid := (select auth.uid());
  v_name        text;
  v_description text;
  v_rows        jsonb;
  v_id          uuid;
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.role.create');
  perform app_private.require_active_tenant(p_tenant_id);
  if p_role is null or jsonb_typeof(p_role) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_role, array['name', 'description', 'permissions']);

  -- One custom role at a time per business, so the limit holds.
  perform 1 from public.tenants where id = p_tenant_id for update;
  if (select count(*) from public.roles where tenant_id = p_tenant_id and not is_system) >= 30 then
    raise exception 'a business can have up to 30 custom roles' using errcode = 'MZ029';
  end if;

  v_name := app_private.role_name(p_tenant_id, null, p_role -> 'name');
  v_description := app_private.role_description(p_role -> 'description');
  select coalesce(jsonb_agg(jsonb_build_object('key', x.permission_key, 'scope', x.scope)), '[]'::jsonb)
    into v_rows
  from app_private.role_permission_rows(p_role -> 'permissions') x;
  perform app_private.require_grantable(p_tenant_id, null, v_rows);

  insert into public.roles (tenant_id, key, name, description, created_by, updated_by)
  values (p_tenant_id, 'custom_' || substr(md5(gen_random_uuid()::text), 1, 12),
          v_name, v_description, v_user, v_user)
  returning id into v_id;
  perform app_private.replace_role_permissions(p_tenant_id, v_id, v_rows);

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'role.created', 'role', v_id::text,
    app_private.role_snapshot(v_id));
  return v_id;
end;
$$;

-- ── update_role ────────────────────────────────────────────────────────────
create or replace function public.update_role(p_tenant_id uuid, p_role_id uuid, p_role jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_role   public.roles%rowtype;
  v_before jsonb;
  v_after  jsonb;
  v_rows   jsonb;
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.role.update');
  perform app_private.require_active_tenant(p_tenant_id);
  if p_role is null or jsonb_typeof(p_role) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_role, array['name', 'description', 'permissions']);
  if not (p_role ?| array['name', 'description', 'permissions']) then
    raise exception 'nothing to change' using errcode = '22023';
  end if;

  v_role := app_private.custom_role_for_update(p_tenant_id, p_role_id);
  v_before := app_private.role_snapshot(p_role_id);

  if p_role ? 'name' then
    v_role.name := app_private.role_name(p_tenant_id, p_role_id, p_role -> 'name');
  end if;
  if p_role ? 'description' then
    v_role.description := app_private.role_description(p_role -> 'description');
  end if;
  if p_role ? 'permissions' then
    select coalesce(jsonb_agg(jsonb_build_object('key', x.permission_key, 'scope', x.scope)), '[]'::jsonb)
      into v_rows
    from app_private.role_permission_rows(p_role -> 'permissions') x;
    perform app_private.require_grantable(p_tenant_id, p_role_id, v_rows);
  end if;

  update public.roles
     set name = v_role.name, description = v_role.description, updated_by = v_user
   where id = p_role_id
     and (name, description) is distinct from (v_role.name, v_role.description);
  if v_rows is not null then
    perform app_private.replace_role_permissions(p_tenant_id, p_role_id, v_rows);
  end if;

  v_after := app_private.role_snapshot(p_role_id);
  if v_after is distinct from v_before then
    perform app_private.record_audit(p_tenant_id, 'user', v_user, 'role.updated', 'role',
      p_role_id::text, jsonb_build_object('before', v_before, 'after', v_after));
  end if;
end;
$$;

-- ── delete_role ────────────────────────────────────────────────────────────
create or replace function public.delete_role(p_tenant_id uuid, p_role_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user        uuid := (select auth.uid());
  v_before      jsonb;
  v_members     integer;
  v_invitations integer;
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.role.delete');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.custom_role_for_update(p_tenant_id, p_role_id);

  select count(*) into v_members
  from public.user_roles ur
  join public.tenant_users tu on tu.id = ur.tenant_user_id
  where ur.role_id = p_role_id and tu.status <> 'removed';
  if v_members > 0 then
    raise exception '% % this role; give them another role first', v_members,
      case when v_members = 1 then 'person holds' else 'people hold' end
      using errcode = 'MZ029';
  end if;
  select count(*) into v_invitations
  from public.invitations i
  where i.tenant_id = p_tenant_id and i.status = 'pending' and i.expires_at > now()
    and p_role_id = any (i.role_ids);
  if v_invitations > 0 then
    raise exception '% % waiting to be accepted % this role; cancel % first', v_invitations,
      case when v_invitations = 1 then 'invitation' else 'invitations' end,
      case when v_invitations = 1 then 'offers' else 'offer' end,
      case when v_invitations = 1 then 'it' else 'them' end
      using errcode = 'MZ029';
  end if;

  v_before := app_private.role_snapshot(p_role_id);
  delete from public.user_roles where role_id = p_role_id;
  delete from public.roles where id = p_role_id;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'role.deleted', 'role',
    p_role_id::text, v_before);
end;
$$;

revoke all on function public.create_role(uuid, jsonb) from public, anon;
revoke all on function public.update_role(uuid, uuid, jsonb) from public, anon;
revoke all on function public.delete_role(uuid, uuid) from public, anon;
grant execute on function public.create_role(uuid, jsonb) to authenticated;
grant execute on function public.update_role(uuid, uuid, jsonb) to authenticated;
grant execute on function public.delete_role(uuid, uuid) to authenticated;
