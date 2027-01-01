-- Task 13.1: the product catalogue (FR-CORE-04, FR-INV-01).
--
-- One catalogue for Inventory and, later, the online store (§25 D2). It lives
-- in Core, like customers and services:
--   product_categories  categories, with one level of subcategories (parent_id)
--   products            what is sold: name, brand, unit (GST UQC), HSN code, tax
--   product_variants    what is stocked and priced: SKU, barcode, prices,
--                       reorder level. Every product has at least one variant;
--                       a simple product has exactly one, with no options.
-- Images are files of the product (purpose product_image, the Task 6.11 uploads).
-- Stock (warehouses, stock_balances, stock_move) comes in the next tasks, and
-- slugs and online visibility with the online store (Phase 14).
--
-- Reads go through RLS (core.product.view). Writes go through the functions
-- below. They check the permission and all branches (the catalogue belongs to
-- the whole business) and the plan's products limit, and they audit.

-- ── public.product_categories ──────────────────────────────────────────────
create table public.product_categories (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants (id) on delete restrict,
  -- A subcategory's category. One level only: a category with a parent has no
  -- subcategories of its own.
  parent_id  uuid,
  name       text not null,
  -- Display order among its siblings (then name).
  sort       integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  deleted_at timestamptz,

  constraint product_categories_tenant_id_id_key unique (tenant_id, id),
  constraint product_categories_parent_fkey foreign key (tenant_id, parent_id)
    references public.product_categories (tenant_id, id) on delete restrict,
  constraint product_categories_not_own_parent check (parent_id <> id),
  constraint product_categories_name_length check (char_length(btrim(name)) between 1 and 60),
  constraint product_categories_sort_range check (sort between 0 and 10000)
);

create unique index product_categories_name_key on public.product_categories (
  tenant_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name)
) where deleted_at is null;
create index product_categories_parent_idx on public.product_categories (tenant_id, parent_id)
  where parent_id is not null and deleted_at is null;

comment on table public.product_categories is
  'Groups of products, with one level of subcategories (FR-INV-01). Soft delete.';

-- ── public.products ────────────────────────────────────────────────────────
create table public.products (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete restrict,
  -- A category or a subcategory.
  category_id        uuid,
  name               text not null,
  brand              text,
  description        text,
  -- GST unit quantity code (UQC), as the HSN summary of the returns uses.
  unit               text not null default 'PCS',
  -- Harmonised System of Nomenclature code, printed on invoices.
  hsn_code           text,
  tax_rate_id        uuid,
  -- null: the business default (tenant_settings.tax_mode).
  price_includes_tax boolean,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  created_by         uuid references auth.users (id) on delete set null,
  updated_by         uuid references auth.users (id) on delete set null,
  deleted_at         timestamptz,

  constraint products_tenant_id_id_key unique (tenant_id, id),
  constraint products_category_fkey foreign key (tenant_id, category_id)
    references public.product_categories (tenant_id, id) on delete restrict,
  constraint products_tax_rate_fkey foreign key (tenant_id, tax_rate_id)
    references public.tax_rates (tenant_id, id) on delete restrict,
  constraint products_name_length check (char_length(btrim(name)) between 1 and 120),
  constraint products_brand_length check (brand is null or char_length(btrim(brand)) between 1 and 60),
  constraint products_description_length check (description is null or char_length(description) <= 2000),
  constraint products_unit_check check (unit in (
    'BAG', 'BOX', 'BTL', 'CAN', 'CMS', 'CTN', 'DOZ', 'GMS', 'KGS', 'LTR', 'MLT', 'MTR', 'NOS', 'OTH',
    'PAC', 'PCS', 'PRS', 'ROL', 'SET', 'SQF', 'SQM', 'TUB', 'UNT')),
  constraint products_hsn_code_format check (hsn_code is null or hsn_code ~ '^[0-9]{4,8}$')
);

-- The same name is fine for different brands.
create unique index products_name_key on public.products (
  tenant_id, lower(name), lower(coalesce(brand, ''))
) where deleted_at is null;
create index products_category_idx on public.products (tenant_id, category_id) where deleted_at is null;
create index products_tax_rate_idx on public.products (tenant_id, tax_rate_id) where tax_rate_id is not null;
create index products_name_trgm_idx on public.products
  using gin (name extensions.gin_trgm_ops) where deleted_at is null;

comment on table public.products is
  'The product catalogue shared by Inventory and the online store (FR-CORE-04, FR-INV-01). Soft delete.';

