-- Task 13.5: purchase orders (FR-INV-05), in the Inventory module.
--
--   purchase_orders       what the business orders from a supplier, for a
--                         warehouse (so a branch): numbered per branch (PO/…),
--                         draft → approved → partially received → received,
--                         or cancelled. Totals with the GST estimate.
--   purchase_order_items  its lines: item, quantity, cost each (before GST),
--                         the GST rate, and how much has been received (goods
--                         receipts, the next task).
--
-- GST is an estimate from the supplier: a supplier without a GSTIN charges
-- none; one in the branch's state charges CGST + SGST, one in another state
-- IGST. The supplier's bill (supplier invoices, later) records what it
-- actually charged.
--
-- Who: inventory.purchase_order.* for the warehouse's branch, with the
-- Inventory module. Drafts are changed with update, approved with approve
-- (the Owner, Business Admin and Accountant), cancelled with delete. Reads go
-- through RLS in the caller's branches; writes only through the functions
-- below, which audit (purchase_order.*).

-- ── Numbering: purchase orders get their own series ───────────────────────
create or replace function app_private.document_types()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['invoice', 'credit_note', 'receipt', 'purchase_order'] $$;

alter table public.document_series drop constraint document_series_doc_type_check;
alter table public.document_series add constraint document_series_doc_type_check
  check (doc_type in ('invoice', 'credit_note', 'receipt', 'purchase_order'));

-- As in 20261202130000, with PO/ for purchase orders.
create or replace function app_private.ensure_document_series(p_tenant_id uuid, p_doc_type text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch    record;
  v_settings  public.tenant_settings%rowtype;
  v_base      text;
  v_core      text;
  v_candidate text;
  v_n         integer;
  v_reset     boolean;
begin
  if p_doc_type is null or p_doc_type <> all (app_private.document_types()) then
    raise exception 'unknown document type: %', p_doc_type using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.tenant_branches b
    where b.tenant_id = p_tenant_id and b.is_active
      and not exists (select 1 from public.document_series s
                      where s.tenant_id = b.tenant_id and s.branch_id = b.id and s.doc_type = p_doc_type)
  ) then
    return;
  end if;

  -- One default-maker at a time per business, so candidates don't collide.
  perform 1 from public.tenants where id = p_tenant_id for update;
  select * into v_settings from public.tenant_settings where tenant_id = p_tenant_id;

  v_base := case p_doc_type
    when 'invoice' then coalesce(nullif(v_settings.invoice_settings ->> 'prefix', ''), 'INV')
    when 'credit_note' then 'CN'
    when 'purchase_order' then 'PO'
    else 'RCT'
  end;
  v_core := rtrim(v_base, '/-');
  if v_base !~ '[/-]$' then
    v_base := v_base || '/';
  end if;
  v_reset := case when p_doc_type = 'invoice'
                  then coalesce((v_settings.invoice_settings ->> 'reset_yearly')::boolean, true)
                  else true end;

  for v_branch in
    select b.id from public.tenant_branches b
    where b.tenant_id = p_tenant_id and b.is_active
      and not exists (select 1 from public.document_series s
                      where s.tenant_id = b.tenant_id and s.branch_id = b.id and s.doc_type = p_doc_type)
    order by b.is_default desc, b.created_at, b.id
  loop
    v_n := 1;
    loop
      v_candidate := case when v_n = 1 then v_base
                          else left(v_core, 10 - char_length(v_n::text)) || v_n::text || '/' end;
      exit when not exists (select 1 from public.document_series s
                            where s.tenant_id = p_tenant_id and s.doc_type = p_doc_type
                              and s.prefix = v_candidate);
      v_n := v_n + 1;
    end loop;

    insert into public.document_series (tenant_id, branch_id, doc_type, prefix, include_fy, padding, reset_yearly)
    values (p_tenant_id, v_branch.id, p_doc_type, v_candidate,
            -- The year only when it still fits with 4 digits.
            char_length(v_candidate) <= 6, 4, v_reset);
  end loop;
