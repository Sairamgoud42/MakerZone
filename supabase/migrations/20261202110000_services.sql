-- Phase 6 · Task 6.3: service categories and the services catalogue (FR-CORE-03).
--
-- One catalogue per business, shared by appointments, billing and the booking
-- portal. Prices are the base price in the business currency, GST handling
-- (tax rate, inclusive / exclusive) comes with tax configuration (6.4), which
-- adds services.tax_rate_id.
--
-- Branch availability is stored as exceptions: a service is offered at every
-- branch at its base price, unless service_branches says otherwise for a
-- branch (not offered there, or a different price). A new branch therefore
-- offers the whole catalogue.
--
-- Who changes what (§15.2):
--   the catalogue itself (categories, services)   all-branches members with
--                                                 core.service.create / update / delete
--   availability and price at a branch            core.service.update in that
--                                                 branch (branch managers too)
-- Soft delete: appointments and invoices keep pointing at removed services.

-- ── public.service_categories ──────────────────────────────────────────────
create table public.service_categories (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants (id) on delete restrict,
  name       text not null,
  -- Display order (then name).
  sort       integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  deleted_at timestamptz,

  constraint service_categories_tenant_id_id_key unique (tenant_id, id),
  constraint service_categories_name_length check (char_length(btrim(name)) between 1 and 60),
  constraint service_categories_sort_range check (sort between 0 and 10000)
);

create unique index service_categories_name_key on public.service_categories (tenant_id, lower(name))
  where deleted_at is null;

comment on table public.service_categories is 'Groups of services (FR-CORE-03). Soft delete.';

-- ── public.services ────────────────────────────────────────────────────────
create table public.services (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete restrict,
  category_id        uuid,
  name               text not null,
  description        text,
  duration_min       integer not null,
  -- Time kept free before / after (cleaning, preparation); part of the
  -- booked range from Phase 7.
  buffer_before_min  integer not null default 0,
  buffer_after_min   integer not null default 0,
  -- Base price in the business currency.
  price              numeric(12, 2) not null,
  -- GST Services Accounting Code, printed on invoices.
  sac_code           text,
  is_online_bookable boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  created_by         uuid references auth.users (id) on delete set null,
  updated_by         uuid references auth.users (id) on delete set null,
  deleted_at         timestamptz,

  constraint services_tenant_id_id_key unique (tenant_id, id),
  constraint services_category_fkey foreign key (tenant_id, category_id)
    references public.service_categories (tenant_id, id) on delete restrict,
  constraint services_name_length check (char_length(btrim(name)) between 1 and 120),
  constraint services_description_length check (description is null or char_length(description) <= 1000),
  constraint services_duration_range check (duration_min between 1 and 1440),
  constraint services_buffers_range check (
    buffer_before_min between 0 and 240 and buffer_after_min between 0 and 240
  ),
  constraint services_price_range check (price between 0 and 10000000),
  constraint services_sac_code_format check (sac_code is null or sac_code ~ '^[0-9]{4,8}$')
);

-- The same name twice in one category would confuse customers and staff.
create unique index services_name_key on public.services (
  tenant_id, coalesce(category_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name)
) where deleted_at is null;
create index services_category_idx on public.services (tenant_id, category_id) where deleted_at is null;
create index services_name_trgm_idx on public.services
  using gin (name extensions.gin_trgm_ops) where deleted_at is null;

comment on table public.services is 'The services catalogue (FR-CORE-03). Soft delete.';

-- ── public.service_branches ────────────────────────────────────────────────
-- Exceptions per branch; no row = offered at the base price.
create table public.service_branches (
  tenant_id      uuid not null,
  service_id     uuid not null,
  branch_id      uuid not null,
  is_offered     boolean not null default true,
  price_override numeric(12, 2),
  updated_at     timestamptz not null default now(),
  updated_by     uuid references auth.users (id) on delete set null,

  primary key (service_id, branch_id),
  constraint service_branches_service_fkey foreign key (tenant_id, service_id)
    references public.services (tenant_id, id) on delete cascade,
  constraint service_branches_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete cascade,
  constraint service_branches_price_range check (price_override is null or price_override between 0 and 10000000),
  -- A row that changes nothing is not stored.
  constraint service_branches_is_exception check (not is_offered or price_override is not null)
);