-- ── public.product_variants ────────────────────────────────────────────────
create table public.product_variants (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id) on delete restrict,
  product_id     uuid not null,
  -- What sets it apart, e.g. {"Size": "M", "Colour": "Red"}. {} for a
  -- product's only variant.
  attributes     jsonb not null default '{}',
  sku            text not null,
  barcode        text,
  -- What it is usually bought for. Stock is valued at its real cost later (FR-INV-09).
  purchase_price numeric(12, 2),
  -- What it is sold for, with or without tax as the product says.
  selling_price  numeric(12, 2) not null,
  -- Maximum retail price printed on the pack (Legal Metrology).
  mrp            numeric(12, 2),
  -- The reorder level: at or below it, the variant is low on stock (FR-INV-10).
  min_stock      numeric(14, 3),
  -- How much to order then.
  reorder_qty    numeric(14, 3),
  -- Display order within the product.
  sort           integer not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid references auth.users (id) on delete set null,
  updated_by     uuid references auth.users (id) on delete set null,
  deleted_at     timestamptz,

  constraint product_variants_tenant_id_id_key unique (tenant_id, id),
  constraint product_variants_product_fkey foreign key (tenant_id, product_id)
    references public.products (tenant_id, id) on delete restrict,
  constraint product_variants_attributes_object check (jsonb_typeof(attributes) = 'object'),
  constraint product_variants_sku_format check (sku ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$'),
  constraint product_variants_barcode_format check (barcode is null or barcode ~ '^[A-Za-z0-9._/-]{4,48}$'),
  constraint product_variants_price_range check (
    selling_price between 0 and 10000000
    and (purchase_price is null or purchase_price between 0 and 10000000)
    and (mrp is null or mrp between 0 and 10000000)
  ),
  -- Never sold above the MRP.
  constraint product_variants_mrp_check check (mrp is null or selling_price <= mrp),
  constraint product_variants_stock_range check (
    (min_stock is null or min_stock between 0 and 1000000000)
    and (reorder_qty is null or reorder_qty between 0 and 1000000000)
  ),
  constraint product_variants_sort_range check (sort between 0 and 10000)
);

create unique index product_variants_sku_key on public.product_variants (tenant_id, lower(sku))
  where deleted_at is null;
create unique index product_variants_barcode_key on public.product_variants (tenant_id, barcode)
  where barcode is not null and deleted_at is null;
-- Two variants of a product never have the same options.
create unique index product_variants_attributes_key on public.product_variants (product_id, attributes)
  where deleted_at is null;
create index product_variants_product_idx on public.product_variants (tenant_id, product_id)
  where deleted_at is null;

comment on table public.product_variants is
  'What is stocked and priced: SKU, barcode, prices and reorder level per product option (FR-INV-01). Soft delete.';

create trigger set_updated_at before update on public.product_categories
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.products
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.product_variants
  for each row execute function app_private.set_updated_at();

-- ── Access ─────────────────────────────────────────────────────────────────
alter table public.product_categories enable row level security;
alter table public.products enable row level security;
alter table public.product_variants enable row level security;

revoke all on public.product_categories, public.products, public.product_variants from public, anon, authenticated;
grant select on public.product_categories, public.products, public.product_variants to authenticated;
grant select, insert, update, delete
  on public.product_categories, public.products, public.product_variants to service_role;

create policy product_categories_select_permitted on public.product_categories
  for select to authenticated
  using (deleted_at is null
         and tenant_id in (select app_private.tenant_ids_with_permission('core.product.view')));
create policy products_select_permitted on public.products
  for select to authenticated
  using (deleted_at is null
         and tenant_id in (select app_private.tenant_ids_with_permission('core.product.view')));
create policy product_variants_select_permitted on public.product_variants
  for select to authenticated
  using (deleted_at is null
         and tenant_id in (select app_private.tenant_ids_with_permission('core.product.view')));

-- A member with an authenticator reaches nothing on a password alone (Task 11.9).
create policy mfa_verified on public.product_categories as restrictive for all to authenticated
  using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()));
create policy mfa_verified on public.products as restrictive for all to authenticated
  using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()));
create policy mfa_verified on public.product_variants as restrictive for all to authenticated
  using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()));

