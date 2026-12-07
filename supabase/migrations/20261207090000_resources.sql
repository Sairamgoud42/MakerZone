-- Task 7.3: resources a booking can need: rooms, chairs, machines (§24.4 `resources`).
--
--   resources          one room / chair / machine at one branch; soft delete
--                      (appointments will keep pointing at it)
--   service_resources  at a branch, a booking for the service takes one of its
--                      linked resources there. With none linked at a branch, the
--                      service needs none there.
--
-- Every member reads both (the calendar and the slot engine need them). Written
-- only by create_resource / update_resource / delete_resource, which need
-- appointments.booking_policy.manage in the resource's branch (booking setup,
-- like holidays), and audit.

-- ── public.resources ───────────────────────────────────────────────────────
create table public.resources (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id) on delete restrict,
  branch_id      uuid not null,
  name           text not null,
  resource_type  text not null,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  created_by     uuid references auth.users (id) on delete set null,
  updated_at     timestamptz not null default now(),
  updated_by     uuid references auth.users (id) on delete set null,
  deleted_at     timestamptz,

  constraint resources_tenant_id_key unique (tenant_id, id),
  constraint resources_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete restrict,
  constraint resources_name_length check (char_length(name) between 1 and 100),
  constraint resources_type check (resource_type in ('room', 'chair', 'machine', 'other'))
);

-- One name per branch among the resources in use.
create unique index resources_name_key on public.resources (tenant_id, branch_id, lower(name))
  where deleted_at is null;

create trigger set_updated_at before update on public.resources
  for each row execute function app_private.set_updated_at();

comment on table public.resources is
  'Rooms, chairs and machines at a branch that a booking can need (FR-APT-09). Soft delete.';

-- ── public.service_resources ───────────────────────────────────────────────
create table public.service_resources (
  tenant_id    uuid not null references public.tenants (id) on delete restrict,
  service_id   uuid not null,
  resource_id  uuid not null,
  created_at   timestamptz not null default now(),
  created_by   uuid references auth.users (id) on delete set null,

  constraint service_resources_pkey primary key (tenant_id, service_id, resource_id),
  constraint service_resources_service_fkey foreign key (tenant_id, service_id)
    references public.services (tenant_id, id) on delete cascade,
  constraint service_resources_resource_fkey foreign key (tenant_id, resource_id)
    references public.resources (tenant_id, id) on delete cascade
);

-- "Which services use this room?"
create index service_resources_resource_idx on public.service_resources (tenant_id, resource_id);

comment on table public.service_resources is
  'At a branch, a booking for the service takes one of its resources there (none linked: none needed).';

-- ── RLS ────────────────────────────────────────────────────────────────────
alter table public.resources enable row level security;
alter table public.service_resources enable row level security;

revoke all on public.resources, public.service_resources from authenticated, anon;
grant select on public.resources, public.service_resources to authenticated;
grant select, insert, update, delete on public.resources, public.service_resources to service_role;

create policy resources_select_member on public.resources
  for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));
create policy service_resources_select_member on public.service_resources
  for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));

-- ── Helpers ────────────────────────────────────────────────────────────────
-- Checks a resource's fields (as stored) and raises 22023 with a readable message.
create or replace function app_private.check_resource(p_resource public.resources)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_resource.name is null or p_resource.name = '' then
    raise exception 'give it a name' using errcode = '22023';
  end if;
  if char_length(p_resource.name) > 100 then
    raise exception 'keep the name under 100 characters' using errcode = '22023';
  end if;
  if p_resource.resource_type is null
     or p_resource.resource_type not in ('room', 'chair', 'machine', 'other') then
    raise exception 'choose room, chair, machine or other' using errcode = '22023';
  end if;
end;
$$;

revoke all on function app_private.check_resource(public.resources) from public;

-- Applies resource fields from json onto a row (keys present only). The branch
-- is set once, at creation.
create or replace function app_private.apply_resource_fields(p_row public.resources, p_fields jsonb)
returns public.resources
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_row public.resources := p_row;
begin
  if p_fields ? 'name' then
    if jsonb_typeof(p_fields -> 'name') not in ('string', 'null') then
      raise exception 'name must be text' using errcode = '22023';
    end if;
    v_row.name := btrim(p_fields ->> 'name');
  end if;
  if p_fields ? 'resource_type' then
    if jsonb_typeof(p_fields -> 'resource_type') not in ('string', 'null') then
      raise exception 'choose room, chair, machine or other' using errcode = '22023';
    end if;
    v_row.resource_type := p_fields ->> 'resource_type';
  end if;
  if p_fields ? 'is_active' then
    if jsonb_typeof(p_fields -> 'is_active') <> 'boolean' then
      raise exception 'is_active must be true or false' using errcode = '22023';
    end if;
    v_row.is_active := (p_fields ->> 'is_active')::boolean;
  end if;
  return v_row;
