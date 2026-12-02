-- Phase 6 · Task 6.2: staff profiles and their branches (FR-CORE-02, §24.4, D6).
--
-- A staff profile is the working / bookable person (a stylist, a doctor). It
-- may link to a login (tenant_users), but not every staff member logs in.
-- Schedules, breaks, leave and the services a person performs come with
-- appointments (Phase 7).
--
-- Who sees whom (§15.2):
--   core.staff.view scope 'all'  every staff profile of the business
--   core.staff.view scope 'own'  only the profile linked to their own login
-- Who changes whom: members with all branches change anyone; a member with
-- some branches only changes staff whose branches (before and after) are all
-- inside their own. Deactivating / reactivating needs core.staff.delete.
-- Staff leave by being deactivated, never deleted: past appointments and
-- invoices keep pointing at them.

-- ── public.staff ───────────────────────────────────────────────────────────
create table public.staff (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id) on delete restrict,
  -- Optional login of the same person in this business.
  tenant_user_id uuid,
  display_name   text not null,
  phone_e164     text,
  email          extensions.citext,
  designation    text,
  -- Calendar colour (#rrggbb).
  colour         text,
  -- Shown for online booking and in the booking pickers.
  is_bookable    boolean not null default true,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid references auth.users (id) on delete set null,
  updated_by     uuid references auth.users (id) on delete set null,

  constraint staff_tenant_id_id_key unique (tenant_id, id),
  constraint staff_tenant_user_fkey foreign key (tenant_id, tenant_user_id)
    references public.tenant_users (tenant_id, id) on delete restrict,
  constraint staff_display_name_length check (char_length(btrim(display_name)) between 1 and 100),
  constraint staff_phone_format check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  constraint staff_email_format check (
    email is null or (char_length(email::text) <= 254 and email::text ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
  ),
  constraint staff_designation_length check (designation is null or char_length(designation) <= 60),
  constraint staff_colour_format check (colour is null or colour ~ '^#[0-9a-f]{6}$')
);

comment on table public.staff is
  'Working / bookable people of a business (FR-CORE-02). Optional link to a login. Deactivated, never deleted.';

-- One profile per login.
create unique index staff_tenant_user_key on public.staff (tenant_id, tenant_user_id)
  where tenant_user_id is not null;
create index staff_tenant_name_idx on public.staff (tenant_id, display_name);

create trigger set_updated_at before update on public.staff
  for each row execute function app_private.set_updated_at();

-- ── public.staff_branches ──────────────────────────────────────────────────
create table public.staff_branches (
  tenant_id  uuid not null,
  staff_id   uuid not null,
  branch_id  uuid not null,
  created_at timestamptz not null default now(),

  primary key (staff_id, branch_id),
  constraint staff_branches_staff_fkey foreign key (tenant_id, staff_id)
    references public.staff (tenant_id, id) on delete cascade,
  constraint staff_branches_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete restrict
);

create index staff_branches_branch_idx on public.staff_branches (tenant_id, branch_id);

comment on table public.staff_branches is 'Branches a staff member works at (FR-BA-05).';

-- ── Access ─────────────────────────────────────────────────────────────────
alter table public.staff enable row level security;
alter table public.staff_branches enable row level security;

revoke all on public.staff, public.staff_branches from authenticated;
grant select on public.staff, public.staff_branches to authenticated;
grant select, insert, update, delete on public.staff, public.staff_branches to service_role;

-- Tenants where the caller holds the permission with scope 'all' in some role.
create or replace function app_private.tenant_ids_with_permission_all(p_permission text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct tu.tenant_id
  from public.tenant_users tu
  join public.user_roles ur on ur.tenant_id = tu.tenant_id and ur.tenant_user_id = tu.id
  join public.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
  where tu.user_id = (select auth.uid()) and tu.status = 'active'
    and rp.permission_key = p_permission and rp.scope = 'all'
$$;

revoke all on function app_private.tenant_ids_with_permission_all(text) from public;
grant execute on function app_private.tenant_ids_with_permission_all(text) to authenticated;

-- Staff ids the caller may see (RLS helper): everyone with view scope 'all',
-- otherwise their own linked profile.
create or replace function app_private.visible_staff_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.id from public.staff s
  where s.tenant_id in (select app_private.tenant_ids_with_permission_all('core.staff.view'))
  union
  select s.id from public.staff s
  where s.tenant_user_id in (select app_private.current_user_membership_ids())
    and s.tenant_id in (select app_private.tenant_ids_with_permission('core.staff.view'))
$$;

revoke all on function app_private.visible_staff_ids() from public;
grant execute on function app_private.visible_staff_ids() to authenticated;

create policy staff_select_visible on public.staff
  for select to authenticated
  using (id in (select app_private.visible_staff_ids()));
create policy staff_branches_select_visible on public.staff_branches
  for select to authenticated
  using (staff_id in (select app_private.visible_staff_ids()));

-- ── Helpers ────────────────────────────────────────────────────────────────
-- Raises 42501 unless the caller may manage staff working at every one of
-- p_branch_ids (all-branches members always may).
create or replace function app_private.require_branch_scope(p_tenant_id uuid, p_branch_ids uuid[])
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member public.tenant_users%rowtype;
begin
  select * into v_member from public.tenant_users
  where tenant_id = p_tenant_id and user_id = (select auth.uid()) and status = 'active';
  if not found then
    raise exception 'you are not a member of this business' using errcode = '42501';
  end if;
  if v_member.all_branches then
    return;
  end if;
  if exists (
    select 1 from unnest(coalesce(p_branch_ids, '{}')) b(id)
    where not exists (select 1 from public.tenant_user_branches tub
                      where tub.tenant_user_id = v_member.id and tub.branch_id = b.id)
  ) then
    raise exception 'you can only manage staff of your own branches' using errcode = '42501';
  end if;
end;
$$;

revoke all on function app_private.require_branch_scope(uuid, uuid[]) from public;

-- Validates and stores a staff member's branches (replaces the set).
create or replace function app_private.set_staff_branches(p_tenant_id uuid, p_staff_id uuid, p_branch_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(cardinality(p_branch_ids), 0) = 0 then
    raise exception 'choose at least one branch' using errcode = '22023';
  end if;
  if exists (
    select 1 from unnest(p_branch_ids) b(id)
    where not exists (select 1 from public.tenant_branches tb
                      where tb.tenant_id = p_tenant_id and tb.id = b.id and tb.is_active)
  ) then
    raise exception 'choose active branches of this business' using errcode = '22023';
  end if;

  delete from public.staff_branches
  where staff_id = p_staff_id and branch_id <> all (p_branch_ids);
  insert into public.staff_branches (tenant_id, staff_id, branch_id)
  select p_tenant_id, p_staff_id, b.id from (select distinct unnest(p_branch_ids) as id) b
  on conflict do nothing;
end;
$$;

revoke all on function app_private.set_staff_branches(uuid, uuid, uuid[]) from public;

-- The login a profile may link to: an active (or invited) member of the business.
create or replace function app_private.check_staff_login(p_tenant_id uuid, p_tenant_user_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_tenant_user_id is not null and not exists (
    select 1 from public.tenant_users
    where tenant_id = p_tenant_id and id = p_tenant_user_id and status in ('active', 'invited')
  ) then
    raise exception 'link a current member of this business' using errcode = '22023';
  end if;
end;
$$;

revoke all on function app_private.check_staff_login(uuid, uuid) from public;

-- '["a", "b"]' → uuid[] (22P02 for a bad id, 22023 for a non-list); null
-- when the key is absent.
create or replace function app_private.json_uuid_array(p_value jsonb)
returns uuid[]
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p_value) <> 'array' then
    raise exception 'expected a list of ids' using errcode = '22023';
  end if;
  return (select coalesce(array_agg(e::uuid), '{}') from jsonb_array_elements_text(p_value) e);
end;
$$;

revoke all on function app_private.json_uuid_array(jsonb) from public;

-- ── create_staff ───────────────────────────────────────────────────────────
-- p_data: display_name (required), branch_ids (required, 1+), phone_e164,
-- email, designation, colour, is_bookable, tenant_user_id. Returns the id.
create or replace function public.create_staff(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_branches uuid[] := app_private.json_uuid_array(p_data -> 'branch_ids');
  v_row      public.staff%rowtype;
begin
  perform app_private.require_permission(p_tenant_id, 'core.staff.create');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.reject_unknown_keys(p_data, array[
    'display_name', 'branch_ids', 'phone_e164', 'email', 'designation', 'colour', 'is_bookable',
    'tenant_user_id']);
  perform app_private.require_branch_scope(p_tenant_id, v_branches);
  perform app_private.check_staff_login(p_tenant_id, nullif(p_data ->> 'tenant_user_id', '')::uuid);

  insert into public.staff (
    tenant_id, tenant_user_id, display_name, phone_e164, email, designation, colour, is_bookable,
    created_by, updated_by
  ) values (
    p_tenant_id,
    nullif(p_data ->> 'tenant_user_id', '')::uuid,
    btrim(coalesce(p_data ->> 'display_name', '')),
    nullif(btrim(p_data ->> 'phone_e164'), ''),
    nullif(lower(btrim(p_data ->> 'email')), ''),
    nullif(btrim(p_data ->> 'designation'), ''),
    nullif(lower(btrim(p_data ->> 'colour')), ''),
    coalesce((p_data ->> 'is_bookable')::boolean, true),
    v_user,
    v_user
  )
  returning * into v_row;

  perform app_private.set_staff_branches(p_tenant_id, v_row.id, v_branches);

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'staff.created', 'staff', v_row.id::text,
    jsonb_build_object('after', to_jsonb(v_row) || jsonb_build_object('branch_ids', to_jsonb(v_branches))));
  return v_row.id;
end;
$$;

-- ── update_staff ───────────────────────────────────────────────────────────
-- p_changes: any create field, plus is_active (core.staff.delete). Absent keys
-- are kept; null or blank clears an optional field.
create or replace function public.update_staff(p_staff_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_before   public.staff%rowtype;
  v_after    public.staff%rowtype;
  v_old_ids  uuid[];
  v_new_ids  uuid[] := app_private.json_uuid_array(p_changes -> 'branch_ids');
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.staff where id = p_staff_id for update;
  if not found then
    raise exception 'staff member not found' using errcode = 'P0002';
  end if;
  perform app_private.reject_unknown_keys(p_changes, array[
    'display_name', 'branch_ids', 'phone_e164', 'email', 'designation', 'colour', 'is_bookable',
    'tenant_user_id', 'is_active']);
  if p_changes ? 'is_active' then
    perform app_private.require_permission(v_before.tenant_id, 'core.staff.delete');
  end if;
  if exists (select 1 from jsonb_object_keys(p_changes) k where k <> 'is_active') then
    perform app_private.require_permission(v_before.tenant_id, 'core.staff.update');
  end if;
  perform app_private.require_active_tenant(v_before.tenant_id);

  select coalesce(array_agg(branch_id), '{}') into v_old_ids
  from public.staff_branches where staff_id = p_staff_id;
  perform app_private.require_branch_scope(v_before.tenant_id, v_old_ids || coalesce(v_new_ids, '{}'));
  if p_changes ? 'tenant_user_id' then
    perform app_private.check_staff_login(v_before.tenant_id, nullif(p_changes ->> 'tenant_user_id', '')::uuid);
  end if;

  update public.staff s set
    display_name   = case when p_changes ? 'display_name'
                       then btrim(coalesce(p_changes ->> 'display_name', '')) else s.display_name end,
    phone_e164     = case when p_changes ? 'phone_e164'
                       then nullif(btrim(p_changes ->> 'phone_e164'), '') else s.phone_e164 end,
    email          = case when p_changes ? 'email'
                       then nullif(lower(btrim(p_changes ->> 'email')), '') else s.email end,
    designation    = case when p_changes ? 'designation'
                       then nullif(btrim(p_changes ->> 'designation'), '') else s.designation end,
    colour         = case when p_changes ? 'colour'
                       then nullif(lower(btrim(p_changes ->> 'colour')), '') else s.colour end,
    is_bookable    = case when p_changes ? 'is_bookable'
                       then coalesce((p_changes ->> 'is_bookable')::boolean, true) else s.is_bookable end,
    tenant_user_id = case when p_changes ? 'tenant_user_id'
                       then nullif(p_changes ->> 'tenant_user_id', '')::uuid else s.tenant_user_id end,
    is_active      = case when p_changes ? 'is_active'
                       then coalesce((p_changes ->> 'is_active')::boolean, true) else s.is_active end,
    updated_by     = v_user
  where s.id = p_staff_id
  returning * into v_after;

  if v_new_ids is not null then
    perform app_private.set_staff_branches(v_before.tenant_id, p_staff_id, v_new_ids);
  end if;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user,
    case when p_changes ? 'is_active' and v_after.is_active is distinct from v_before.is_active
      then case when v_after.is_active then 'staff.reactivated' else 'staff.deactivated' end
      else 'staff.updated' end,
    'staff', p_staff_id::text,
    jsonb_build_object(
      'before', to_jsonb(v_before) || jsonb_build_object('branch_ids', to_jsonb(v_old_ids)),
      'after', to_jsonb(v_after) || jsonb_build_object('branch_ids', to_jsonb(coalesce(v_new_ids, v_old_ids)))));
end;
$$;

revoke all on function public.create_staff(uuid, jsonb) from public, anon;
revoke all on function public.update_staff(uuid, jsonb) from public, anon;
grant execute on function public.create_staff(uuid, jsonb) to authenticated;
grant execute on function public.update_staff(uuid, jsonb) to authenticated;