create index service_branches_branch_idx on public.service_branches (tenant_id, branch_id);

comment on table public.service_branches is
  'Per-branch exceptions to the catalogue: not offered here, or a different price (FR-CORE-03).';

create trigger set_updated_at before update on public.service_categories
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.services
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.service_branches
  for each row execute function app_private.set_updated_at();

-- ── Access ─────────────────────────────────────────────────────────────────
alter table public.service_categories enable row level security;
alter table public.services enable row level security;
alter table public.service_branches enable row level security;

revoke all on public.service_categories, public.services, public.service_branches from authenticated;
grant select on public.service_categories, public.services, public.service_branches to authenticated;
grant select, insert, update, delete
  on public.service_categories, public.services, public.service_branches to service_role;

create policy service_categories_select_permitted on public.service_categories
  for select to authenticated
  using (deleted_at is null
         and tenant_id in (select app_private.tenant_ids_with_permission('core.service.view')));
create policy services_select_permitted on public.services
  for select to authenticated
  using (deleted_at is null
         and tenant_id in (select app_private.tenant_ids_with_permission('core.service.view')));
create policy service_branches_select_permitted on public.service_branches
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('core.service.view')));

-- The branch-scope message no longer only concerns staff.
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
    raise exception 'you can only change your own branches' using errcode = '42501';
  end if;
end;
$$;