end;
$$;
revoke all on function app_private.ensure_document_series(uuid, text) from public;

-- ── public.purchase_orders ─────────────────────────────────────────────────
create table public.purchase_orders (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id) on delete restrict,
  -- The warehouse's branch: who sees it, and whose series numbers it.
  branch_id      uuid not null,
  -- Where the goods are delivered.
  warehouse_id   uuid not null,
  supplier_id    uuid not null,
  po_number      text not null,
  financial_year text not null,
  status         text not null default 'draft',
  order_date     date not null,
  expected_date  date,
  -- GST estimate: intra (CGST + SGST), inter (IGST), null (the supplier has no GSTIN).
  supply         text,
  subtotal       numeric(14,2) not null default 0,
  cgst_total     numeric(14,2) not null default 0,
  sgst_total     numeric(14,2) not null default 0,
  igst_total     numeric(14,2) not null default 0,
  cess_total     numeric(14,2) not null default 0,
  tax_total      numeric(14,2) not null default 0,
  total          numeric(14,2) not null default 0,
  notes          text,
  approved_at    timestamptz,
  approved_by    uuid references auth.users (id) on delete set null,
  cancelled_at   timestamptz,
  cancelled_by   uuid references auth.users (id) on delete set null,
  cancel_reason  text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid references auth.users (id) on delete set null,
  updated_by     uuid references auth.users (id) on delete set null,

  constraint purchase_orders_tenant_id_id_key unique (tenant_id, id),
  constraint purchase_orders_number_key unique (tenant_id, branch_id, financial_year, po_number),
  constraint purchase_orders_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete restrict,
  constraint purchase_orders_warehouse_fkey foreign key (tenant_id, warehouse_id)
    references public.warehouses (tenant_id, id) on delete restrict,
  constraint purchase_orders_supplier_fkey foreign key (tenant_id, supplier_id)
    references public.suppliers (tenant_id, id) on delete restrict,
  constraint purchase_orders_status_check check (
    status in ('draft', 'approved', 'partially_received', 'received', 'cancelled')),
  constraint purchase_orders_supply_check check (supply is null or supply in ('intra', 'inter')),
  constraint purchase_orders_dates check (expected_date is null or expected_date >= order_date),
  constraint purchase_orders_totals check (
    subtotal >= 0 and cgst_total >= 0 and sgst_total >= 0 and igst_total >= 0 and cess_total >= 0
    and tax_total = cgst_total + sgst_total + igst_total + cess_total
    and total = subtotal + tax_total),
  constraint purchase_orders_notes_length check (notes is null or char_length(notes) <= 2000),
  constraint purchase_orders_cancel_reason_length check (cancel_reason is null or char_length(cancel_reason) <= 500),
  constraint purchase_orders_approved check (
    (status = 'draft') = (approved_at is null) or status = 'cancelled'),
  constraint purchase_orders_cancelled check ((status = 'cancelled') = (cancelled_at is not null))
);

create index purchase_orders_branch_idx on public.purchase_orders (tenant_id, branch_id, order_date desc);
create index purchase_orders_warehouse_idx on public.purchase_orders (tenant_id, warehouse_id);
create index purchase_orders_supplier_idx on public.purchase_orders (tenant_id, supplier_id, order_date desc);

comment on table public.purchase_orders is
  'Orders to suppliers (FR-INV-05), per warehouse and branch. Written only by the purchase order functions.';