end;
$$;

revoke all on function app_private.apply_resource_fields(public.resources, jsonb) from public;

-- Makes p_services (a list of service ids; null = none) the resource's services
-- and returns them sorted. Each must be a live service of the business; it is
-- locked (share) until commit so it can't be removed while being linked.
create or replace function app_private.set_resource_services(p_resource public.resources, p_services jsonb,
                                                             p_user uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_list  jsonb := coalesce(nullif(p_services, 'null'::jsonb), '[]'::jsonb);
  v_item  jsonb;
  v_ord   bigint;
  v_after jsonb;
begin
  if jsonb_typeof(v_list) <> 'array' then
    raise exception 'services must be a list' using errcode = '22023';
  end if;
  if jsonb_array_length(v_list) > 1000 then
    raise exception 'at most 1000 services' using errcode = '22023';
  end if;
  for v_item, v_ord in select t.e, t.o from jsonb_array_elements(v_list) with ordinality as t (e, o) loop
    perform 1 from public.services
    where tenant_id = p_resource.tenant_id and id = app_private.json_uuid(v_item) and deleted_at is null
    for share;
    if not found then
      raise exception 'service %: choose a service of this business', v_ord using errcode = '22023';
    end if;
  end loop;
  if (select count(distinct app_private.json_uuid(e)) from jsonb_array_elements(v_list) e)
     <> jsonb_array_length(v_list) then
    raise exception 'list each service once' using errcode = '22023';
  end if;

  delete from public.service_resources sr
  where sr.tenant_id = p_resource.tenant_id and sr.resource_id = p_resource.id
    and not exists (select 1 from jsonb_array_elements(v_list) e where app_private.json_uuid(e) = sr.service_id);
  insert into public.service_resources (tenant_id, service_id, resource_id, created_by)
  select p_resource.tenant_id, app_private.json_uuid(e), p_resource.id, p_user
  from jsonb_array_elements(v_list) e
  on conflict do nothing;

  select coalesce(jsonb_agg(service_id order by service_id), '[]') into v_after
  from public.service_resources where tenant_id = p_resource.tenant_id and resource_id = p_resource.id;
  return v_after;
end;
$$;

revoke all on function app_private.set_resource_services(public.resources, jsonb, uuid) from public;

-- ── create_resource ────────────────────────────────────────────────────────
-- p_resource: { branch_id, name, resource_type, is_active?, service_ids? }
create or replace function public.create_resource(p_tenant_id uuid, p_resource jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_row      public.resources;
  v_services jsonb;
begin
  if p_resource is null or jsonb_typeof(p_resource) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_resource,
    array['branch_id', 'name', 'resource_type', 'is_active', 'service_ids']);
  v_row.tenant_id := p_tenant_id;
  v_row.is_active := true;
  v_row.branch_id := app_private.json_uuid(p_resource -> 'branch_id');
  v_row := app_private.apply_resource_fields(v_row, p_resource);
  perform app_private.require_branch_permission(p_tenant_id, 'appointments.booking_policy.manage', v_row.branch_id);
  perform app_private.require_active_tenant(p_tenant_id);
  if v_row.branch_id is null or not exists (
    select 1 from public.tenant_branches where tenant_id = p_tenant_id and id = v_row.branch_id and is_active
  ) then
    raise exception 'choose an active branch of this business' using errcode = '22023';
  end if;
  perform app_private.check_resource(v_row);
  if (select count(*) from public.resources
      where tenant_id = p_tenant_id and branch_id = v_row.branch_id and deleted_at is null) >= 200 then
    raise exception 'at most 200 rooms and equipment per branch' using errcode = '22023';
  end if;

  v_row.id := gen_random_uuid();
  insert into public.resources (id, tenant_id, branch_id, name, resource_type, is_active, created_by, updated_by)
  values (v_row.id, p_tenant_id, v_row.branch_id, v_row.name, v_row.resource_type, v_row.is_active, v_user, v_user);
  v_services := app_private.set_resource_services(v_row, p_resource -> 'service_ids', v_user);

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'resource.created', 'resource', v_row.id::text,
    jsonb_build_object('branch_id', v_row.branch_id, 'name', v_row.name, 'resource_type', v_row.resource_type,
      'is_active', v_row.is_active, 'service_ids', v_services));
  return v_row.id;
