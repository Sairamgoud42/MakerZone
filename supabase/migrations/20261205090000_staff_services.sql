-- Task 7.1: staff ↔ services (FR-APT-01, FR-APT-02).
--
-- Which staff perform which services, each optionally with their own
-- duration and price (a senior stylist takes longer or charges more). The
-- slot engine and booking (7.5, 7.6) offer a service only with staff who
-- perform it, for that staff member's duration and price.
--
-- Two ways to edit the same rows:
--   set_staff_services(staff, [...])  a staff member's services (staff page)
--   set_service_staff(service, [...]) a service's staff (service page)
-- Both need core.staff.update, and the caller's branches must cover every
-- staff member they change (as update_staff): a branch manager changes their
-- own branch's staff only. Members of the business may read the mapping
-- (booking needs it).

create table public.staff_services (
  tenant_id         uuid not null references public.tenants (id) on delete restrict,
  staff_id          uuid not null,
  service_id        uuid not null,
  -- null: the service's own duration / branch price.
  duration_override integer,
  price_override    numeric(12, 2),
  created_at        timestamptz not null default now(),
  created_by        uuid references auth.users (id) on delete set null,
  updated_at        timestamptz not null default now(),
  updated_by        uuid references auth.users (id) on delete set null,

  constraint staff_services_pkey primary key (tenant_id, staff_id, service_id),
  constraint staff_services_staff_fkey foreign key (tenant_id, staff_id)
    references public.staff (tenant_id, id) on delete cascade,
  constraint staff_services_service_fkey foreign key (tenant_id, service_id)
    references public.services (tenant_id, id) on delete cascade,
  constraint staff_services_duration_range check (duration_override is null or duration_override between 1 and 1440),
  constraint staff_services_price_range check (price_override is null or price_override between 0 and 10000000)
);

-- "Who performs this service?"
create index staff_services_service_idx on public.staff_services (tenant_id, service_id);

comment on table public.staff_services is
  'Which staff perform which services, with optional duration / price overrides (FR-APT-02).';

alter table public.staff_services enable row level security;
revoke all on public.staff_services from authenticated, anon;
grant select on public.staff_services to authenticated;
grant select, insert, update, delete on public.staff_services to service_role;
create policy staff_services_select_member on public.staff_services
  for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));