-- ── public.purchase_order_items ────────────────────────────────────────────
create table public.purchase_order_items (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null,
  purchase_order_id uuid not null,
  variant_id        uuid not null,
  sort              smallint not null,
  quantity          numeric(14,3) not null,
  -- Goods receipts (the next task) add to it.
  qty_received      numeric(14,3) not null default 0,
  -- Before GST.
  unit_cost         numeric(14,2) not null,
  tax_rate_id       uuid,
  -- The rate when ordered (0 when the supplier charges no GST).
  tax_rate          numeric(5,2) not null default 0,
  cess_rate         numeric(5,2) not null default 0,
  -- quantity × unit_cost
  amount            numeric(14,2) not null,
  tax_amount        numeric(14,2) not null default 0,
  total             numeric(14,2) not null,

  constraint purchase_order_items_tenant_id_id_key unique (tenant_id, id),
  constraint purchase_order_items_variant_key unique (tenant_id, purchase_order_id, variant_id),
  constraint purchase_order_items_order_fkey foreign key (tenant_id, purchase_order_id)
    references public.purchase_orders (tenant_id, id) on delete cascade,
  constraint purchase_order_items_variant_fkey foreign key (tenant_id, variant_id)
    references public.product_variants (tenant_id, id) on delete restrict,
  constraint purchase_order_items_tax_rate_fkey foreign key (tenant_id, tax_rate_id)
    references public.tax_rates (tenant_id, id) on delete restrict,
  constraint purchase_order_items_quantity_range check (quantity > 0 and quantity <= 1000000000),
  constraint purchase_order_items_received_range check (qty_received >= 0),
  constraint purchase_order_items_cost_range check (unit_cost between 0 and 10000000),
  constraint purchase_order_items_rates check (tax_rate between 0 and 100 and cess_rate between 0 and 100),
  constraint purchase_order_items_amounts check (
    amount >= 0 and tax_amount >= 0 and total = amount + tax_amount)
);

create index purchase_order_items_variant_idx on public.purchase_order_items (tenant_id, variant_id);
create index purchase_order_items_tax_rate_idx on public.purchase_order_items (tenant_id, tax_rate_id)
  where tax_rate_id is not null;

comment on table public.purchase_order_items is
  'Purchase order lines: item, quantity, cost before GST, GST rate, quantity received.';

create trigger set_updated_at before update on public.purchase_orders
  for each row execute function app_private.set_updated_at();

grant select on public.purchase_orders, public.purchase_order_items to authenticated;
grant all on public.purchase_orders, public.purchase_order_items to service_role;
alter table public.purchase_orders enable row level security;
alter table public.purchase_order_items enable row level security;

create policy purchase_orders_select_permitted on public.purchase_orders
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('inventory.purchase_order.view'))
         and branch_id in (select app_private.branch_ids_with_permission('inventory.purchase_order.view')));
create policy purchase_order_items_select_with_order on public.purchase_order_items
  for select to authenticated
  using (exists (
    select 1 from public.purchase_orders po
    where po.tenant_id = purchase_order_items.tenant_id and po.id = purchase_order_items.purchase_order_id
  ));

-- A member with an authenticator reaches nothing on a password alone (Task 11.9).
create policy mfa_verified on public.purchase_orders as restrictive for all to authenticated
  using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()));
create policy mfa_verified on public.purchase_order_items as restrictive for all to authenticated
  using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()));

