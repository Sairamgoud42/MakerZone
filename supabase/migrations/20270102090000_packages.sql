-- Phase 11 · Task 11.1: packages (FR-SAL-02, §24.5 `packages`, `package_items`).
--
-- A package is a bundle of services sold together at one price ("Bridal glow":
-- facial, haircut and two manicures for ₹2,500). Everything in it is billed at
-- once; sessions paid for now and used later are memberships (FR-SAL-03).
--
--   packages       name, price, whether the price includes tax; soft delete
--   package_items  its services, each 1 to 20 times (2 to 20 in all)
--
-- Billing: create_invoice takes a line { package_id, qty?, staff_ids? } and
-- writes one invoice line per service in the package, so each keeps its own
-- GST rate, SAC code and staff member, and reports count the services done.
-- The package's price is shared over them in proportion to their prices at the
-- branch, to the paisa (largest remainder): the lines add up to it exactly.
-- invoice_items.package_id says which package a line was sold in.
--
-- A package is part of the services catalogue: read with core.service.view,
-- written with core.service.create / update / delete and all branches. It is
-- sold at every branch that offers all its services. Needs the Salon module.

-- ── public.packages ────────────────────────────────────────────────────────
create table public.packages (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete restrict,
  name               text not null,
  description        text,
  price              numeric(12, 2) not null,
  -- null: the business default. Applies to every line, whatever its service says.
  price_includes_tax boolean,
  is_active          boolean not null default true,
  created_at         timestamptz not null default now(),
  created_by         uuid references auth.users (id) on delete set null,
  updated_at         timestamptz not null default now(),
  updated_by         uuid references auth.users (id) on delete set null,
  deleted_at         timestamptz,

  constraint packages_tenant_id_id_key unique (tenant_id, id),
  -- Short: invoice lines say "<package>: <service>" in 200 characters.
  constraint packages_name_length check (char_length(btrim(name)) between 1 and 60),
  constraint packages_description_length check (char_length(description) <= 1000),
  constraint packages_price_range check (price between 0 and 10000000)
);

create unique index packages_name_key on public.packages (tenant_id, lower(name)) where deleted_at is null;

create trigger set_updated_at before update on public.packages
  for each row execute function app_private.set_updated_at();

comment on table public.packages is
  'Bundles of services sold together at one price (FR-SAL-02, Task 11.1). Soft delete.';

-- ── public.package_items ───────────────────────────────────────────────────
create table public.package_items (
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  package_id  uuid not null,
  service_id  uuid not null,
  position    smallint not null,
  -- How many times the service is in the package.
  qty         smallint not null default 1,

  constraint package_items_pkey primary key (tenant_id, package_id, service_id),
  constraint package_items_package_fkey foreign key (tenant_id, package_id)
    references public.packages (tenant_id, id) on delete cascade,
  constraint package_items_service_fkey foreign key (tenant_id, service_id)
    references public.services (tenant_id, id) on delete restrict,
  constraint package_items_position_key unique (package_id, position),
  constraint package_items_qty_range check (qty between 1 and 20)
);

create index package_items_service_idx on public.package_items (tenant_id, service_id);

comment on table public.package_items is 'The services in a package, in order.';

-- ── RLS ────────────────────────────────────────────────────────────────────
alter table public.packages enable row level security;
alter table public.package_items enable row level security;

revoke all on public.packages, public.package_items from authenticated, anon;
grant select on public.packages, public.package_items to authenticated;
grant select, insert, update, delete on public.packages, public.package_items to service_role;

create policy packages_select_permitted on public.packages
  for select to authenticated
  using (deleted_at is null
         and tenant_id in (select app_private.tenant_ids_with_permission('core.service.view')));
create policy package_items_select_permitted on public.package_items
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('core.service.view')));

-- ── Invoice lines sold in a package ────────────────────────────────────────
alter table public.invoice_items
  add column package_id uuid,
  add constraint invoice_items_package_fkey foreign key (tenant_id, package_id)
    references public.packages (tenant_id, id) on delete restrict,
  add constraint invoice_items_package_service check (package_id is null or item_type = 'service');