end;
$$;

-- ── update_resource ────────────────────────────────────────────────────────
-- p_changes: { name?, resource_type?, is_active?, service_ids? }; absent keys
-- are kept. service_ids replaces the whole list.
create or replace function public.update_resource(p_resource_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user            uuid := (select auth.uid());
  v_before          public.resources;
  v_after           public.resources;
  v_services_before jsonb;
  v_services_after  jsonb;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.resources
  where id = p_resource_id and deleted_at is null
    and tenant_id in (select app_private.current_user_tenant_ids())
  for update;
  if not found then
    raise exception 'resource not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'appointments.booking_policy.manage',
    v_before.branch_id);
  perform app_private.require_active_tenant(v_before.tenant_id);
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_changes, array['name', 'resource_type', 'is_active', 'service_ids']);
  v_after := app_private.apply_resource_fields(v_before, p_changes);
  perform app_private.check_resource(v_after);

  select coalesce(jsonb_agg(service_id order by service_id), '[]') into v_services_before
  from public.service_resources where tenant_id = v_before.tenant_id and resource_id = p_resource_id;
  v_services_after := case when p_changes ? 'service_ids'
                           then app_private.set_resource_services(v_after, p_changes -> 'service_ids', v_user)
                           else v_services_before end;

  if row(v_before.name, v_before.resource_type, v_before.is_active)
       is not distinct from row(v_after.name, v_after.resource_type, v_after.is_active)
     and v_services_before = v_services_after then
    return;
  end if;

  update public.resources
  set name = v_after.name, resource_type = v_after.resource_type, is_active = v_after.is_active,
      updated_by = v_user
  where id = p_resource_id;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'resource.updated', 'resource',
    p_resource_id::text, jsonb_build_object(
      'before', jsonb_build_object('name', v_before.name, 'resource_type', v_before.resource_type,
        'is_active', v_before.is_active, 'service_ids', v_services_before),
      'after', jsonb_build_object('name', v_after.name, 'resource_type', v_after.resource_type,
        'is_active', v_after.is_active, 'service_ids', v_services_after)));
end;
$$;

-- ── delete_resource ────────────────────────────────────────────────────────
-- Soft: the row stays for the appointments that used it; its services let go.
create or replace function public.delete_resource(p_resource_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_resource public.resources;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_resource from public.resources
  where id = p_resource_id and deleted_at is null
    and tenant_id in (select app_private.current_user_tenant_ids())
  for update;
  if not found then
    raise exception 'resource not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_resource.tenant_id, 'appointments.booking_policy.manage',
    v_resource.branch_id);
  perform app_private.require_active_tenant(v_resource.tenant_id);

  delete from public.service_resources where tenant_id = v_resource.tenant_id and resource_id = p_resource_id;
  update public.resources set deleted_at = now(), updated_by = v_user where id = p_resource_id;

  perform app_private.record_audit(v_resource.tenant_id, 'user', v_user, 'resource.deleted', 'resource',
    p_resource_id::text, jsonb_build_object('branch_id', v_resource.branch_id, 'name', v_resource.name));
end;
$$;

-- A removed service (soft delete) needs no resources any more.
create or replace function app_private.drop_removed_service_resources()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.service_resources where tenant_id = new.tenant_id and service_id = new.id;
  return null;
end;
$$;

revoke all on function app_private.drop_removed_service_resources() from public;

create trigger service_resources_drop_removed
  after update of deleted_at on public.services
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function app_private.drop_removed_service_resources();

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.create_resource(uuid, jsonb) from public, anon;
revoke all on function public.update_resource(uuid, jsonb) from public, anon;
revoke all on function public.delete_resource(uuid) from public, anon;
grant execute on function public.create_resource(uuid, jsonb) to authenticated;
grant execute on function public.update_resource(uuid, jsonb) to authenticated;
grant execute on function public.delete_resource(uuid) to authenticated;