-- ── Helpers ────────────────────────────────────────────────────────────────
-- jsonb number or numeric string → a quantity (3 decimals); null for null / blank.
create or replace function app_private.json_quantity(p_value jsonb)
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
    raise exception 'expected a quantity' using errcode = '22023';
  end if;
  return round((p_value #>> '{}')::numeric, 3);
end;
$$;

revoke all on function app_private.json_quantity(jsonb) from public;

-- A live category (or subcategory) of the business from jsonb; null for null / blank.
create or replace function app_private.product_category_of(p_tenant_id uuid, p_value jsonb)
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
  v_id := app_private.json_uuid(p_value);
  if v_id is null or not exists (select 1 from public.product_categories
                                 where tenant_id = p_tenant_id and id = v_id and deleted_at is null) then
    raise exception 'choose a category of this business' using errcode = '22023';
  end if;
  return v_id;
end;
$$;

revoke all on function app_private.product_category_of(uuid, jsonb) from public;

-- A variant's options: up to 3, each a name (1–30 characters) and a value
-- (1–40), trimmed. {} for null.
create or replace function app_private.variant_attributes_of(p_value jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_out jsonb := '{}';
  v_key text;
  v_val jsonb;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return v_out;
  end if;
  if jsonb_typeof(p_value) <> 'object' then
    raise exception 'variant options are names and values, e.g. Size: M' using errcode = '22023';
  end if;
  for v_key, v_val in select * from jsonb_each(p_value) loop
    if jsonb_typeof(v_val) <> 'string' then
      raise exception 'each variant option needs a value, e.g. Size: M' using errcode = '22023';
    end if;
    if char_length(btrim(v_key)) not between 1 and 30 then
      raise exception 'option names are 1 to 30 characters' using errcode = '22023';
    end if;
    if char_length(btrim(v_val #>> '{}')) not between 1 and 40 then
      raise exception 'option values are 1 to 40 characters' using errcode = '22023';
    end if;
    if v_out ? btrim(v_key) then
      raise exception 'each option name only once' using errcode = '22023';
    end if;
    v_out := v_out || jsonb_build_object(btrim(v_key), btrim(v_val #>> '{}'));
  end loop;
  if (select count(*) from jsonb_object_keys(v_out)) > 3 then
    raise exception 'use up to 3 options per variant' using errcode = '22023';
  end if;
  return v_out;
end;
$$;

revoke all on function app_private.variant_attributes_of(jsonb) from public;

-- The next free SKU-00001 style code of the business. One at a time per
-- business (the tenant row is locked), so two writes can't pick the same one.
create or replace function app_private.next_product_sku(p_tenant_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n   bigint;
  v_sku text;
begin
  perform 1 from public.tenants where id = p_tenant_id for update;
  select count(*) + 1 into v_n from public.product_variants where tenant_id = p_tenant_id;
  loop
    v_sku := 'SKU-' || lpad(v_n::text, 5, '0');
    exit when not exists (select 1 from public.product_variants
                          where tenant_id = p_tenant_id and lower(sku) = lower(v_sku) and deleted_at is null);
    v_n := v_n + 1;
  end loop;
  return v_sku;
end;
$$;

revoke all on function app_private.next_product_sku(uuid) from public;

-- Writes one variant: inserts when p_variant_id is null, else changes the keys
-- given (PATCH). p_data: attributes, sku (blank: the next free one), barcode,
-- purchase_price, selling_price, mrp, min_stock, reorder_qty, sort.
create or replace function app_private.write_product_variant(
  p_tenant_id uuid, p_product_id uuid, p_variant_id uuid, p_data jsonb
)
returns public.product_variants
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := (select auth.uid());
  v_row   public.product_variants%rowtype;
  v_attrs jsonb;
begin
  perform app_private.reject_unknown_keys(p_data, array[
    'attributes', 'sku', 'barcode', 'purchase_price', 'selling_price', 'mrp', 'min_stock', 'reorder_qty', 'sort']);

  -- Next to other variants, each needs options (before the unique index says
  -- two have the same ones).
  if p_variant_id is null or p_data ? 'attributes' then
    v_attrs := app_private.variant_attributes_of(p_data -> 'attributes');
    if exists (select 1 from public.product_variants v
               where v.product_id = p_product_id and v.deleted_at is null
                 and v.id is distinct from p_variant_id
                 and (v_attrs = '{}' or v.attributes = '{}')) then
      raise exception 'give each variant its options, e.g. Size: M' using errcode = '22023';
    end if;
  end if;

  if p_variant_id is null then
    if app_private.json_money(p_data -> 'selling_price') is null then
      raise exception 'enter the selling price' using errcode = '22023';
    end if;
    insert into public.product_variants (
      tenant_id, product_id, attributes, sku, barcode, purchase_price, selling_price, mrp, min_stock,
      reorder_qty, sort, created_by, updated_by
    ) values (
      p_tenant_id,
      p_product_id,
      v_attrs,
      coalesce(nullif(btrim(p_data ->> 'sku'), ''), app_private.next_product_sku(p_tenant_id)),
      nullif(btrim(p_data ->> 'barcode'), ''),
      app_private.json_money(p_data -> 'purchase_price'),
      app_private.json_money(p_data -> 'selling_price'),
      app_private.json_money(p_data -> 'mrp'),
      app_private.json_quantity(p_data -> 'min_stock'),
      app_private.json_quantity(p_data -> 'reorder_qty'),
      coalesce((p_data ->> 'sort')::integer,
               (select max(v.sort) + 1 from public.product_variants v
                where v.product_id = p_product_id and v.deleted_at is null),
               0),
      v_user,
      v_user
    )
    returning * into v_row;
    return v_row;
  end if;

  if p_data ? 'selling_price' and app_private.json_money(p_data -> 'selling_price') is null then
    raise exception 'enter the selling price' using errcode = '22023';
  end if;
  update public.product_variants v set
    attributes     = case when p_data ? 'attributes' then v_attrs else v.attributes end,
    sku            = case when p_data ? 'sku'
                       then coalesce(nullif(btrim(p_data ->> 'sku'), ''), v.sku) else v.sku end,
    barcode        = case when p_data ? 'barcode' then nullif(btrim(p_data ->> 'barcode'), '') else v.barcode end,
    purchase_price = case when p_data ? 'purchase_price'
                       then app_private.json_money(p_data -> 'purchase_price') else v.purchase_price end,
    selling_price  = case when p_data ? 'selling_price'
                       then app_private.json_money(p_data -> 'selling_price') else v.selling_price end,
    mrp            = case when p_data ? 'mrp' then app_private.json_money(p_data -> 'mrp') else v.mrp end,
    min_stock      = case when p_data ? 'min_stock'
                       then app_private.json_quantity(p_data -> 'min_stock') else v.min_stock end,
    reorder_qty    = case when p_data ? 'reorder_qty'
                       then app_private.json_quantity(p_data -> 'reorder_qty') else v.reorder_qty end,
    sort           = case when p_data ? 'sort' then (p_data ->> 'sort')::integer else v.sort end,
    updated_by     = v_user
  where v.id = p_variant_id
  returning * into v_row;
  return v_row;
end;
$$;

revoke all on function app_private.write_product_variant(uuid, uuid, uuid, jsonb) from public;

-- After a change to a product's variants: at least one; with more than one,
-- each has options, and the same option names (Size, Colour, …).
create or replace function app_private.check_product_variants(p_product_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_names integer;
begin
  select count(*), count(distinct n.names) into v_count, v_names
  from public.product_variants v
  cross join lateral (
    select coalesce(string_agg(k, ',' order by k), '') as names from jsonb_object_keys(v.attributes) k
  ) n
  where v.product_id = p_product_id and v.deleted_at is null;
  if v_count = 0 then
    raise exception 'a product needs at least one variant' using errcode = '22023';
  end if;
  if v_count > 100 then
    raise exception 'a product has at most 100 variants' using errcode = '22023';
  end if;
  if v_count > 1 and exists (select 1 from public.product_variants v
                             where v.product_id = p_product_id and v.deleted_at is null and v.attributes = '{}') then
    raise exception 'give each variant its options, e.g. Size: M' using errcode = '22023';
  end if;
  if v_names > 1 then
    raise exception 'give every variant the same option names, e.g. Size and Colour' using errcode = '22023';
  end if;
end;
$$;

revoke all on function app_private.check_product_variants(uuid) from public;

-- ── Categories ─────────────────────────────────────────────────────────────
-- A top-level category of the business, to be a parent; null for null / blank.
create or replace function app_private.product_parent_category_of(p_tenant_id uuid, p_value jsonb)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id     uuid := app_private.product_category_of(p_tenant_id, p_value);
  v_parent uuid;
begin
  if v_id is null then
    return null;
  end if;
  select parent_id into v_parent from public.product_categories where id = v_id;
  if v_parent is not null then
    raise exception 'a subcategory can''t have subcategories' using errcode = '22023';
  end if;
  return v_id;
end;
$$;

revoke all on function app_private.product_parent_category_of(uuid, jsonb) from public;

-- p_data: name, parent_id (a top-level category: this is then a subcategory).
-- Added last among its siblings.
create or replace function public.create_product_category(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_parent uuid;
  v_row    public.product_categories%rowtype;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'core.product.create');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.reject_unknown_keys(p_data, array['name', 'parent_id']);
  v_parent := app_private.product_parent_category_of(p_tenant_id, p_data -> 'parent_id');

  insert into public.product_categories (tenant_id, parent_id, name, sort, created_by, updated_by)
  values (
    p_tenant_id, v_parent, btrim(coalesce(p_data ->> 'name', '')),
    coalesce((select max(sort) + 1 from public.product_categories
              where tenant_id = p_tenant_id and parent_id is not distinct from v_parent and deleted_at is null), 0),
    v_user, v_user)
  returning * into v_row;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'product_category.created',
    'product_category', v_row.id::text, jsonb_build_object('after', to_jsonb(v_row)));
  return v_row.id;
end;
$$;

-- p_changes: name, sort, parent_id (null: a top-level category). A category
-- with subcategories stays top-level.
create or replace function public.update_product_category(p_category_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.product_categories%rowtype;
  v_after  public.product_categories%rowtype;
  v_parent uuid;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.product_categories
  where id = p_category_id and deleted_at is null for update;
  if not found then
    raise exception 'category not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'core.product.update');
  perform app_private.require_active_tenant(v_before.tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array['name', 'sort', 'parent_id']);

  v_parent := v_before.parent_id;
  if p_changes ? 'parent_id' then
    v_parent := app_private.product_parent_category_of(v_before.tenant_id, p_changes -> 'parent_id');
    if v_parent = p_category_id then
      raise exception 'a category can''t be its own subcategory' using errcode = '22023';
    end if;
    if v_parent is not null and exists (
      select 1 from public.product_categories
      where tenant_id = v_before.tenant_id and parent_id = p_category_id and deleted_at is null
    ) then
      raise exception 'a category with subcategories can''t be a subcategory' using errcode = '22023';
    end if;
  end if;

  update public.product_categories c set
    name       = case when p_changes ? 'name' then btrim(coalesce(p_changes ->> 'name', '')) else c.name end,
    sort       = case when p_changes ? 'sort' then (p_changes ->> 'sort')::integer else c.sort end,
    parent_id  = v_parent,
    updated_by = v_user
  where c.id = p_category_id
  returning * into v_after;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'product_category.updated',
    'product_category', p_category_id::text,
    jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
end;
$$;

-- Its subcategories go too. Their products, and its own, become uncategorised.
create or replace function public.delete_product_category(p_category_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.product_categories%rowtype;
  v_ids    uuid[];
  v_moved  integer;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.product_categories
  where id = p_category_id and deleted_at is null for update;
  if not found then
    raise exception 'category not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'core.product.delete');
  perform app_private.require_active_tenant(v_before.tenant_id);

  v_ids := array(select id from public.product_categories
                 where tenant_id = v_before.tenant_id and deleted_at is null
                   and (id = p_category_id or parent_id = p_category_id));
  update public.products set category_id = null, updated_by = v_user
  where tenant_id = v_before.tenant_id and category_id = any (v_ids);
  get diagnostics v_moved = row_count;
  update public.product_categories set deleted_at = now(), updated_by = v_user
  where tenant_id = v_before.tenant_id and id = any (v_ids);

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'product_category.deleted',
    'product_category', p_category_id::text,
    jsonb_build_object('before', to_jsonb(v_before), 'subcategories', cardinality(v_ids) - 1,
                       'products_uncategorised', v_moved));
end;
$$;

-- ── Products ───────────────────────────────────────────────────────────────
-- p_data: name, category_id, brand, description, unit, hsn_code, tax_rate_id,
-- price_includes_tax, variants (1 to 100, as write_product_variant takes them).
create or replace function public.create_product(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_used    bigint;
  v_row     public.products%rowtype;
  v_entry   jsonb;
  v_variants jsonb := '[]';
begin
  perform app_private.require_branch_permission(p_tenant_id, 'core.product.create');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.reject_unknown_keys(p_data, array[
    'name', 'category_id', 'brand', 'description', 'unit', 'hsn_code', 'tax_rate_id', 'price_includes_tax',
    'variants']);
  if jsonb_typeof(p_data -> 'variants') is distinct from 'array' or jsonb_array_length(p_data -> 'variants') = 0 then
    raise exception 'a product needs at least one variant' using errcode = '22023';
  end if;
  if jsonb_array_length(p_data -> 'variants') > 100 then
    raise exception 'a product has at most 100 variants' using errcode = '22023';
  end if;

  -- One create at a time per business, so the limit holds.
  perform 1 from public.tenants where id = p_tenant_id for update;
  select count(*) into v_used from public.products where tenant_id = p_tenant_id and deleted_at is null;
  perform app_private.check_gauge_limit(p_tenant_id, 'products', v_used);

  insert into public.products (
    tenant_id, category_id, name, brand, description, unit, hsn_code, tax_rate_id, price_includes_tax,
    created_by, updated_by
  ) values (
    p_tenant_id,
    app_private.product_category_of(p_tenant_id, p_data -> 'category_id'),
    btrim(coalesce(p_data ->> 'name', '')),
    nullif(btrim(p_data ->> 'brand'), ''),
    nullif(btrim(p_data ->> 'description'), ''),
    coalesce(nullif(upper(btrim(p_data ->> 'unit')), ''), 'PCS'),
    nullif(btrim(p_data ->> 'hsn_code'), ''),
    app_private.tax_rate_of(p_tenant_id, p_data -> 'tax_rate_id'),
    (p_data ->> 'price_includes_tax')::boolean,
    v_user,
    v_user
  )
  returning * into v_row;

  for v_entry in select * from jsonb_array_elements(p_data -> 'variants') loop
    v_variants := v_variants || to_jsonb(app_private.write_product_variant(p_tenant_id, v_row.id, null, v_entry));
  end loop;
  perform app_private.check_product_variants(v_row.id);

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'product.created', 'product',
    v_row.id::text, jsonb_build_object('after', to_jsonb(v_row), 'variants', v_variants));
  return v_row.id;
end;
$$;

-- p_changes: any of create_product's keys but variants (the variant functions
-- change those).
create or replace function public.update_product(p_product_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.products%rowtype;
  v_after  public.products%rowtype;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.products where id = p_product_id and deleted_at is null for update;
  if not found then
    raise exception 'product not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'core.product.update');
  perform app_private.require_active_tenant(v_before.tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array[
    'name', 'category_id', 'brand', 'description', 'unit', 'hsn_code', 'tax_rate_id', 'price_includes_tax']);

  update public.products p set
    category_id        = case when p_changes ? 'category_id'
                           then app_private.product_category_of(p.tenant_id, p_changes -> 'category_id')
                           else p.category_id end,
    name               = case when p_changes ? 'name'
                           then btrim(coalesce(p_changes ->> 'name', '')) else p.name end,
    brand              = case when p_changes ? 'brand' then nullif(btrim(p_changes ->> 'brand'), '') else p.brand end,
    description        = case when p_changes ? 'description'
                           then nullif(btrim(p_changes ->> 'description'), '') else p.description end,
    unit               = case when p_changes ? 'unit'
                           then coalesce(nullif(upper(btrim(p_changes ->> 'unit')), ''), 'PCS') else p.unit end,
    hsn_code           = case when p_changes ? 'hsn_code'
                           then nullif(btrim(p_changes ->> 'hsn_code'), '') else p.hsn_code end,
    tax_rate_id        = case when p_changes ? 'tax_rate_id'
                           then app_private.tax_rate_of(p.tenant_id, p_changes -> 'tax_rate_id')
                           else p.tax_rate_id end,
    price_includes_tax = case when p_changes ? 'price_includes_tax'
                           then (p_changes ->> 'price_includes_tax')::boolean else p.price_includes_tax end,
    updated_by         = v_user
  where p.id = p_product_id
  returning * into v_after;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'product.updated', 'product',
    p_product_id::text, jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
end;
$$;

-- Removes the product and its variants from the catalogue.
create or replace function public.delete_product(p_product_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.products%rowtype;
  v_count  integer;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.products where id = p_product_id and deleted_at is null for update;
  if not found then
    raise exception 'product not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'core.product.delete');
  perform app_private.require_active_tenant(v_before.tenant_id);

  update public.product_variants set deleted_at = now(), updated_by = v_user
  where tenant_id = v_before.tenant_id and product_id = p_product_id and deleted_at is null;
  get diagnostics v_count = row_count;
  update public.products set deleted_at = now(), updated_by = v_user where id = p_product_id;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'product.deleted', 'product',
    p_product_id::text, jsonb_build_object('before', to_jsonb(v_before), 'variants', v_count));
end;
$$;

-- ── Variants ───────────────────────────────────────────────────────────────
-- Adding, changing or removing a variant changes the product (core.product.update).
create or replace function public.create_product_variant(p_product_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_product public.products%rowtype;
  v_row     public.product_variants%rowtype;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_product from public.products where id = p_product_id and deleted_at is null for update;
  if not found then
    raise exception 'product not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_product.tenant_id, 'core.product.update');
  perform app_private.require_active_tenant(v_product.tenant_id);

  v_row := app_private.write_product_variant(v_product.tenant_id, p_product_id, null, p_data);
  perform app_private.check_product_variants(p_product_id);

  perform app_private.record_audit(v_product.tenant_id, 'user', v_user, 'product_variant.created',
    'product_variant', v_row.id::text, jsonb_build_object('product_id', p_product_id, 'after', to_jsonb(v_row)));
  return v_row.id;
end;
$$;

create or replace function public.update_product_variant(p_variant_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.product_variants%rowtype;
  v_after  public.product_variants%rowtype;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.product_variants where id = p_variant_id and deleted_at is null;
  if not found then
    raise exception 'variant not found' using errcode = 'P0002';
  end if;
  -- The product first, then the variant, as everywhere else.
  perform 1 from public.products where id = v_before.product_id for update;
  perform 1 from public.product_variants where id = p_variant_id for update;
  perform app_private.require_branch_permission(v_before.tenant_id, 'core.product.update');
  perform app_private.require_active_tenant(v_before.tenant_id);

  v_after := app_private.write_product_variant(v_before.tenant_id, v_before.product_id, p_variant_id, p_changes);
  perform app_private.check_product_variants(v_before.product_id);

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'product_variant.updated',
    'product_variant', p_variant_id::text,
    jsonb_build_object('product_id', v_before.product_id, 'before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
end;
$$;

-- A product keeps at least one variant: remove the product instead.
create or replace function public.delete_product_variant(p_variant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.product_variants%rowtype;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.product_variants where id = p_variant_id and deleted_at is null;
  if not found then
    raise exception 'variant not found' using errcode = 'P0002';
  end if;
  perform 1 from public.products where id = v_before.product_id for update;
  perform 1 from public.product_variants where id = p_variant_id for update;
  perform app_private.require_branch_permission(v_before.tenant_id, 'core.product.update');
  perform app_private.require_active_tenant(v_before.tenant_id);

  if not exists (select 1 from public.product_variants
                 where product_id = v_before.product_id and id <> p_variant_id and deleted_at is null) then
    raise exception 'a product needs at least one variant; remove the product instead' using errcode = '22023';
  end if;
  update public.product_variants set deleted_at = now(), updated_by = v_user where id = p_variant_id;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'product_variant.deleted',
    'product_variant', p_variant_id::text,
    jsonb_build_object('product_id', v_before.product_id, 'before', to_jsonb(v_before)));
end;
$$;

revoke all on function public.create_product_category(uuid, jsonb) from public, anon;
revoke all on function public.update_product_category(uuid, jsonb) from public, anon;
revoke all on function public.delete_product_category(uuid) from public, anon;
revoke all on function public.create_product(uuid, jsonb) from public, anon;
revoke all on function public.update_product(uuid, jsonb) from public, anon;
revoke all on function public.delete_product(uuid) from public, anon;
revoke all on function public.create_product_variant(uuid, jsonb) from public, anon;
revoke all on function public.update_product_variant(uuid, jsonb) from public, anon;
revoke all on function public.delete_product_variant(uuid) from public, anon;
grant execute on function public.create_product_category(uuid, jsonb) to authenticated;
grant execute on function public.update_product_category(uuid, jsonb) to authenticated;
grant execute on function public.delete_product_category(uuid) to authenticated;
grant execute on function public.create_product(uuid, jsonb) to authenticated;
grant execute on function public.update_product(uuid, jsonb) to authenticated;
grant execute on function public.delete_product(uuid) to authenticated;
grant execute on function public.create_product_variant(uuid, jsonb) to authenticated;
grant execute on function public.update_product_variant(uuid, jsonb) to authenticated;
grant execute on function public.delete_product_variant(uuid) to authenticated;

-- ── Tax rates: one used by products stays active ───────────────────────────
-- As in 20261202120000_tax, counting products too (MZ018, detail
-- { services, products }).
create or replace function public.update_tax_rate(p_tax_rate_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_before   public.tax_rates%rowtype;
  v_after    public.tax_rates%rowtype;
  v_services integer;
  v_products integer;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.tax_rates where id = p_tax_rate_id for update;
  if not found then
    raise exception 'tax rate not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'business_admin.settings.update');
  perform app_private.require_active_tenant(v_before.tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array['name', 'is_active']);

  if p_changes ? 'is_active' and not coalesce((p_changes ->> 'is_active')::boolean, true) then
    select count(*) into v_services from public.services
    where tenant_id = v_before.tenant_id and tax_rate_id = p_tax_rate_id and deleted_at is null;
    select count(*) into v_products from public.products
    where tenant_id = v_before.tenant_id and tax_rate_id = p_tax_rate_id and deleted_at is null;
    if v_services + v_products > 0 then
      raise exception '% services and % products use this tax rate', v_services, v_products
        using errcode = 'MZ018',
              detail = json_build_object('services', v_services, 'products', v_products)::text;
    end if;
  end if;

  update public.tax_rates r set
    name       = case when p_changes ? 'name' then btrim(coalesce(p_changes ->> 'name', '')) else r.name end,
    is_active  = case when p_changes ? 'is_active'
                   then coalesce((p_changes ->> 'is_active')::boolean, true) else r.is_active end,
    updated_by = v_user
  where r.id = p_tax_rate_id
  returning * into v_after;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'tax_rate.updated', 'tax_rate',
    p_tax_rate_id::text, jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
end;
$$;

-- ── Usage: products count towards the plan ─────────────────────────────────
-- As in 20270115090000_custom_domains, with products (live ones, not variants).
create or replace function app_private.current_usage(p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with month as (
    select to_char(now() at time zone coalesce(
      (select s.timezone from public.tenant_settings s where s.tenant_id = p_tenant_id), 'Asia/Kolkata'),
      'YYYY-MM') as period
  )
  select coalesce(jsonb_object_agg(m.key, u.used), '{}'::jsonb)
  from platform.usage_metrics m
  cross join month
  cross join lateral (
    select case m.key
      when 'users' then (select count(*) from public.tenant_users tu
                         where tu.tenant_id = p_tenant_id and tu.status = 'active')
      when 'branches' then (select count(*) from public.tenant_branches b
                            where b.tenant_id = p_tenant_id and b.is_active)
      when 'active_modules' then (select count(*) from public.tenant_modules tm
                                  where tm.tenant_id = p_tenant_id and tm.is_enabled)
      when 'customers' then (select count(*) from public.customers c
                             where c.tenant_id = p_tenant_id and c.deleted_at is null)
      when 'products' then (select count(*) from public.products p
                            where p.tenant_id = p_tenant_id and p.deleted_at is null)
      when 'storage_bytes' then (select coalesce(sum(f.size_bytes), 0) from public.files f
                                 where f.tenant_id = p_tenant_id and f.deleted_at is null)
      when 'custom_domains' then (select count(*) from public.tenant_domains d
                                  where d.tenant_id = p_tenant_id and d.type = 'custom'
                                    and d.status <> 'removed')
      else (select uc.used from public.usage_counters uc
            where uc.tenant_id = p_tenant_id and uc.metric_key = m.key
              and uc.period = case when m.type = 'period' then month.period else 'all' end)
    end as used
  ) u
  where u.used is not null
$$;

-- Starting limits (Super Admin changes them under Plans): 200 on Starter, 2,000
-- on Growth, 10,000 on Professional; Enterprise unlimited. Soft limits at 80%,
-- as in 20261130063501_seed_plans.
insert into platform.plan_limits (plan_id, metric_key, soft_limit, hard_limit)
select p.id, 'products', floor(v.hard_limit * 0.8)::bigint, v.hard_limit
from (values ('starter', 200::bigint), ('growth', 2000), ('professional', 10000)) as v (plan_key, hard_limit)
join platform.plans p on p.key = v.plan_key
on conflict do nothing;

select app_private.recompute_entitlements_for_plan(p.id)
from platform.plans p
where p.key in ('starter', 'growth', 'professional');

-- ── Product images ─────────────────────────────────────────────────────────
-- As in 20261204090000_file_uploads, with product_image: PNG, JPEG or WebP up
-- to 5 MB, stored under {tenant}/core/products/{product}/.
create or replace function app_private.file_purpose_rules(p_purpose text)
returns table (
  entity_type text, module text, folder text, upload_permission text, view_permission text,
  mimes text[], max_bytes bigint, label text
)
language sql
immutable
set search_path = ''
as $$
  select r.entity_type, r.module, r.folder, r.upload_permission, r.view_permission,
         r.mimes, r.max_bytes, r.label
  from (values
    ('customer_document', 'customer', 'core', 'customers', 'core.customer.update', 'core.customer.view',
     array['application/pdf', 'image/png', 'image/jpeg', 'image/webp'], 10485760::bigint,  -- 10 MB
     'a PDF, PNG, JPEG or WebP file'),
    ('product_image', 'product', 'core', 'products', 'core.product.update', 'core.product.view',
     array['image/png', 'image/jpeg', 'image/webp'], 5242880::bigint,  -- 5 MB
     'a PNG, JPEG or WebP image')
  ) as r (purpose, entity_type, module, folder, upload_permission, view_permission, mimes, max_bytes, label)
  where r.purpose = p_purpose;
$$;

create or replace function app_private.file_entity_exists(p_tenant_id uuid, p_entity_type text, p_entity_id uuid)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_entity_type = 'customer' then
    return exists (select 1 from public.customers
                   where tenant_id = p_tenant_id and id = p_entity_id and deleted_at is null);
  end if;
  if p_entity_type = 'product' then
    return exists (select 1 from public.products
                   where tenant_id = p_tenant_id and id = p_entity_id and deleted_at is null);
  end if;
  return false;
end;
$$;

create or replace function app_private.readable_file_scopes()
returns table (tenant_id uuid, entity_type text)
language sql
stable
security definer
set search_path = ''
as $$
  select t, 'tenant_branding' from app_private.current_user_tenant_ids() t
  union all
  select t, 'customer' from app_private.tenant_ids_with_permission('core.customer.view') t
  union all
  select t, 'product' from app_private.tenant_ids_with_permission('core.product.view') t;
$$;

-- ── Data export and account deletion (Tasks 12.6, 12.7) ────────────────────
insert into app_private.data_export_tables (table_name, included, drop_columns, row_filter, note) values
  ('product_categories', true, '{}', null, 'product categories and subcategories'),
  ('products', true, '{}', null, 'products'),
  ('product_variants', true, '{}', null, 'product variants: SKU, barcode, prices, reorder levels');