create index invoice_items_package_idx on public.invoice_items (tenant_id, package_id)
  where package_id is not null;

-- ── Helpers ────────────────────────────────────────────────────────────────
-- Raises unless the business has the Salon module, on.
create or replace function app_private.require_salon_module(p_tenant_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.tenant_entitlements te
                 where te.tenant_id = p_tenant_id and te.module_key = 'salon'
                   and (te.valid_until is null or te.valid_until > now()))
     or not exists (select 1 from public.tenant_modules tm
                    where tm.tenant_id = p_tenant_id and tm.module_key = 'salon' and tm.is_enabled) then
    raise exception 'packages need the Salon Management module' using errcode = '22023';
  end if;
end;
$$;

revoke all on function app_private.require_salon_module(uuid) from public;

-- Applies package fields from json onto a row (keys present only) and checks
-- them: 22023 with a readable message.
create or replace function app_private.apply_package_fields(p_row public.packages, p_fields jsonb)
returns public.packages
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_row public.packages := p_row;
begin
  if p_fields ? 'name' then
    if jsonb_typeof(p_fields -> 'name') not in ('string', 'null') then
      raise exception 'name must be text' using errcode = '22023';
    end if;
    v_row.name := btrim(p_fields ->> 'name');
  end if;
  if p_fields ? 'description' then
    if jsonb_typeof(p_fields -> 'description') not in ('string', 'null') then
      raise exception 'description must be text' using errcode = '22023';
    end if;
    v_row.description := nullif(btrim(p_fields ->> 'description'), '');
  end if;
  if p_fields ? 'price' then
    v_row.price := app_private.json_money(p_fields -> 'price');
  end if;
  if p_fields ? 'price_includes_tax' then
    if jsonb_typeof(p_fields -> 'price_includes_tax') not in ('boolean', 'null') then
      raise exception 'price_includes_tax must be true, false or null' using errcode = '22023';
    end if;
    v_row.price_includes_tax := (p_fields ->> 'price_includes_tax')::boolean;
  end if;
  if p_fields ? 'is_active' then
    if jsonb_typeof(p_fields -> 'is_active') <> 'boolean' then
      raise exception 'is_active must be true or false' using errcode = '22023';
    end if;
    v_row.is_active := (p_fields ->> 'is_active')::boolean;
  end if;

  if coalesce(char_length(v_row.name), 0) not between 1 and 60 then
    raise exception 'name: give the package a name of up to 60 characters' using errcode = '22023';
  end if;
  if char_length(v_row.description) > 1000 then
    raise exception 'description: use up to 1000 characters' using errcode = '22023';
  end if;
  if v_row.price is null or v_row.price not between 0 and 10000000 then
    raise exception 'price: enter a price from 0 to 1,00,00,000' using errcode = '22023';
  end if;
  return v_row;
end;
$$;

revoke all on function app_private.apply_package_fields(public.packages, jsonb) from public;

-- A package's services as json: [{ service_id, qty }], in order.
create or replace function app_private.package_items_json(p_tenant_id uuid, p_package_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('service_id', i.service_id, 'qty', i.qty) order by i.position), '[]')
  from public.package_items i
  where i.tenant_id = p_tenant_id and i.package_id = p_package_id
$$;

revoke all on function app_private.package_items_json(uuid, uuid) from public;