-- ── Lines and totals ───────────────────────────────────────────────────────
-- Replaces the order's lines with p_lines [{ variant_id, quantity, unit_cost,
-- tax_rate_id }] (1 to 200, a variant once) and sets its totals. No cost: the
-- variant's purchase price, else 0. No tax_rate_id key: the product's rate;
-- null: no GST. 22023 with the line's field first ("lines.2.quantity: …").
create or replace function app_private.write_purchase_order_lines(
  p_order public.purchase_orders, p_supplier public.suppliers, p_lines jsonb
)
returns public.purchase_orders
language plpgsql
set search_path = ''
as $$
declare
  v_order      public.purchase_orders := p_order;
  v_branch     public.tenant_branches;
  v_line       jsonb;
  v_ord        integer;
  v_variant    uuid;
  v_seen       uuid[] := '{}';
  v_quantity   numeric;
  v_cost       numeric;
  v_rate_id    uuid;
  v_rate       public.tax_rates;
  v_tax        numeric;
  v_cess       numeric;
  v_amount     numeric;
  v_half       numeric;
  v_igst       numeric;
  v_cess_amt   numeric;
  v_registered boolean := p_supplier.gstin is not null;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'lines: add at least one item' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lines) > 200 then
    raise exception 'lines: add up to 200 items' using errcode = '22023';
  end if;

  select * into v_branch from public.tenant_branches b
  where b.tenant_id = v_order.tenant_id and b.id = v_order.branch_id;
  v_order.supply := case
    when not v_registered then null
    when p_supplier.state_code is null or v_branch.state_code is null
         or p_supplier.state_code = v_branch.state_code then 'intra'
    else 'inter'
  end;
  v_order.subtotal := 0;
  v_order.cgst_total := 0;
  v_order.sgst_total := 0;
  v_order.igst_total := 0;
  v_order.cess_total := 0;

  delete from public.purchase_order_items i
  where i.tenant_id = v_order.tenant_id and i.purchase_order_id = v_order.id;

  for v_line, v_ord in select t.e, (t.o - 1)::integer from jsonb_array_elements(p_lines) with ordinality as t (e, o) loop
    if jsonb_typeof(v_line) <> 'object' then
      raise exception 'lines.%: expected an object', v_ord using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_line, array['variant_id', 'quantity', 'unit_cost', 'tax_rate_id']);
    v_variant := app_private.json_uuid(v_line -> 'variant_id');
    if v_variant is null or not exists (
      select 1 from public.product_variants v
      where v.tenant_id = v_order.tenant_id and v.id = v_variant and v.deleted_at is null
    ) then
      raise exception 'lines.%.variant_id: choose a product', v_ord using errcode = '22023';
    end if;
    if v_variant = any (v_seen) then
      raise exception 'lines.%.variant_id: this item is already in the list', v_ord using errcode = '22023';
    end if;
    v_seen := v_seen || v_variant;

    v_quantity := app_private.json_quantity(v_line -> 'quantity');
    if v_quantity is null or v_quantity <= 0 or v_quantity > 1000000000 then
      raise exception 'lines.%.quantity: enter a quantity above 0', v_ord using errcode = '22023';
    end if;
    v_cost := app_private.json_money(v_line -> 'unit_cost');
    if v_cost is null then
      select coalesce(v.purchase_price, 0) into v_cost from public.product_variants v
      where v.tenant_id = v_order.tenant_id and v.id = v_variant;
    elsif v_cost not between 0 and 10000000 then
      raise exception 'lines.%.unit_cost: enter a cost from 0 to 1,00,00,000', v_ord using errcode = '22023';
    end if;

    if v_line ? 'tax_rate_id' then
      v_rate_id := app_private.json_uuid(v_line -> 'tax_rate_id');
    else
      select p.tax_rate_id into v_rate_id
      from public.product_variants v
      join public.products p on p.tenant_id = v.tenant_id and p.id = v.product_id
      where v.tenant_id = v_order.tenant_id and v.id = v_variant;
    end if;
    v_rate := null;
    if v_rate_id is not null then
      select * into v_rate from public.tax_rates r
      where r.tenant_id = v_order.tenant_id and r.id = v_rate_id and r.is_active;
      if not found then
        raise exception 'lines.%.tax_rate_id: choose an active tax rate', v_ord using errcode = '22023';
      end if;
    end if;

    -- A supplier without a GSTIN charges no GST.
    v_tax := case when v_registered then coalesce(v_rate.rate, 0) else 0 end;
    v_cess := case when v_registered then coalesce(v_rate.cess_rate, 0) else 0 end;
    v_amount := round(v_quantity * v_cost, 2);
    v_half := case when v_order.supply = 'intra' then round(v_amount * v_tax / 200, 2) else 0 end;
    v_igst := case when v_order.supply = 'inter' then round(v_amount * v_tax / 100, 2) else 0 end;
    v_cess_amt := round(v_amount * v_cess / 100, 2);

    insert into public.purchase_order_items (
      tenant_id, purchase_order_id, variant_id, sort, quantity, unit_cost, tax_rate_id, tax_rate, cess_rate,
      amount, tax_amount, total
    ) values (
      v_order.tenant_id, v_order.id, v_variant, v_ord, v_quantity, v_cost, v_rate_id, v_tax, v_cess,
      v_amount, 2 * v_half + v_igst + v_cess_amt, v_amount + 2 * v_half + v_igst + v_cess_amt
    );

    v_order.subtotal := v_order.subtotal + v_amount;
    v_order.cgst_total := v_order.cgst_total + v_half;
    v_order.sgst_total := v_order.sgst_total + v_half;
    v_order.igst_total := v_order.igst_total + v_igst;
    v_order.cess_total := v_order.cess_total + v_cess_amt;
  end loop;

  v_order.tax_total := v_order.cgst_total + v_order.sgst_total + v_order.igst_total + v_order.cess_total;
  v_order.total := v_order.subtotal + v_order.tax_total;
  return v_order;
