-- Phase 3 · Task 3.6: branch management (FR-BA-04) — create, edit, activate /
-- deactivate, choose the default branch.
--
-- Writes go through two functions instead of table grants, so the database
-- enforces what RLS alone cannot:
--   * branch scope "(B)" (§15 matrix): a branch manager edits only their own branches
--   * the plan's branch limit (hard limit on the `branches` metric, §8.B)
--   * one active default branch, and an audit row for every change
--
-- Permissions: create → business_admin.branch.create · edit fields →
-- branch.update (scoped members: assigned branches only) · is_active →
-- branch.delete · is_default → branch.update. Creating, (de)activating and
-- changing the default are business-wide: they need an all-branches membership.
--
-- Error codes (mapped in src/modules/tenants/services/branches.ts):
--   28000 not signed in · 42501 not allowed · P0002 branch not found
--   23505 code taken · 23514 / 23502 invalid value · 22023 unknown field
--   MZ005 business not active · MZ011 invalid request (e.g. unsetting the default)
--   MZ012 branch limit reached · MZ013 the default branch must stay active

-- ── Working hours (FR-BA-04) ───────────────────────────────────────────────
-- { "mon": [{ "open": "09:00", "close": "18:00" }], …, "sun": [] }; shape checked by the app.
alter table public.tenant_branches
  add column working_hours jsonb not null default '{}'::jsonb,
  add constraint tenant_branches_working_hours_object check (jsonb_typeof(working_hours) = 'object');

-- ── No direct writes: functions only ───────────────────────────────────────
drop policy tenant_branches_insert_permitted on public.tenant_branches;
drop policy tenant_branches_update_permitted on public.tenant_branches;
revoke insert, update on public.tenant_branches from authenticated;

-- ── Helpers ────────────────────────────────────────────────────────────────
-- Raises unless the caller holds p_permission in the tenant and may act on
-- p_branch_id (null = a business-wide action, which needs all branches).
create or replace function app_private.require_branch_permission(
  p_tenant_id uuid, p_permission text, p_branch_id uuid default null
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_member public.tenant_users%rowtype;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if not exists (
    select 1 from app_private.user_permission_keys(v_user, p_tenant_id) k where k = p_permission
  ) then
    raise exception 'you are not allowed to do this (%)', p_permission using errcode = '42501';
  end if;

  select * into v_member from public.tenant_users
  where tenant_id = p_tenant_id and user_id = v_user and status = 'active';
  if v_member.all_branches then
    return;
  end if;
  if p_branch_id is null or not exists (
    select 1 from public.tenant_user_branches
    where tenant_user_id = v_member.id and branch_id = p_branch_id
  ) then
    raise exception 'this needs access to all branches' using errcode = '42501';
  end if;
end;
$$;

revoke all on function app_private.require_branch_permission(uuid, text, uuid) from public;

-- Raises when another active branch would exceed the plan's hard limit.
-- Locks the tenant row so concurrent creates cannot both pass.
create or replace function app_private.check_branch_limit(p_tenant_id uuid)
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

  select min((te.limits -> 'branches' ->> 'hard')::bigint) into v_limit
  from public.tenant_entitlements te
  where te.tenant_id = p_tenant_id and te.limits -> 'branches' ->> 'hard' is not null;
  if v_limit is null then
    return; -- unlimited
  end if;

  select count(*) into v_used from public.tenant_branches where tenant_id = p_tenant_id and is_active;
  if v_used >= v_limit then
    raise exception 'your plan allows % active branches', v_limit
      using errcode = 'MZ012', detail = json_build_object('metric', 'branches', 'limit', v_limit)::text;
  end if;
end;
$$;

revoke all on function app_private.check_branch_limit(uuid) from public;

-- Rejects anything but an object whose keys are all in p_allowed.
create or replace function app_private.reject_unknown_keys(p_object jsonb, p_allowed text[])
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key text;
begin
  if jsonb_typeof(p_object) is distinct from 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  select k into v_key from jsonb_object_keys(p_object) k where k <> all (p_allowed) limit 1;
  if v_key is not null then
    raise exception 'unknown field: %', v_key using errcode = '22023';
  end if;
end;
$$;

revoke all on function app_private.reject_unknown_keys(jsonb, text[]) from public;

-- ── create_branch ──────────────────────────────────────────────────────────
-- p_branch: { name, code, address?, gstin?, state_code?, timezone?, phone?, email?, working_hours? }
create or replace function public.create_branch(p_tenant_id uuid, p_branch jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_branch public.tenant_branches%rowtype;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'business_admin.branch.create');
  if not exists (select 1 from public.tenants where id = p_tenant_id and status = 'active') then
    raise exception 'this business is not active' using errcode = 'MZ005';
  end if;
  perform app_private.reject_unknown_keys(p_branch, array[
    'name', 'code', 'address', 'gstin', 'state_code', 'timezone', 'phone', 'email', 'working_hours']);
  perform app_private.check_branch_limit(p_tenant_id);

  insert into public.tenant_branches (
    tenant_id, name, code, address, gstin, state_code, timezone, phone, email, working_hours,
    created_by, updated_by
  ) values (
    p_tenant_id,
    btrim(p_branch ->> 'name'),
    upper(btrim(p_branch ->> 'code')),
    coalesce(nullif(p_branch -> 'address', 'null'::jsonb), '{}'::jsonb),
    nullif(upper(btrim(p_branch ->> 'gstin')), ''),
    nullif(btrim(p_branch ->> 'state_code'), ''),
    nullif(btrim(p_branch ->> 'timezone'), ''),
    nullif(btrim(p_branch ->> 'phone'), ''),
    nullif(btrim(p_branch ->> 'email'), ''),
    coalesce(nullif(p_branch -> 'working_hours', 'null'::jsonb), '{}'::jsonb),
    v_user, v_user
  )
  returning * into v_branch;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'branch.created', 'branch',
    v_branch.id::text, jsonb_build_object('after', to_jsonb(v_branch)));
  return v_branch.id;
