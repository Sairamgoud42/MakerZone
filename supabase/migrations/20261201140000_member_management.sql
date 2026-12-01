-- Phase 5 · Task 5.5: users page (FR-BA-06) — list members, deactivate and
-- reactivate them. Invitations already have their functions (Task 3.4).
--
--   list_members()        members with email, name, roles and branches (user.view)
--   set_member_status()   active ↔ suspended (user.delete, all branches)
--
-- Members see each other's emails here only through list_members(): profiles
-- and auth.users stay private to their owner.
--
-- Error codes (mapped in src/modules/tenants/services/members.ts):
--   28000 not signed in · 42501 not allowed · P0002 member not found
--   22023 unknown status · MZ005 business not active
--   MZ015 not allowed for this member (the owner, yourself, not active/suspended)
--   MZ016 the plan's user limit is reached (reactivating)

-- ── Users limit (like check_branch_limit) ──────────────────────────────────
create or replace function app_private.check_user_limit(p_tenant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit bigint;
  v_used  bigint;
begin
  perform 1 from public.tenants where id = p_tenant_id for update;

  select min((te.limits -> 'users' ->> 'hard')::bigint) into v_limit
  from public.tenant_entitlements te
  where te.tenant_id = p_tenant_id and te.limits -> 'users' ->> 'hard' is not null;
  if v_limit is null then
    return; -- unlimited
  end if;

  select count(*) into v_used from public.tenant_users where tenant_id = p_tenant_id and status = 'active';
  if v_used >= v_limit then
    raise exception 'your plan allows % active users', v_limit
      using errcode = 'MZ016', detail = json_build_object('metric', 'users', 'limit', v_limit)::text;
  end if;
end;
$$;

revoke all on function app_private.check_user_limit(uuid) from public;

-- ── list_members ───────────────────────────────────────────────────────────
-- [{ id, user_id, email, full_name, status, is_owner, all_branches, branch_ids,
--    roles: [{ id, key, name }], joined_at, last_sign_in_at, is_self }]
-- Owner first, then by name / email. Removed members only when asked.
create or replace function public.list_members(p_tenant_id uuid, p_include_removed boolean default false)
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
    select 1 from app_private.user_permission_keys(v_user, p_tenant_id) k where k = 'business_admin.user.view'
  ) then
    raise exception 'you cannot see the users of this business' using errcode = '42501';
  end if;

  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', tu.id,
      'user_id', tu.user_id,
      'email', u.email::text,
      'full_name', p.full_name,
      'status', tu.status,
      'is_owner', tu.is_owner,
      'all_branches', tu.all_branches,
      'branch_ids', coalesce((
        select jsonb_agg(tub.branch_id order by b.name)
        from public.tenant_user_branches tub
        join public.tenant_branches b on b.id = tub.branch_id
        where tub.tenant_user_id = tu.id), '[]'::jsonb),
      'roles', coalesce((
        select jsonb_agg(jsonb_build_object('id', r.id, 'key', r.key, 'name', r.name) order by r.name)
        from public.user_roles ur
        join public.roles r on r.id = ur.role_id
        where ur.tenant_user_id = tu.id), '[]'::jsonb),
      'joined_at', tu.joined_at,
      'last_sign_in_at', u.last_sign_in_at,
      'is_self', tu.user_id = v_user
    ) order by tu.is_owner desc, lower(coalesce(nullif(p.full_name, ''), u.email::text))), '[]'::jsonb)
    from public.tenant_users tu
    join auth.users u on u.id = tu.user_id
    left join public.profiles p on p.user_id = tu.user_id
    where tu.tenant_id = p_tenant_id
      and tu.status <> 'invited'
      and (p_include_removed or tu.status <> 'removed')
  );
end;
$$;

-- ── set_member_status ──────────────────────────────────────────────────────
-- 'suspended' deactivates an active member: they keep their roles and
-- branches but lose access at once. 'active' brings them back (plan limit).
create or replace function public.set_member_status(p_member_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.tenant_users%rowtype;
  v_after  public.tenant_users%rowtype;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if p_status is null or p_status not in ('active', 'suspended') then
    raise exception 'status must be active or suspended' using errcode = '22023';
  end if;

  -- Members of the tenant may know the member exists; others get "not found".
  select tu.* into v_before from public.tenant_users tu
  where tu.id = p_member_id
    and tu.tenant_id in (select app_private.current_user_tenant_ids())
  for update;
  if not found then
    raise exception 'member not found' using errcode = 'P0002';
  end if;

  perform app_private.require_branch_permission(v_before.tenant_id, 'business_admin.user.delete');
  perform app_private.require_active_tenant(v_before.tenant_id);

  if v_before.is_owner then
    raise exception 'the owner cannot be deactivated' using errcode = 'MZ015';
  end if;
  if v_before.user_id = v_user then
    raise exception 'you cannot deactivate yourself' using errcode = 'MZ015';
  end if;
  if v_before.status not in ('active', 'suspended') then
    raise exception 'this member is %', v_before.status using errcode = 'MZ015';
  end if;
  if v_before.status = p_status then
    return; -- nothing to do
  end if;
  if p_status = 'active' then
    perform app_private.check_user_limit(v_before.tenant_id);
  end if;

  update public.tenant_users
     set status = p_status, status_changed_at = now(), updated_by = v_user
   where id = p_member_id
  returning * into v_after;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user,
    case p_status when 'active' then 'member.reactivated' else 'member.suspended' end,
    'tenant_user', p_member_id::text,
    jsonb_build_object('before', jsonb_build_object('status', v_before.status),
                       'after', jsonb_build_object('status', v_after.status),
                       'user_id', v_before.user_id));
end;
$$;

revoke all on function public.list_members(uuid, boolean) from public, anon;
revoke all on function public.set_member_status(uuid, text) from public, anon;
grant execute on function public.list_members(uuid, boolean) to authenticated;
grant execute on function public.set_member_status(uuid, text) to authenticated;