end;
$$;
revoke all on function app_private.write_purchase_order_lines(public.purchase_orders, public.suppliers, jsonb)
  from public;

-- A live, active supplier of the business for a new or changed order.
create or replace function app_private.supplier_for_order(p_tenant_id uuid, p_supplier_id uuid)
returns public.suppliers
language plpgsql
stable
set search_path = ''
as $$
declare
  v_supplier public.suppliers;
begin
  select * into v_supplier from public.suppliers s
  where s.tenant_id = p_tenant_id and s.id = p_supplier_id and s.deleted_at is null;
  if not found then
    raise exception 'supplier: choose a supplier' using errcode = '22023';
  end if;
  if not v_supplier.is_active then
    raise exception 'supplier: % is inactive; make it active first', v_supplier.name using errcode = '22023';
  end if;
  return v_supplier;
end;
$$;
revoke all on function app_private.supplier_for_order(uuid, uuid) from public;

-- ── create_purchase_order ──────────────────────────────────────────────────
-- p_data: supplier_id, warehouse_id, order_date (default: today), expected_date,
-- notes, lines (see write_purchase_order_lines). A draft with the branch's next
-- purchase order number. Returns { id, po_number }.
create or replace function public.create_purchase_order(p_tenant_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := (select auth.uid());
  v_warehouse public.warehouses;
  v_supplier  public.suppliers;
  v_order     public.purchase_orders;
  v_number    jsonb;
  v_tz        text;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.reject_unknown_keys(p_data, array[
    'supplier_id', 'warehouse_id', 'order_date', 'expected_date', 'notes', 'lines']);
  select * into v_warehouse from public.warehouses w
  where w.tenant_id = p_tenant_id and w.id = app_private.json_uuid(p_data -> 'warehouse_id') and w.deleted_at is null;
  if not found then
    raise exception 'warehouse: choose where the goods go' using errcode = '22023';
  end if;
  perform app_private.require_branch_permission(p_tenant_id, 'inventory.purchase_order.create', v_warehouse.branch_id);
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.require_inventory_module(p_tenant_id);
  v_supplier := app_private.supplier_for_order(p_tenant_id, app_private.json_uuid(p_data -> 'supplier_id'));

  v_order.id := gen_random_uuid();
  v_order.tenant_id := p_tenant_id;
  v_order.branch_id := v_warehouse.branch_id;
  v_order.warehouse_id := v_warehouse.id;
  v_order.supplier_id := v_supplier.id;
  v_order.order_date := coalesce(app_private.json_date(p_data -> 'order_date', 'order_date'), app_private.business_today(p_tenant_id));
  v_order.expected_date := app_private.json_date(p_data -> 'expected_date', 'expected_date');
  if v_order.expected_date < v_order.order_date then
    raise exception 'expected_date: the expected date can''t be before the order date' using errcode = '22023';
  end if;
  v_order.notes := app_private.json_text(p_data, 'notes');
  if char_length(v_order.notes) > 2000 then
    raise exception 'notes: use up to 2000 characters' using errcode = '22023';
  end if;

  select s.timezone into v_tz from public.tenant_settings s where s.tenant_id = p_tenant_id;
  v_number := app_private.take_document_number(p_tenant_id, v_warehouse.branch_id, 'purchase_order',
    (v_order.order_date + time '12:00') at time zone coalesce(v_tz, 'Asia/Kolkata'));

  insert into public.purchase_orders (
    id, tenant_id, branch_id, warehouse_id, supplier_id, po_number, financial_year, order_date, expected_date,
    notes, created_by, updated_by
  ) values (
    v_order.id, p_tenant_id, v_order.branch_id, v_order.warehouse_id, v_order.supplier_id, v_number ->> 'number',
    v_number ->> 'financial_year', v_order.order_date, v_order.expected_date, v_order.notes, v_user, v_user
  )
  returning * into v_order;

  v_order := app_private.write_purchase_order_lines(v_order, v_supplier, p_data -> 'lines');
  update public.purchase_orders po set
    supply = v_order.supply, subtotal = v_order.subtotal, cgst_total = v_order.cgst_total,
    sgst_total = v_order.sgst_total, igst_total = v_order.igst_total, cess_total = v_order.cess_total,
    tax_total = v_order.tax_total, total = v_order.total
  where po.id = v_order.id
  returning * into v_order;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'purchase_order.created', 'purchase_order',
    v_order.id::text, jsonb_build_object('after', to_jsonb(v_order),
      'lines', (select count(*) from public.purchase_order_items i where i.purchase_order_id = v_order.id)));
  return jsonb_build_object('id', v_order.id, 'po_number', v_order.po_number);