end;
$$;

-- ── update_branch ──────────────────────────────────────────────────────────
-- p_changes: any of the create fields, plus is_active (true/false) and
-- is_default (true only: make this the default branch). Absent keys are kept;
-- null clears an optional field. All in one transaction.
create or replace function public.update_branch(p_branch_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_before   public.tenant_branches%rowtype;
  v_after    public.tenant_branches%rowtype;
  v_activate boolean;
  v_fields   text[] := array[
    'name', 'code', 'address', 'gstin', 'state_code', 'timezone', 'phone', 'email', 'working_hours'];
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.reject_unknown_keys(p_changes, v_fields || array['is_active', 'is_default']);

  -- Members of the tenant may know the branch exists; others get "not found".
  select b.* into v_before from public.tenant_branches b
  where b.id = p_branch_id
    and b.tenant_id in (select app_private.current_user_tenant_ids())
  for update;
  if not found then
    raise exception 'branch not found' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.tenants where id = v_before.tenant_id and status = 'active') then
    raise exception 'this business is not active' using errcode = 'MZ005';
  end if;

  if exists (select 1 from jsonb_object_keys(p_changes) k where k = any (v_fields)) then
    perform app_private.require_branch_permission(
      v_before.tenant_id, 'business_admin.branch.update', p_branch_id);
  end if;
  if p_changes ? 'is_active' then
    perform app_private.require_branch_permission(v_before.tenant_id, 'business_admin.branch.delete');
    if jsonb_typeof(p_changes -> 'is_active') is distinct from 'boolean' then
      raise exception 'is_active must be true or false' using errcode = '22023';
    end if;
    v_activate := (p_changes ->> 'is_active')::boolean;
  end if;
  if p_changes ? 'is_default' then
    perform app_private.require_branch_permission(v_before.tenant_id, 'business_admin.branch.update');
    if p_changes -> 'is_default' is distinct from 'true'::jsonb then
      raise exception 'to change the default, make another branch the default' using errcode = 'MZ011';
    end if;
  end if;

  -- Activation and default rules.
  if v_activate is false and v_before.is_default then
    raise exception 'the default branch must stay active; make another branch the default first'
      using errcode = 'MZ013';
  end if;
  if p_changes ? 'is_default' and not coalesce(v_activate, v_before.is_active) then
    raise exception 'an inactive branch cannot be the default' using errcode = 'MZ013';
  end if;
  if v_activate and not v_before.is_active then
    perform app_private.check_branch_limit(v_before.tenant_id);
  end if;

  -- One default per tenant: clear the old one first (the unique index checks per row).
  if p_changes ? 'is_default' and not v_before.is_default then
    update public.tenant_branches set is_default = false, updated_by = v_user
    where tenant_id = v_before.tenant_id and is_default;
  end if;

  update public.tenant_branches b set
    name          = case when p_changes ? 'name' then btrim(p_changes ->> 'name') else b.name end,
    code          = case when p_changes ? 'code' then upper(btrim(p_changes ->> 'code')) else b.code end,
    address       = case when p_changes ? 'address'
                      then coalesce(nullif(p_changes -> 'address', 'null'::jsonb), '{}'::jsonb) else b.address end,
    gstin         = case when p_changes ? 'gstin' then nullif(upper(btrim(p_changes ->> 'gstin')), '') else b.gstin end,
    state_code    = case when p_changes ? 'state_code' then nullif(btrim(p_changes ->> 'state_code'), '') else b.state_code end,
    timezone      = case when p_changes ? 'timezone' then nullif(btrim(p_changes ->> 'timezone'), '') else b.timezone end,
    phone         = case when p_changes ? 'phone' then nullif(btrim(p_changes ->> 'phone'), '') else b.phone end,
    email         = case when p_changes ? 'email' then nullif(btrim(p_changes ->> 'email'), '') else b.email end,
    working_hours = case when p_changes ? 'working_hours'
                      then coalesce(nullif(p_changes -> 'working_hours', 'null'::jsonb), '{}'::jsonb) else b.working_hours end,
    is_active     = coalesce(v_activate, b.is_active),
    is_default    = b.is_default or p_changes ? 'is_default',
    updated_by    = v_user
  where b.id = p_branch_id
  returning * into v_after;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user,
    case
      when v_after.is_active and not v_before.is_active then 'branch.activated'
      when v_before.is_active and not v_after.is_active then 'branch.deactivated'
      when v_after.is_default and not v_before.is_default then 'branch.made_default'
      else 'branch.updated'
    end,
    'branch', p_branch_id::text,
    jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
end;
$$;

revoke all on function public.create_branch(uuid, jsonb) from public, anon;
revoke all on function public.update_branch(uuid, jsonb) from public, anon;
grant execute on function public.create_branch(uuid, jsonb) to authenticated;
grant execute on function public.update_branch(uuid, jsonb) to authenticated;