-- Makes p_items ([{ service_id, qty? }]) the package's services. Each is a
-- live service of the business, locked (share) until commit so it can't be
-- removed while being added.
create or replace function app_private.set_package_items(p_tenant_id uuid, p_package_id uuid, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item  jsonb;
  v_ord   bigint;
  v_total integer := 0;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'items: expected a list of services' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 20 then
    raise exception 'items: a package has at most 20 services' using errcode = '22023';
  end if;
  for v_item, v_ord in select t.e, t.o from jsonb_array_elements(p_items) with ordinality as t (e, o) loop
    perform app_private.reject_unknown_keys(v_item, array['service_id', 'qty']);
    perform 1 from public.services
    where tenant_id = p_tenant_id and id = app_private.json_uuid(v_item -> 'service_id') and deleted_at is null
    for share;
    if not found then
      raise exception 'items: choose a service of this business (service %)', v_ord using errcode = '22023';
    end if;
    if not app_private.json_whole_number_between(v_item -> 'qty', 1, 20) then
      raise exception 'items: a service is in the package 1 to 20 times (service %)', v_ord using errcode = '22023';
    end if;
    v_total := v_total + coalesce((v_item ->> 'qty')::integer, 1);
  end loop;
  if (select count(distinct app_private.json_uuid(e -> 'service_id')) from jsonb_array_elements(p_items) e)
     <> jsonb_array_length(p_items) then
    raise exception 'items: list each service once, with how many times' using errcode = '22023';
  end if;
  if v_total not between 2 and 20 then
    raise exception 'items: a package has 2 to 20 services in all' using errcode = '22023';
  end if;

  delete from public.package_items where tenant_id = p_tenant_id and package_id = p_package_id;
  insert into public.package_items (tenant_id, package_id, service_id, position, qty)
  select p_tenant_id, p_package_id, app_private.json_uuid(t.e -> 'service_id'), t.o,
         coalesce((t.e ->> 'qty')::integer, 1)
  from jsonb_array_elements(p_items) with ordinality as t (e, o);
end;
$$;

revoke all on function app_private.set_package_items(uuid, uuid, jsonb) from public;

-- ── create_package ─────────────────────────────────────────────────────────
-- p_data: { name, description?, price, price_includes_tax?, is_active?,
--           items: [{ service_id, qty? }] }
create or replace function public.create_package(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row  public.packages;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'core.service.create');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.require_salon_module(p_tenant_id);
  perform app_private.reject_unknown_keys(p_data, array[
    'name', 'description', 'price', 'price_includes_tax', 'is_active', 'items']);
  v_row.is_active := true;
  v_row := app_private.apply_package_fields(v_row, p_data);
  if (select count(*) from public.packages where tenant_id = p_tenant_id and deleted_at is null) >= 200 then
    raise exception 'a business has at most 200 packages' using errcode = '22023';
  end if;

  insert into public.packages (tenant_id, name, description, price, price_includes_tax, is_active,
                               created_by, updated_by)
  values (p_tenant_id, v_row.name, v_row.description, v_row.price, v_row.price_includes_tax, v_row.is_active,
          v_user, v_user)
  returning * into v_row;
  perform app_private.set_package_items(p_tenant_id, v_row.id, p_data -> 'items');

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'package.created', 'package', v_row.id::text,
    jsonb_build_object('after', to_jsonb(v_row) || jsonb_build_object(
      'items', app_private.package_items_json(p_tenant_id, v_row.id))));
  return v_row.id;
end;
$$;

-- ── update_package ─────────────────────────────────────────────────────────
-- p_changes: any of create_package's fields; absent keys are kept. items
-- replaces the whole list. Bills already made keep what they said.
create or replace function public.update_package(p_package_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user         uuid := (select auth.uid());
  v_before       public.packages;
  v_after        public.packages;
  v_items_before jsonb;
  v_items_after  jsonb;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.packages
  where id = p_package_id and deleted_at is null
    and tenant_id in (select app_private.current_user_tenant_ids())
  for update;
  if not found then
    raise exception 'package not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'core.service.update');
  perform app_private.require_active_tenant(v_before.tenant_id);
  perform app_private.require_salon_module(v_before.tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array[
    'name', 'description', 'price', 'price_includes_tax', 'is_active', 'items']);
  v_after := app_private.apply_package_fields(v_before, p_changes);

  v_items_before := app_private.package_items_json(v_before.tenant_id, p_package_id);
  if p_changes ? 'items' then
    perform app_private.set_package_items(v_before.tenant_id, p_package_id, p_changes -> 'items');
  end if;
  v_items_after := app_private.package_items_json(v_before.tenant_id, p_package_id);
  if v_before is not distinct from v_after and v_items_before = v_items_after then
    return;
  end if;

  update public.packages
  set name = v_after.name, description = v_after.description, price = v_after.price,
      price_includes_tax = v_after.price_includes_tax, is_active = v_after.is_active, updated_by = v_user
  where id = p_package_id
  returning * into v_after;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'package.updated', 'package',
    p_package_id::text, jsonb_build_object(
      'before', to_jsonb(v_before) || jsonb_build_object('items', v_items_before),
      'after', to_jsonb(v_after) || jsonb_build_object('items', v_items_after)));