end;
$$;

-- The order, locked, for a change by someone with p_permission at its branch.
create or replace function app_private.purchase_order_for_change(p_order_id uuid, p_permission text)
returns public.purchase_orders
language plpgsql
set search_path = ''
as $$
declare
  v_order public.purchase_orders;
begin
  select * into v_order from public.purchase_orders where id = p_order_id;
  if not found then
    raise exception 'purchase order not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_order.tenant_id, p_permission, v_order.branch_id);
  perform app_private.require_active_tenant(v_order.tenant_id);
  perform app_private.require_inventory_module(v_order.tenant_id);
  select * into v_order from public.purchase_orders where id = p_order_id for update;
  return v_order;
end;
$$;
revoke all on function app_private.purchase_order_for_change(uuid, text) from public;

-- ── update_purchase_order ──────────────────────────────────────────────────
-- A draft only. p_changes: supplier_id, warehouse_id (of the same branch),
-- order_date (in the same financial year: the number stays), expected_date,
-- notes, lines (replace them all). Absent keys are kept.
create or replace function public.update_purchase_order(p_order_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := (select auth.uid());
  v_before    public.purchase_orders;
  v_order     public.purchase_orders;
  v_warehouse public.warehouses;
  v_supplier  public.suppliers;
  v_tz        text;
  v_fy        text;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  v_before := app_private.purchase_order_for_change(p_order_id, 'inventory.purchase_order.update');
  perform app_private.reject_unknown_keys(p_changes, array[
    'supplier_id', 'warehouse_id', 'order_date', 'expected_date', 'notes', 'lines']);
  if v_before.status <> 'draft' then
    raise exception 'only a draft purchase order can be changed' using errcode = 'MZ045';
  end if;
  v_order := v_before;

  if p_changes ? 'warehouse_id' then
    select * into v_warehouse from public.warehouses w
    where w.tenant_id = v_order.tenant_id and w.id = app_private.json_uuid(p_changes -> 'warehouse_id')
      and w.deleted_at is null;
    if not found then
      raise exception 'warehouse: choose where the goods go' using errcode = '22023';
    end if;
    if v_warehouse.branch_id <> v_order.branch_id then
      raise exception 'warehouse: choose a warehouse of the same branch' using errcode = '22023';
    end if;
    v_order.warehouse_id := v_warehouse.id;
  end if;
  if p_changes ? 'supplier_id' then
    v_supplier := app_private.supplier_for_order(v_order.tenant_id, app_private.json_uuid(p_changes -> 'supplier_id'));
    v_order.supplier_id := v_supplier.id;
  else
    select * into v_supplier from public.suppliers s where s.tenant_id = v_order.tenant_id and s.id = v_order.supplier_id;
  end if;
  if p_changes ? 'order_date' then
    v_order.order_date := coalesce(app_private.json_date(p_changes -> 'order_date', 'order_date'), v_order.order_date);
    select s.timezone into v_tz from public.tenant_settings s where s.tenant_id = v_order.tenant_id;
    v_fy := app_private.financial_year(v_order.tenant_id,
      (v_order.order_date + time '12:00') at time zone coalesce(v_tz, 'Asia/Kolkata'));
    if v_fy <> v_order.financial_year then
      raise exception 'order_date: keep the order date in the financial year %', v_order.financial_year
        using errcode = '22023';
    end if;
  end if;
  if p_changes ? 'expected_date' then
    v_order.expected_date := app_private.json_date(p_changes -> 'expected_date', 'expected_date');
  end if;
  if v_order.expected_date < v_order.order_date then
    raise exception 'expected_date: the expected date can''t be before the order date' using errcode = '22023';
  end if;
  if p_changes ? 'notes' then
    v_order.notes := app_private.json_text(p_changes, 'notes');
    if char_length(v_order.notes) > 2000 then
      raise exception 'notes: use up to 2000 characters' using errcode = '22023';
    end if;
  end if;

  -- The lines again when they or the supplier (its GST) change.
  if p_changes ? 'lines' or p_changes ? 'supplier_id' then
    v_order := app_private.write_purchase_order_lines(v_order, v_supplier, coalesce(p_changes -> 'lines', (
      select jsonb_agg(jsonb_build_object('variant_id', i.variant_id, 'quantity', i.quantity,
                                          'unit_cost', i.unit_cost, 'tax_rate_id', i.tax_rate_id) order by i.sort)
      from public.purchase_order_items i where i.purchase_order_id = v_order.id)));
  end if;

  update public.purchase_orders po set
    warehouse_id = v_order.warehouse_id, supplier_id = v_order.supplier_id, order_date = v_order.order_date,
    expected_date = v_order.expected_date, notes = v_order.notes, supply = v_order.supply,
    subtotal = v_order.subtotal, cgst_total = v_order.cgst_total, sgst_total = v_order.sgst_total,
    igst_total = v_order.igst_total, cess_total = v_order.cess_total, tax_total = v_order.tax_total,
    total = v_order.total, updated_by = v_user
  where po.id = p_order_id
  returning * into v_order;

  perform app_private.record_audit(v_order.tenant_id, 'user', v_user, 'purchase_order.updated', 'purchase_order',
    p_order_id::text, jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_order)));