-- jsonb number or numeric string → numeric(12,2); null for null / blank.
create or replace function app_private.json_money(p_value jsonb)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' or btrim(p_value #>> '{}') = '' then
    return null;
  end if;
  if jsonb_typeof(p_value) not in ('number', 'string') then
    raise exception 'expected an amount' using errcode = '22023';
  end if;
  return round((p_value #>> '{}')::numeric, 2);
end;
$$;

revoke all on function app_private.json_money(jsonb) from public;

-- ── Categories ─────────────────────────────────────────────────────────────
create or replace function public.create_service_category(p_tenant_id uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row  public.service_categories%rowtype;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'core.service.create');
  perform app_private.require_active_tenant(p_tenant_id);

  insert into public.service_categories (tenant_id, name, sort, created_by, updated_by)
  values (
    p_tenant_id, btrim(coalesce(p_name, '')),
    coalesce((select max(sort) + 1 from public.service_categories
              where tenant_id = p_tenant_id and deleted_at is null), 0),
    v_user, v_user)
  returning * into v_row;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'service_category.created',
    'service_category', v_row.id::text, jsonb_build_object('after', to_jsonb(v_row)));
  return v_row.id;
end;
$$;

-- p_changes: name, sort.
create or replace function public.update_service_category(p_category_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.service_categories%rowtype;
  v_after  public.service_categories%rowtype;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.service_categories
  where id = p_category_id and deleted_at is null for update;
  if not found then
    raise exception 'category not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'core.service.update');
  perform app_private.require_active_tenant(v_before.tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array['name', 'sort']);

  update public.service_categories c set
    name = case when p_changes ? 'name' then btrim(coalesce(p_changes ->> 'name', '')) else c.name end,
    sort = case when p_changes ? 'sort' then (p_changes ->> 'sort')::integer else c.sort end,
    updated_by = v_user
  where c.id = p_category_id
  returning * into v_after;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'service_category.updated',
    'service_category', p_category_id::text,
    jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
end;
$$;

-- Its services become uncategorised; nothing else changes.
create or replace function public.delete_service_category(p_category_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.service_categories%rowtype;
  v_moved  integer;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.service_categories
  where id = p_category_id and deleted_at is null for update;
  if not found then
    raise exception 'category not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'core.service.delete');
  perform app_private.require_active_tenant(v_before.tenant_id);

  update public.services set category_id = null, updated_by = v_user
  where tenant_id = v_before.tenant_id and category_id = p_category_id;
  get diagnostics v_moved = row_count;
  update public.service_categories set deleted_at = now(), updated_by = v_user where id = p_category_id;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'service_category.deleted',
    'service_category', p_category_id::text,
    jsonb_build_object('before', to_jsonb(v_before), 'services_uncategorised', v_moved));
end;
$$;

-- ── Services ───────────────────────────────────────────────────────────────
-- Writes the per-branch exceptions in p_branches: [{ branch_id, is_offered,
-- price }]. Branches not listed are left as they are; an entry that is
-- offered at the base price removes the exception.
create or replace function app_private.write_service_branches(
  p_tenant_id uuid, p_service_id uuid, p_branches jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := (select auth.uid());
  v_entry jsonb;
  v_ids   uuid[];
  v_price numeric;
  v_offer boolean;
begin
  if p_branches is null or jsonb_typeof(p_branches) <> 'array' then
    raise exception 'expected a list of branches' using errcode = '22023';
  end if;
  select coalesce(array_agg((e ->> 'branch_id')::uuid), '{}') into v_ids
  from jsonb_array_elements(p_branches) e;
  if exists (
    select 1 from unnest(v_ids) b(id)
    where not exists (select 1 from public.tenant_branches tb where tb.tenant_id = p_tenant_id and tb.id = b.id)
  ) then
    raise exception 'choose branches of this business' using errcode = '22023';
  end if;
  perform app_private.require_branch_scope(p_tenant_id, v_ids);

  for v_entry in select * from jsonb_array_elements(p_branches) loop
    perform app_private.reject_unknown_keys(v_entry, array['branch_id', 'is_offered', 'price']);
    v_offer := coalesce((v_entry ->> 'is_offered')::boolean, true);
    v_price := app_private.json_money(v_entry -> 'price');
    if v_offer and v_price is null then
      delete from public.service_branches
      where service_id = p_service_id and branch_id = (v_entry ->> 'branch_id')::uuid;
    else
      insert into public.service_branches (tenant_id, service_id, branch_id, is_offered, price_override, updated_by)
      values (p_tenant_id, p_service_id, (v_entry ->> 'branch_id')::uuid, v_offer, v_price, v_user)
      on conflict (service_id, branch_id) do update
        set is_offered = excluded.is_offered, price_override = excluded.price_override,
            updated_by = excluded.updated_by;
    end if;
  end loop;
end;
$$;

revoke all on function app_private.write_service_branches(uuid, uuid, jsonb) from public;

-- A category id from jsonb, which must be a live category of the business.
create or replace function app_private.service_category_of(p_tenant_id uuid, p_value jsonb)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' or btrim(p_value #>> '{}') = '' then
    return null;
  end if;
  v_id := (p_value #>> '{}')::uuid;
  if not exists (select 1 from public.service_categories
                 where tenant_id = p_tenant_id and id = v_id and deleted_at is null) then
    raise exception 'choose a category of this business' using errcode = '22023';
  end if;
  return v_id;
end;
$$;

revoke all on function app_private.service_category_of(uuid, jsonb) from public;

-- p_data: name, duration_min, price (required); category_id, description,
-- buffer_before_min, buffer_after_min, sac_code, is_online_bookable,
-- branches. Returns the new service's id.
create or replace function public.create_service(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row  public.services%rowtype;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'core.service.create');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.reject_unknown_keys(p_data, array[
    'name', 'category_id', 'description', 'duration_min', 'buffer_before_min', 'buffer_after_min',
    'price', 'sac_code', 'is_online_bookable', 'branches']);

  insert into public.services (
    tenant_id, category_id, name, description, duration_min, buffer_before_min, buffer_after_min,
    price, sac_code, is_online_bookable, created_by, updated_by
  ) values (
    p_tenant_id,
    app_private.service_category_of(p_tenant_id, p_data -> 'category_id'),
    btrim(coalesce(p_data ->> 'name', '')),
    nullif(btrim(p_data ->> 'description'), ''),
    (p_data ->> 'duration_min')::integer,
    coalesce((p_data ->> 'buffer_before_min')::integer, 0),
    coalesce((p_data ->> 'buffer_after_min')::integer, 0),
    app_private.json_money(p_data -> 'price'),
    nullif(btrim(p_data ->> 'sac_code'), ''),
    coalesce((p_data ->> 'is_online_bookable')::boolean, true),
    v_user,
    v_user
  )
  returning * into v_row;

  if p_data ? 'branches' then
    perform app_private.write_service_branches(p_tenant_id, v_row.id, p_data -> 'branches');
  end if;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'service.created', 'service',
    v_row.id::text, jsonb_build_object('after', to_jsonb(v_row), 'branches', p_data -> 'branches'));
  return v_row.id;
end;
$$;

-- p_changes: any create field. Catalogue fields need all branches;
-- "branches" alone needs core.service.update in each branch listed.
create or replace function public.update_service(p_service_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.services%rowtype;
  v_after  public.services%rowtype;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.services where id = p_service_id and deleted_at is null for update;
  if not found then
    raise exception 'service not found' using errcode = 'P0002';
  end if;
  perform app_private.reject_unknown_keys(p_changes, array[
    'name', 'category_id', 'description', 'duration_min', 'buffer_before_min', 'buffer_after_min',
    'price', 'sac_code', 'is_online_bookable', 'branches']);
  if exists (select 1 from jsonb_object_keys(p_changes) k where k <> 'branches') then
    perform app_private.require_branch_permission(v_before.tenant_id, 'core.service.update');
  else
    perform app_private.require_permission(v_before.tenant_id, 'core.service.update');
  end if;
  perform app_private.require_active_tenant(v_before.tenant_id);

  update public.services s set
    category_id        = case when p_changes ? 'category_id'
                           then app_private.service_category_of(s.tenant_id, p_changes -> 'category_id')
                           else s.category_id end,
    name               = case when p_changes ? 'name'
                           then btrim(coalesce(p_changes ->> 'name', '')) else s.name end,
    description        = case when p_changes ? 'description'
                           then nullif(btrim(p_changes ->> 'description'), '') else s.description end,
    duration_min       = case when p_changes ? 'duration_min'
                           then (p_changes ->> 'duration_min')::integer else s.duration_min end,
    buffer_before_min  = case when p_changes ? 'buffer_before_min'
                           then coalesce((p_changes ->> 'buffer_before_min')::integer, 0) else s.buffer_before_min end,
    buffer_after_min   = case when p_changes ? 'buffer_after_min'
                           then coalesce((p_changes ->> 'buffer_after_min')::integer, 0) else s.buffer_after_min end,
    price              = case when p_changes ? 'price'
                           then app_private.json_money(p_changes -> 'price') else s.price end,
    sac_code           = case when p_changes ? 'sac_code'
                           then nullif(btrim(p_changes ->> 'sac_code'), '') else s.sac_code end,
    is_online_bookable = case when p_changes ? 'is_online_bookable'
                           then coalesce((p_changes ->> 'is_online_bookable')::boolean, true)
                           else s.is_online_bookable end,
    updated_by         = v_user
  where s.id = p_service_id
  returning * into v_after;

  if p_changes ? 'branches' then
    perform app_private.write_service_branches(v_before.tenant_id, p_service_id, p_changes -> 'branches');
  end if;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'service.updated', 'service',
    p_service_id::text, jsonb_build_object(
      'before', to_jsonb(v_before), 'after', to_jsonb(v_after), 'branches', p_changes -> 'branches'));
end;
$$;

create or replace function public.delete_service(p_service_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.services%rowtype;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.services where id = p_service_id and deleted_at is null for update;
  if not found then
    raise exception 'service not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'core.service.delete');
  perform app_private.require_active_tenant(v_before.tenant_id);

  update public.services set deleted_at = now(), updated_by = v_user where id = p_service_id;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'service.deleted', 'service',
    p_service_id::text, jsonb_build_object('before', to_jsonb(v_before)));
end;
$$;

revoke all on function public.create_service_category(uuid, text) from public, anon;
revoke all on function public.update_service_category(uuid, jsonb) from public, anon;
revoke all on function public.delete_service_category(uuid) from public, anon;
revoke all on function public.create_service(uuid, jsonb) from public, anon;
revoke all on function public.update_service(uuid, jsonb) from public, anon;
revoke all on function public.delete_service(uuid) from public, anon;
grant execute on function public.create_service_category(uuid, text) to authenticated;
grant execute on function public.update_service_category(uuid, jsonb) to authenticated;
grant execute on function public.delete_service_category(uuid) to authenticated;
grant execute on function public.create_service(uuid, jsonb) to authenticated;
grant execute on function public.update_service(uuid, jsonb) to authenticated;
grant execute on function public.delete_service(uuid) to authenticated;