end;
$$;

-- ── delete_package ─────────────────────────────────────────────────────────
-- Soft: invoice lines keep pointing at it, and its name is free again.
create or replace function public.delete_package(p_package_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.packages;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.packages
  where id = p_package_id and deleted_at is null
    and tenant_id in (select app_private.current_user_tenant_ids())
  for update;
  if not found then
    raise exception 'package not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'core.service.delete');
  perform app_private.require_active_tenant(v_before.tenant_id);

  update public.packages set deleted_at = now(), updated_by = v_user where id = p_package_id;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'package.deleted', 'package',
    p_package_id::text, jsonb_build_object('before', to_jsonb(v_before) || jsonb_build_object(
      'items', app_private.package_items_json(v_before.tenant_id, p_package_id))));
end;
$$;

-- ── Billing a package ──────────────────────────────────────────────────────
-- create_invoice's lines with each package line { package_id, qty?, staff_ids? }
-- replaced by one service line per service in it (a service that is in it
-- twice gives two lines). staff_ids: who did each of them, in that order
-- (null: not said). A package line takes no discount of its own (its price is
-- the offer); a bill discount applies as usual. Keep the sharing in step with
-- packageUnits in src/modules/core/billing.ts.
create or replace function app_private.expand_package_lines(p_tenant_id uuid, p_branch_id uuid, p_lines jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_line    jsonb;
  v_ord     bigint;
  v_package public.packages;
  v_staff   jsonb;
  v_units   bigint;
  v_problem text;
  v_added   jsonb;
  v_result  jsonb := '[]'::jsonb;
begin
  for v_line, v_ord in select t.e, t.o from jsonb_array_elements(p_lines) with ordinality as t (e, o) loop
    if jsonb_typeof(v_line) <> 'object' or coalesce(jsonb_typeof(v_line -> 'package_id'), 'null') = 'null' then
      v_result := v_result || jsonb_build_array(
        case when jsonb_typeof(v_line) = 'object' then v_line - 'package_id' else v_line end);
      continue;
    end if;

    perform app_private.require_salon_module(p_tenant_id);
    if v_line ?| array['discount', 'discount_percent', 'unit_price'] then
      raise exception 'line %: a package has its own price; discount the bill instead', v_ord using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_line, array['package_id', 'qty', 'staff_ids']);
    select * into v_package from public.packages
    where tenant_id = p_tenant_id and id = app_private.json_uuid(v_line -> 'package_id')
      and deleted_at is null and is_active;
    if not found then
      raise exception 'line %: choose a package of this business that is on sale', v_ord using errcode = '22023';
    end if;
    if not app_private.json_whole_number_between(v_line -> 'qty', 1, 100) then
      raise exception 'line %: sell a package 1 to 100 times', v_ord using errcode = '22023';
    end if;

    select sum(i.qty),
           min(case when s.deleted_at is not null then s.name || ' is no longer in the catalogue'
                    when not coalesce(sb.is_offered, true) then s.name || ' is not offered at this branch' end)
      into v_units, v_problem
    from public.package_items i
    join public.services s on s.tenant_id = i.tenant_id and s.id = i.service_id
    left join public.service_branches sb
      on sb.tenant_id = i.tenant_id and sb.service_id = i.service_id and sb.branch_id = p_branch_id
    where i.tenant_id = p_tenant_id and i.package_id = v_package.id;
    if v_problem is not null then
      raise exception 'line %: % can''t be sold: %', v_ord, v_package.name, v_problem using errcode = '22023';
    end if;

    v_staff := coalesce(nullif(v_line -> 'staff_ids', 'null'::jsonb), '[]'::jsonb);
    if jsonb_typeof(v_staff) <> 'array' or jsonb_array_length(v_staff) not in (0, v_units)
       or exists (select 1 from jsonb_array_elements(v_staff) e
                  where jsonb_typeof(e) <> 'null' and app_private.json_uuid(e) is null) then
      raise exception 'line %: staff_ids: say who did each of the % services', v_ord, v_units using errcode = '22023';
    end if;

    -- In paise: the package's price × the service's price / all their prices.
    with u as (
      select row_number() over (order by i.position, n) as ord, s.id, s.name,
             coalesce(sb.price_override, s.price) * 100 as price
      from public.package_items i
      join public.services s on s.tenant_id = i.tenant_id and s.id = i.service_id
      left join public.service_branches sb
        on sb.tenant_id = i.tenant_id and sb.service_id = i.service_id and sb.branch_id = p_branch_id
      cross join lateral generate_series(1, i.qty) n
      where i.tenant_id = p_tenant_id and i.package_id = v_package.id
    ),
    w as (
      -- All free: shared equally.
      select u.*, case when sum(u.price) over () = 0 then 1 else u.price end as weight from u
    ),
    e as (
      select w.*, v_package.price * 100 * w.weight as product, sum(w.weight) over () as total from w
    ),
    f as (
      select e.*, div(e.product, e.total) as floor_paise, mod(e.product, e.total) as rem from e
    ),
    g as (
      select f.*, v_package.price * 100 - sum(f.floor_paise) over () as extra,
             row_number() over (order by f.rem desc, f.ord) as rnk
      from f
    )
    select jsonb_agg(jsonb_build_object(
             'package_id', v_package.id,
             'service_id', g.id,
             'description', v_package.name || ': ' || g.name,
             'qty', coalesce((v_line ->> 'qty')::integer, 1),
             'unit_price', round((g.floor_paise + case when g.rnk <= g.extra then 1 else 0 end) / 100, 2),
             'price_includes_tax', v_package.price_includes_tax,
             'staff_id', v_staff ->> (g.ord - 1)::integer) order by g.ord)
      into v_added
    from g;
    v_result := v_result || v_added;
  end loop;
  return v_result;
