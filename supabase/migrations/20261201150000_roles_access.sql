-- Phase 5 · Task 5.6: roles (FR-BA-07, system roles) and a member's access
-- (FR-BA-06: multiple roles, branch scope).
--
--   list_roles()             roles with their permissions and member counts (role.view)
--   update_member_access()   a member's roles and branches (user.update, all branches)
--
-- update_member_access() follows the invitation rules (Task 3.4): at least one
-- role, never Owner, nobody grants permissions they do not hold, all branches
-- or at least one active branch. The owner's and your own access are fixed.
-- Custom roles and editing permissions are FR-BA-07/08 (CR).
--
-- Error codes (mapped in src/modules/tenants/services/roles.ts):
--   28000 not signed in · 42501 not allowed / granting more than you hold
--   P0002 member not found · 23503 unknown role or branch
--   MZ005 business not active · MZ007 owner role · MZ011 no role / branch given
--   MZ015 not allowed for this member (the owner, yourself, a removed member)

-- ── list_roles ─────────────────────────────────────────────────────────────
-- [{ id, key, name, description, is_system, is_locked, member_count,
--    permissions: [{ key, scope }] }], system roles in template order.
create or replace function public.list_roles(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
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
    select 1 from app_private.user_permission_keys(v_user, p_tenant_id) k where k = 'business_admin.role.view'
  ) then
    raise exception 'you cannot see the roles of this business' using errcode = '42501';
  end if;

  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id,
      'key', r.key,
      'name', r.name,
      'description', r.description,
      'is_system', r.is_system,
      'is_locked', r.is_locked,
      'member_count', (
        select count(*) from public.user_roles ur
        join public.tenant_users tu on tu.id = ur.tenant_user_id
        where ur.role_id = r.id and tu.status = 'active'),
      'permissions', coalesce((
        select jsonb_agg(jsonb_build_object('key', rp.permission_key, 'scope', rp.scope)
                         order by rp.permission_key)
        from public.role_permissions rp where rp.role_id = r.id), '[]'::jsonb)
    ) order by coalesce(rt.sort, 1000), r.name), '[]'::jsonb)
    from public.roles r
    left join platform.role_templates rt on rt.key = r.template_key
    where r.tenant_id = p_tenant_id
  );
end;
$$;

-- ── update_member_access ───────────────────────────────────────────────────
-- Replaces the member's roles and branch scope. Returns nothing; audited as
-- member.access_changed with before / after.
create or replace function public.update_member_access(
  p_member_id    uuid,
  p_role_ids     uuid[],
  p_all_branches boolean,
  p_branch_ids   uuid[] default '{}'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_member   public.tenant_users%rowtype;
  v_before   jsonb;
  v_after    jsonb;
  v_all      boolean := coalesce(p_all_branches, false);
  v_branches uuid[] := case when coalesce(p_all_branches, false) then '{}'::uuid[]
                            else coalesce(p_branch_ids, '{}'::uuid[]) end;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;

  -- Members of the tenant may know the member exists; others get "not found".
  select tu.* into v_member from public.tenant_users tu
  where tu.id = p_member_id
    and tu.tenant_id in (select app_private.current_user_tenant_ids())
  for update;
  if not found then
    raise exception 'member not found' using errcode = 'P0002';
  end if;

  perform app_private.require_branch_permission(v_member.tenant_id, 'business_admin.user.update');
  perform app_private.require_active_tenant(v_member.tenant_id);

  if v_member.is_owner then
    raise exception 'the owner''s access cannot be changed' using errcode = 'MZ015';
  end if;
  if v_member.user_id = v_user then
    raise exception 'you cannot change your own access' using errcode = 'MZ015';
  end if;
  if v_member.status not in ('active', 'suspended') then
    raise exception 'this member is %', v_member.status using errcode = 'MZ015';
  end if;

  -- Roles: at least one, all of this tenant, never Owner, nothing you do not hold.
  if coalesce(cardinality(p_role_ids), 0) = 0 then
    raise exception 'choose at least one role' using errcode = 'MZ011';
  end if;
  if exists (
    select r from unnest(p_role_ids) r
    except select id from public.roles where tenant_id = v_member.tenant_id
  ) then
    raise exception 'unknown role' using errcode = '23503';
  end if;
  if exists (select 1 from public.roles where id = any (p_role_ids) and key = 'owner') then
    raise exception 'the owner role cannot be given' using errcode = 'MZ007';
  end if;
  if exists (
    select rp.permission_key from public.role_permissions rp
    where rp.tenant_id = v_member.tenant_id and rp.role_id = any (p_role_ids)
    except select k from app_private.user_permission_keys(v_user, v_member.tenant_id) k
  ) then
    raise exception 'you cannot grant permissions you do not hold' using errcode = '42501';
  end if;

  -- Branches: all, or at least one active branch of this tenant.
  if not v_all then
    if cardinality(v_branches) = 0 then
      raise exception 'choose all branches or at least one branch' using errcode = 'MZ011';
    end if;
    if exists (
      select b from unnest(v_branches) b
      except select id from public.tenant_branches where tenant_id = v_member.tenant_id and is_active
    ) then
      raise exception 'unknown branch' using errcode = '23503';
    end if;
  end if;

  v_before := jsonb_build_object(
    'role_ids', coalesce((select jsonb_agg(role_id order by role_id) from public.user_roles
                          where tenant_user_id = p_member_id), '[]'::jsonb),
    'all_branches', v_member.all_branches,
    'branch_ids', coalesce((select jsonb_agg(branch_id order by branch_id) from public.tenant_user_branches
                            where tenant_user_id = p_member_id), '[]'::jsonb));

  delete from public.user_roles
  where tenant_user_id = p_member_id and role_id <> all (p_role_ids);
  insert into public.user_roles (tenant_id, tenant_user_id, role_id, created_by)
  select v_member.tenant_id, p_member_id, r, v_user from (select distinct unnest(p_role_ids) r) x
  on conflict (tenant_user_id, role_id) do nothing;

  delete from public.tenant_user_branches
  where tenant_user_id = p_member_id and branch_id <> all (v_branches);
  insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id, created_by)
  select v_member.tenant_id, p_member_id, b, v_user from (select distinct unnest(v_branches) b) x
  where not exists (
    select 1 from public.tenant_user_branches t where t.tenant_user_id = p_member_id and t.branch_id = x.b);

  update public.tenant_users set all_branches = v_all, updated_by = v_user where id = p_member_id;

  v_after := jsonb_build_object(
    'role_ids', (select jsonb_agg(r order by r) from (select distinct unnest(p_role_ids) r) x),
    'all_branches', v_all,
    'branch_ids', coalesce((select jsonb_agg(b order by b) from (select distinct unnest(v_branches) b) x),
                           '[]'::jsonb));

  if v_before is distinct from v_after then
    perform app_private.record_audit(v_member.tenant_id, 'user', v_user, 'member.access_changed',
      'tenant_user', p_member_id::text,
      jsonb_build_object('before', v_before, 'after', v_after, 'user_id', v_member.user_id));
  end if;
end;
$$;

revoke all on function public.list_roles(uuid) from public, anon;
revoke all on function public.update_member_access(uuid, uuid[], boolean, uuid[]) from public, anon;
grant execute on function public.list_roles(uuid) to authenticated;
grant execute on function public.update_member_access(uuid, uuid[], boolean, uuid[]) to authenticated;