end;
$$;

-- ── approve_purchase_order ─────────────────────────────────────────────────
-- Draft → approved: it can be sent to the supplier and received against.
create or replace function public.approve_purchase_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.purchase_orders;
  v_order  public.purchase_orders;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  v_before := app_private.purchase_order_for_change(p_order_id, 'inventory.purchase_order.approve');
  if v_before.status <> 'draft' then
    raise exception 'only a draft purchase order can be approved' using errcode = 'MZ045';
  end if;
  perform app_private.supplier_for_order(v_before.tenant_id, v_before.supplier_id);

  update public.purchase_orders po set status = 'approved', approved_at = now(), approved_by = v_user,
    updated_by = v_user
  where po.id = p_order_id
  returning * into v_order;

  perform app_private.record_audit(v_order.tenant_id, 'user', v_user, 'purchase_order.approved', 'purchase_order',
    p_order_id::text, jsonb_build_object('po_number', v_order.po_number, 'total', v_order.total));
end;
$$;

-- ── cancel_purchase_order ──────────────────────────────────────────────────
-- A draft, or an approved order nothing has been received against. p_reason
-- is optional (up to 500 characters).
create or replace function public.cancel_purchase_order(p_order_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.purchase_orders;
  v_order  public.purchase_orders;
  v_reason text := nullif(btrim(p_reason), '');
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  v_before := app_private.purchase_order_for_change(p_order_id, 'inventory.purchase_order.delete');
  if v_before.status not in ('draft', 'approved') then
    raise exception 'only a draft or approved purchase order can be cancelled' using errcode = 'MZ045';
  end if;
  if exists (select 1 from public.purchase_order_items i
             where i.purchase_order_id = p_order_id and i.qty_received > 0) then
    raise exception 'goods have been received against this purchase order' using errcode = 'MZ045';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'reason: use up to 500 characters' using errcode = '22023';
  end if;

  update public.purchase_orders po set status = 'cancelled', cancelled_at = now(), cancelled_by = v_user,
    cancel_reason = v_reason, updated_by = v_user
  where po.id = p_order_id
  returning * into v_order;

  perform app_private.record_audit(v_order.tenant_id, 'user', v_user, 'purchase_order.cancelled', 'purchase_order',
    p_order_id::text, jsonb_build_object('po_number', v_order.po_number, 'status_before', v_before.status,
      'reason', v_reason));
end;
$$;

-- ── delete_supplier (as in 20270125090000, refusing open orders) ───────────
create or replace function public.delete_supplier(p_supplier_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.suppliers;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.suppliers where id = p_supplier_id and deleted_at is null for update;
  if not found then
    raise exception 'supplier not found' using errcode = 'P0002';
  end if;
  perform app_private.require_permission(v_before.tenant_id, 'inventory.purchase_order.delete');
  perform app_private.require_active_tenant(v_before.tenant_id);
  perform app_private.require_inventory_module(v_before.tenant_id);
  if exists (select 1 from public.purchase_orders po
             where po.tenant_id = v_before.tenant_id and po.supplier_id = p_supplier_id
               and po.status in ('draft', 'approved', 'partially_received')) then
    raise exception 'this supplier has open purchase orders; receive or cancel them first' using errcode = 'MZ045';
  end if;

  update public.suppliers set deleted_at = now(), updated_by = v_user where id = p_supplier_id;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'supplier.deleted', 'supplier',
    p_supplier_id::text, jsonb_build_object('before', to_jsonb(v_before)));
end;
$$;

revoke all on function public.create_purchase_order(uuid, jsonb) from public, anon;
revoke all on function public.update_purchase_order(uuid, jsonb) from public, anon;
revoke all on function public.approve_purchase_order(uuid) from public, anon;
revoke all on function public.cancel_purchase_order(uuid, text) from public, anon;
revoke all on function public.delete_supplier(uuid) from public, anon;
grant execute on function public.create_purchase_order(uuid, jsonb) to authenticated;
grant execute on function public.update_purchase_order(uuid, jsonb) to authenticated;
grant execute on function public.approve_purchase_order(uuid) to authenticated;
grant execute on function public.cancel_purchase_order(uuid, text) to authenticated;
grant execute on function public.delete_supplier(uuid) to authenticated;

-- ── Data export and account deletion ──────────────────────────────────────
insert into app_private.data_export_tables (table_name, included, drop_columns, row_filter, note) values
  ('purchase_orders', true, '{}', null, 'purchase orders'),
  ('purchase_order_items', true, '{}', null, 'purchase order lines');