end;
$$;

revoke all on function app_private.expand_package_lines(uuid, uuid, jsonb) from public;

-- ── create_invoice, with packages ──────────────────────────────────────────
-- As in 20261203110000, plus: a line { package_id, qty?, staff_ids? } becomes
-- the package's services (expand_package_lines), each with its package_id.
create or replace function public.create_invoice(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := (select auth.uid());
  v_branch_id uuid;
  v_key       text := nullif(btrim(p_data ->> 'idempotency_key'), '');
  v_existing  uuid;
  v_branch    public.tenant_branches%rowtype;
  v_tenant    public.tenants%rowtype;
  v_settings  public.tenant_settings%rowtype;
  v_customer  public.customers%rowtype;
  v_approval  public.discount_approval_codes%rowtype;
  v_bill_to   jsonb := '{}'::jsonb;
  v_gstin     text := nullif(upper(btrim(p_data ->> 'buyer_gstin')), '');
  v_pos       text;
  v_line      jsonb;
  v_ord       bigint;
  v_service   public.services%rowtype;
  v_exception public.service_branches%rowtype;
  v_price     numeric;
  v_rate_id   jsonb;
  v_incl      jsonb;
  v_meta      jsonb := '[]'::jsonb;
  v_engine    jsonb := '[]'::jsonb;
  v_tax       jsonb;
  v_number    jsonb;
  v_pct       numeric;
  v_approver  uuid;
  v_id        uuid;
begin
  perform app_private.reject_unknown_keys(p_data, array[
    'branch_id', 'lines', 'customer_id', 'bill_to', 'buyer_gstin', 'place_of_supply', 'notes',
    'idempotency_key', 'discount', 'discount_approval_code']);
  v_branch_id := nullif(btrim(p_data ->> 'branch_id'), '')::uuid;
  if v_branch_id is null then
    raise exception 'choose a branch' using errcode = '22023';
  end if;
  perform app_private.require_branch_permission(p_tenant_id, 'core.invoice.create', v_branch_id);
  perform app_private.require_active_tenant(p_tenant_id);

  if v_key is not null then
    select id into v_existing from public.invoices where tenant_id = p_tenant_id and idempotency_key = v_key;
    if found then
      return v_existing;
    end if;
  end if;

  select * into v_branch from public.tenant_branches
  where tenant_id = p_tenant_id and id = v_branch_id and is_active;
  if not found then
    raise exception 'choose an active branch of this business' using errcode = '22023';
  end if;
  select * into v_tenant from public.tenants where id = p_tenant_id;
  select * into v_settings from public.tenant_settings where tenant_id = p_tenant_id;

  if nullif(btrim(p_data ->> 'customer_id'), '') is not null then
    select * into v_customer from public.customers
    where tenant_id = p_tenant_id and id = (p_data ->> 'customer_id')::uuid and deleted_at is null;
    if not found then
      raise exception 'choose a customer of this business' using errcode = '22023';
    end if;
    v_bill_to := jsonb_strip_nulls(jsonb_build_object(
      'name', v_customer.full_name, 'phone', v_customer.phone_e164, 'email', v_customer.email::text,
      'address', nullif(v_customer.address, '{}'::jsonb)));
  end if;
  if p_data ? 'bill_to' and jsonb_typeof(p_data -> 'bill_to') <> 'null' then
    if jsonb_typeof(p_data -> 'bill_to') <> 'object' then
      raise exception 'bill_to must be an object' using errcode = '22023';
    end if;
    v_bill_to := jsonb_strip_nulls(v_bill_to || (p_data -> 'bill_to'));
  end if;
  v_pos := coalesce(nullif(btrim(p_data ->> 'place_of_supply'), ''), left(v_gstin, 2));

  if p_data -> 'lines' is null or jsonb_typeof(p_data -> 'lines') <> 'array'
     or jsonb_array_length(p_data -> 'lines') = 0 then
    raise exception 'add at least one line' using errcode = '22023';
  end if;
  p_data := jsonb_set(p_data, '{lines}',
    app_private.expand_package_lines(p_tenant_id, v_branch_id, p_data -> 'lines'));

  for v_line, v_ord in select t.e, t.o from jsonb_array_elements(p_data -> 'lines') with ordinality as t (e, o) loop
    if jsonb_typeof(v_line) <> 'object' then
      raise exception 'line %: expected an object', v_ord using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_line, array[
      'service_id', 'description', 'qty', 'unit_price', 'discount', 'discount_percent', 'tax_rate_id',
      'price_includes_tax', 'hsn_sac', 'staff_id', 'package_id']);

    if nullif(btrim(v_line ->> 'service_id'), '') is not null then
      select * into v_service from public.services
      where tenant_id = p_tenant_id and id = (v_line ->> 'service_id')::uuid and deleted_at is null;
      if not found then
        raise exception 'line %: choose a service of this business', v_ord using errcode = '22023';
      end if;
      v_exception := null;
      select * into v_exception from public.service_branches
      where service_id = v_service.id and branch_id = v_branch_id;
      if found and not v_exception.is_offered then
        raise exception 'line %: % is not offered at this branch', v_ord, v_service.name using errcode = '22023';
      end if;
      v_price := coalesce(app_private.json_money(v_line -> 'unit_price'), v_exception.price_override, v_service.price);
      v_rate_id := case when v_line ? 'tax_rate_id' then v_line -> 'tax_rate_id' else to_jsonb(v_service.tax_rate_id) end;
      v_incl := case when v_line ? 'price_includes_tax' then v_line -> 'price_includes_tax'
                     else to_jsonb(v_service.price_includes_tax) end;
      v_meta := v_meta || jsonb_build_array(jsonb_build_object(
        'item_type', 'service', 'item_id', v_service.id, 'package_id', v_line -> 'package_id',
        'description', coalesce(nullif(btrim(v_line ->> 'description'), ''), v_service.name),
        'hsn_sac', coalesce(nullif(btrim(v_line ->> 'hsn_sac'), ''), v_service.sac_code)));
    else
      if nullif(btrim(v_line ->> 'description'), '') is null then
        raise exception 'line %: describe the item', v_ord using errcode = '22023';
      end if;
      v_price := app_private.json_money(v_line -> 'unit_price');
      v_rate_id := v_line -> 'tax_rate_id';
      v_incl := v_line -> 'price_includes_tax';
      v_meta := v_meta || jsonb_build_array(jsonb_build_object(
        'item_type', 'custom', 'item_id', null,
        'description', btrim(v_line ->> 'description'),
        'hsn_sac', nullif(btrim(v_line ->> 'hsn_sac'), '')));
    end if;

    if nullif(btrim(v_line ->> 'staff_id'), '') is not null then
      if not exists (select 1 from public.staff
                     where tenant_id = p_tenant_id and id = (v_line ->> 'staff_id')::uuid and is_active) then
        raise exception 'line %: choose an active staff member', v_ord using errcode = '22023';
      end if;
      v_meta := jsonb_set(v_meta, array[(v_ord - 1)::text, 'staff_id'], v_line -> 'staff_id');
    end if;

    v_engine := v_engine || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'unit_price', v_price, 'qty', v_line -> 'qty', 'discount', v_line -> 'discount',
      'discount_percent', v_line -> 'discount_percent',
      'tax_rate_id', v_rate_id, 'price_includes_tax', v_incl)));
  end loop;

  v_tax := app_private.compute_tax(p_tenant_id, v_branch_id, v_engine, v_pos, p_data -> 'discount');

  -- Approval: the bill's discount against the business's limit.
  v_pct := (v_tax ->> 'discount_percent')::numeric;
  if v_pct > 0 and v_settings.discount_approval_percent is not null and v_pct > v_settings.discount_approval_percent then
    if app_private.has_branch_permission(p_tenant_id, 'core.discount.approve', v_branch_id) then
      v_approver := v_user;
    elsif nullif(btrim(p_data ->> 'discount_approval_code'), '') is not null then
      select * into v_approval from public.discount_approval_codes
      where tenant_id = p_tenant_id and branch_id = v_branch_id
        and code_hash = app_private.approval_code_hash(p_data ->> 'discount_approval_code')
        and used_at is null and expires_at > now()
      for update;
      if not found then
        raise exception 'the approval code is not valid (wrong, used or expired)'
          using errcode = 'MZ021',
                detail = json_build_object('reason', 'invalid_code', 'percent', v_pct,
                                           'limit', v_settings.discount_approval_percent)::text;
      end if;
      if v_pct > v_approval.max_percent then
        raise exception 'the approval code covers discounts up to %', v_approval.max_percent || '%'
          using errcode = 'MZ021',
                detail = json_build_object('reason', 'code_limit', 'percent', v_pct,
                                           'limit', v_approval.max_percent)::text;
      end if;
      v_approver := v_approval.created_by;
    else
      raise exception 'a discount above % needs approval', v_settings.discount_approval_percent || '%'
        using errcode = 'MZ021',
              detail = json_build_object('reason', 'needs_approval', 'percent', v_pct,
                                         'limit', v_settings.discount_approval_percent)::text;
    end if;
  end if;

  v_number := app_private.take_document_number(p_tenant_id, v_branch_id, 'invoice', now());

  insert into public.invoices (
    tenant_id, branch_id, customer_id, invoice_number, financial_year, invoice_date, doc_type, supply,
    place_of_supply, buyer_gstin, bill_to, seller, currency, tax_rounding, subtotal, discount_total,
    invoice_discount, discount_percent, discount_approved_by,
    cgst_total, sgst_total, igst_total, cess_total, tax_total, round_off, grand_total, status, notes,
    idempotency_key, created_by, updated_by
  ) values (
    p_tenant_id, v_branch_id, v_customer.id, v_number ->> 'number', v_number ->> 'financial_year',
    (now() at time zone coalesce(v_settings.timezone, 'Asia/Kolkata'))::date,
    v_tax ->> 'doc_type', v_tax ->> 'supply', v_tax ->> 'place_of_supply', v_gstin, v_bill_to,
    jsonb_strip_nulls(jsonb_build_object(
      'legal_name', v_tenant.legal_name, 'display_name', v_tenant.display_name, 'pan', v_tenant.pan,
      'branch_name', v_branch.name, 'gstin', v_branch.gstin, 'state_code', v_branch.state_code,
      'address', coalesce(nullif(v_branch.address, '{}'::jsonb), nullif(v_tenant.address, '{}'::jsonb)),
      'phone', coalesce(v_branch.phone, v_tenant.phone), 'email', coalesce(v_branch.email::text, v_tenant.email::text))),
    v_settings.currency, v_tax ->> 'rounding',
    (v_tax ->> 'subtotal')::numeric, (v_tax ->> 'discount_total')::numeric,
    (v_tax ->> 'invoice_discount')::numeric, v_pct, v_approver,
    (v_tax ->> 'cgst_total')::numeric, (v_tax ->> 'sgst_total')::numeric, (v_tax ->> 'igst_total')::numeric,
    (v_tax ->> 'cess_total')::numeric, (v_tax ->> 'tax_total')::numeric, (v_tax ->> 'round_off')::numeric,
    (v_tax ->> 'grand_total')::numeric,
    case when (v_tax ->> 'grand_total')::numeric = 0 then 'paid' else 'unpaid' end,
    nullif(btrim(p_data ->> 'notes'), ''), v_key, v_user, v_user
  )
  returning id into v_id;

  if v_approval.id is not null then
    update public.discount_approval_codes set used_at = now(), used_by = v_user, invoice_id = v_id
    where id = v_approval.id;
  end if;

  insert into public.invoice_items (
    tenant_id, invoice_id, position, item_type, item_id, package_id, description, hsn_sac, staff_id, qty,
    unit_price, gross, discount, taxable_value, tax_rate_id, tax_rate, cess_rate, price_includes_tax,
    cgst, sgst, igst, cess, line_total
  )
  select p_tenant_id, v_id, m.o, m.e ->> 'item_type', (m.e ->> 'item_id')::uuid,
         (m.e ->> 'package_id')::uuid, m.e ->> 'description',
         m.e ->> 'hsn_sac', (m.e ->> 'staff_id')::uuid, (t.e ->> 'qty')::numeric,
         (t.e ->> 'unit_price')::numeric, (t.e ->> 'gross')::numeric, (t.e ->> 'discount')::numeric,
         (t.e ->> 'taxable')::numeric, (t.e ->> 'tax_rate_id')::uuid, (t.e ->> 'rate')::numeric,
         (t.e ->> 'cess_rate')::numeric, (t.e ->> 'price_includes_tax')::boolean,
         (t.e ->> 'cgst')::numeric, (t.e ->> 'sgst')::numeric, (t.e ->> 'igst')::numeric,
         (t.e ->> 'cess')::numeric, (t.e ->> 'total')::numeric
  from jsonb_array_elements(v_meta) with ordinality as m (e, o)
  join jsonb_array_elements(v_tax -> 'lines') with ordinality as t (e, o) on t.o = m.o;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'invoice.created', 'invoice', v_id::text,
    jsonb_build_object('invoice_number', v_number ->> 'number', 'branch_id', v_branch_id,
      'customer_id', v_customer.id, 'grand_total', v_tax -> 'grand_total', 'lines', jsonb_array_length(v_meta),
      'discount_percent', v_pct, 'discount_approved_by', v_approver,
      'approval_code_id', v_approval.id));
  return v_id;
end;
$$;

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.create_package(uuid, jsonb) from public, anon;
revoke all on function public.update_package(uuid, jsonb) from public, anon;
revoke all on function public.delete_package(uuid) from public, anon;
grant execute on function public.create_package(uuid, jsonb) to authenticated;
grant execute on function public.update_package(uuid, jsonb) to authenticated;
grant execute on function public.delete_package(uuid) to authenticated;