-- A whole number of minutes from 1 to 1440, or null; 22023 otherwise.
create or replace function app_private.json_minutes(p_value jsonb, p_label text)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_value numeric;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return null;
  end if;
  begin
    v_value := (p_value #>> '{}')::numeric;
  exception when others then
    v_value := null;
  end;
  if v_value is null or v_value <> trunc(v_value) or v_value < 1 or v_value > 1440 then
    raise exception '%: use whole minutes from 1 to 1440', p_label using errcode = '22023';
  end if;
  return v_value::integer;
end;
$$;

revoke all on function app_private.json_minutes(jsonb, text) from public;

-- A price override: an amount from 0 to 1 crore, or null; 22023 otherwise.
create or replace function app_private.json_price_override(p_value jsonb, p_label text)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_value numeric;
begin
  begin
    v_value := app_private.json_money(p_value);
  exception when others then
    raise exception '%: enter an amount', p_label using errcode = '22023';
  end;
  if v_value is not null and (v_value < 0 or v_value > 10000000) then
    raise exception '%: enter an amount from 0 to 1,00,00,000', p_label using errcode = '22023';
  end if;
  return v_value;
end;
$$;

revoke all on function app_private.json_price_override(jsonb, text) from public;

-- ── set_staff_services ─────────────────────────────────────────────────────
-- p_services: [{ service_id, duration_override?, price_override? }]: the staff
-- member's whole list (absent services are removed).
create or replace function public.set_staff_services(p_staff_id uuid, p_services jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_staff    public.staff%rowtype;
  v_branches uuid[];
  v_item     jsonb;
  v_ord      bigint;
  v_service  uuid;
  v_before   jsonb;
  v_after    jsonb;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  -- The staff row is the lock both functions take before changing its rows.
  select * into v_staff from public.staff
  where id = p_staff_id and tenant_id in (select app_private.current_user_tenant_ids())
  for no key update;
  if not found then
    raise exception 'staff member not found' using errcode = 'P0002';
  end if;
  perform app_private.require_permission(v_staff.tenant_id, 'core.staff.update');
  perform app_private.require_active_tenant(v_staff.tenant_id);
  select coalesce(array_agg(branch_id), '{}') into v_branches
  from public.staff_branches where staff_id = p_staff_id;
  perform app_private.require_branch_scope(v_staff.tenant_id, v_branches);

  if p_services is null or jsonb_typeof(p_services) <> 'array' then
    raise exception 'services must be a list' using errcode = '22023';
  end if;
  if jsonb_array_length(p_services) > 1000 then
    raise exception 'at most 1000 services' using errcode = '22023';
  end if;
  -- Former staff: their list can only be cleared.
  if not v_staff.is_active and jsonb_array_length(p_services) > 0 then
    raise exception 'former staff can''t be given services' using errcode = '22023';
  end if;
  for v_item, v_ord in select t.e, t.o from jsonb_array_elements(p_services) with ordinality as t (e, o) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'item %: expected an object', v_ord using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_item, array['service_id', 'duration_override', 'price_override']);
    v_service := app_private.json_uuid(v_item -> 'service_id');
    if v_service is null or not exists (
      select 1 from public.services
      where tenant_id = v_staff.tenant_id and id = v_service and deleted_at is null
    ) then
      raise exception 'item %: choose a service of this business', v_ord using errcode = '22023';
    end if;
    perform app_private.json_minutes(v_item -> 'duration_override', 'item ' || v_ord || ' duration');
    perform app_private.json_price_override(v_item -> 'price_override', 'item ' || v_ord || ' price');
  end loop;
  if (select count(distinct app_private.json_uuid(e -> 'service_id')) from jsonb_array_elements(p_services) e)
     <> jsonb_array_length(p_services) then
    raise exception 'list each service once' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('service_id', service_id, 'duration_override', duration_override,
           'price_override', price_override) order by service_id), '[]')
    into v_before
  from public.staff_services where tenant_id = v_staff.tenant_id and staff_id = p_staff_id;

  delete from public.staff_services where tenant_id = v_staff.tenant_id and staff_id = p_staff_id;
  insert into public.staff_services
    (tenant_id, staff_id, service_id, duration_override, price_override, created_by, updated_by)
  select v_staff.tenant_id, p_staff_id, (e ->> 'service_id')::uuid,
         app_private.json_minutes(e -> 'duration_override', 'duration'),
         app_private.json_price_override(e -> 'price_override', 'price'), v_user, v_user
  from jsonb_array_elements(p_services) e;

  select coalesce(jsonb_agg(jsonb_build_object('service_id', service_id, 'duration_override', duration_override,
           'price_override', price_override) order by service_id), '[]')
    into v_after
  from public.staff_services where tenant_id = v_staff.tenant_id and staff_id = p_staff_id;

  if v_before is distinct from v_after then
    perform app_private.record_audit(v_staff.tenant_id, 'user', v_user, 'staff.services_changed', 'staff',
      p_staff_id::text, jsonb_build_object('before', v_before, 'after', v_after));
  end if;
end;
$$;

-- ── set_service_staff ──────────────────────────────────────────────────────
-- p_staff: [{ staff_id, duration_override?, price_override? }]: the service's
-- whole list. Only rows that change need the caller's branch scope, so a
-- branch manager's save leaves other branches' staff as they are.
create or replace function public.set_service_staff(p_service_id uuid, p_staff jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_service  public.services%rowtype;
  v_item     jsonb;
  v_ord      bigint;
  v_staff    uuid;
  v_changed  uuid[];
  v_branches uuid[];
  v_before   jsonb;
  v_after    jsonb;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_service from public.services
  where id = p_service_id and deleted_at is null
    and tenant_id in (select app_private.current_user_tenant_ids())
  for no key update;
  if not found then
    raise exception 'service not found' using errcode = 'P0002';
  end if;
  perform app_private.require_permission(v_service.tenant_id, 'core.staff.update');
  perform app_private.require_active_tenant(v_service.tenant_id);

  if p_staff is null or jsonb_typeof(p_staff) <> 'array' then
    raise exception 'staff must be a list' using errcode = '22023';
  end if;
  if jsonb_array_length(p_staff) > 1000 then
    raise exception 'at most 1000 staff' using errcode = '22023';
  end if;
  for v_item, v_ord in select t.e, t.o from jsonb_array_elements(p_staff) with ordinality as t (e, o) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'item %: expected an object', v_ord using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_item, array['staff_id', 'duration_override', 'price_override']);
    v_staff := app_private.json_uuid(v_item -> 'staff_id');
    if v_staff is null or not exists (
      select 1 from public.staff where tenant_id = v_service.tenant_id and id = v_staff
    ) then
      raise exception 'item %: choose a staff member of this business', v_ord using errcode = '22023';
    end if;
    perform app_private.json_minutes(v_item -> 'duration_override', 'item ' || v_ord || ' duration');
    perform app_private.json_price_override(v_item -> 'price_override', 'item ' || v_ord || ' price');
  end loop;
  if (select count(distinct app_private.json_uuid(e -> 'staff_id')) from jsonb_array_elements(p_staff) e)
     <> jsonb_array_length(p_staff) then
    raise exception 'list each staff member once' using errcode = '22023';
  end if;

  -- Lock every staff member listed or linked (in id order), as
  -- set_staff_services does, so the two can't interleave on the same rows.
  perform 1 from public.staff
  where tenant_id = v_service.tenant_id
    and (id in (select (e ->> 'staff_id')::uuid from jsonb_array_elements(p_staff) e)
         or id in (select ss.staff_id from public.staff_services ss
                   where ss.tenant_id = v_service.tenant_id and ss.service_id = p_service_id))
  order by id
  for no key update;

  -- The staff whose row is added, removed or changed.
  select coalesce(array_agg(coalesce(d.staff_id, c.staff_id)), '{}') into v_changed
  from (
    select (e ->> 'staff_id')::uuid as staff_id,
           app_private.json_minutes(e -> 'duration_override', 'duration') as duration_override,
           app_private.json_price_override(e -> 'price_override', 'price') as price_override
    from jsonb_array_elements(p_staff) e
  ) d
  full join (
    select staff_id, duration_override, price_override from public.staff_services
    where tenant_id = v_service.tenant_id and service_id = p_service_id
  ) c on c.staff_id = d.staff_id
  where d.staff_id is null or c.staff_id is null
     or d.duration_override is distinct from c.duration_override
     or d.price_override is distinct from c.price_override;
  if cardinality(v_changed) = 0 then
    return;
  end if;

  -- Staff added to a service must be working staff.
  if exists (
    select 1 from jsonb_array_elements(p_staff) e
    join public.staff s on s.tenant_id = v_service.tenant_id and s.id = (e ->> 'staff_id')::uuid
    where s.id = any (v_changed) and not s.is_active
      and not exists (select 1 from public.staff_services ss
                      where ss.tenant_id = v_service.tenant_id and ss.service_id = p_service_id and ss.staff_id = s.id)
  ) then
    raise exception 'former staff can''t be given services' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct branch_id), '{}') into v_branches
  from public.staff_branches where tenant_id = v_service.tenant_id and staff_id = any (v_changed);
  perform app_private.require_branch_scope(v_service.tenant_id, v_branches);

  select coalesce(jsonb_agg(jsonb_build_object('staff_id', staff_id, 'duration_override', duration_override,
           'price_override', price_override) order by staff_id), '[]')
    into v_before
  from public.staff_services where tenant_id = v_service.tenant_id and service_id = p_service_id;

  delete from public.staff_services
  where tenant_id = v_service.tenant_id and service_id = p_service_id and staff_id = any (v_changed);
  insert into public.staff_services
    (tenant_id, staff_id, service_id, duration_override, price_override, created_by, updated_by)
  select v_service.tenant_id, (e ->> 'staff_id')::uuid, p_service_id,
         app_private.json_minutes(e -> 'duration_override', 'duration'),
         app_private.json_price_override(e -> 'price_override', 'price'), v_user, v_user
  from jsonb_array_elements(p_staff) e
  where (e ->> 'staff_id')::uuid = any (v_changed);

  select coalesce(jsonb_agg(jsonb_build_object('staff_id', staff_id, 'duration_override', duration_override,
           'price_override', price_override) order by staff_id), '[]')
    into v_after
  from public.staff_services where tenant_id = v_service.tenant_id and service_id = p_service_id;

  perform app_private.record_audit(v_service.tenant_id, 'user', v_user, 'service.staff_changed', 'service',
    p_service_id::text, jsonb_build_object('before', v_before, 'after', v_after));
end;
$$;

-- A removed service (soft delete) is no longer performed by anyone.
create or replace function app_private.drop_removed_service_staff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.staff_services where tenant_id = new.tenant_id and service_id = new.id;
  return null;
end;
$$;

revoke all on function app_private.drop_removed_service_staff() from public;

create trigger staff_services_drop_removed
  after update of deleted_at on public.services
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function app_private.drop_removed_service_staff();

revoke all on function public.set_staff_services(uuid, jsonb) from public, anon;
revoke all on function public.set_service_staff(uuid, jsonb) from public, anon;
grant execute on function public.set_staff_services(uuid, jsonb) to authenticated;
grant execute on function public.set_service_staff(uuid, jsonb) to authenticated;
