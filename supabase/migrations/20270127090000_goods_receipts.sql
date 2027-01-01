-- Task 13.6: goods receipts (GRN, FR-INV-04), in the Inventory module.
--
--   goods_receipts       goods that arrived at a warehouse from a supplier,
--                        against an approved purchase order or directly;
--                        numbered per branch (GRN/…). Posted once: stock
--                        moves in straight away, and a receipt never changes
--                        (a purchase return or an adjustment corrects it).
--   goods_receipt_items  what arrived: item, quantity, cost each (before GST).
--
-- Each line is a 'grn' movement through stock_move() (the ledger's source is
-- the receipt), which also moves the weighted average cost. Against an
-- order, a line can't receive more than is still to come; the order becomes
-- partly received, then received.
--
-- Who: inventory.stock.create at the warehouse's branch, with the Inventory
-- module; reads with inventory.stock.view in the caller's branches. Writes
-- only through create_goods_receipt, which audits (goods_receipt.created).

-- ── Numbering: goods receipts get their own series ────────────────────────
create or replace function app_private.document_types()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['invoice', 'credit_note', 'receipt', 'purchase_order', 'goods_receipt'] $$;

alter table public.document_series drop constraint document_series_doc_type_check;
alter table public.document_series add constraint document_series_doc_type_check
  check (doc_type in ('invoice', 'credit_note', 'receipt', 'purchase_order', 'goods_receipt'));

-- As in 20270126090000, with GRN/ for goods receipts.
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
    when 'goods_receipt' then 'GRN'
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

-- ── public.goods_receipts ──────────────────────────────────────────────────
create table public.goods_receipts (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants (id) on delete restrict,
  -- The warehouse's branch: who sees it, and whose series numbers it.
  branch_id         uuid not null,
  warehouse_id      uuid not null,
  supplier_id       uuid not null,
  -- null: received without a purchase order.
  purchase_order_id uuid,
  grn_number        text not null,
  financial_year    text not null,
  received_date     date not null,
  -- The supplier's delivery challan or bill number.
  supplier_ref      text,
  notes             text,
  -- Σ quantity × cost each, before GST.
  subtotal          numeric(14,2) not null default 0,
  created_at        timestamptz not null default now(),
  created_by        uuid references auth.users (id) on delete set null,

  constraint goods_receipts_tenant_id_id_key unique (tenant_id, id),
  constraint goods_receipts_number_key unique (tenant_id, branch_id, financial_year, grn_number),
  constraint goods_receipts_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete restrict,
  constraint goods_receipts_warehouse_fkey foreign key (tenant_id, warehouse_id)
    references public.warehouses (tenant_id, id) on delete restrict,
  constraint goods_receipts_supplier_fkey foreign key (tenant_id, supplier_id)
    references public.suppliers (tenant_id, id) on delete restrict,
  constraint goods_receipts_purchase_order_fkey foreign key (tenant_id, purchase_order_id)
    references public.purchase_orders (tenant_id, id) on delete restrict,
  constraint goods_receipts_supplier_ref_length check (supplier_ref is null or char_length(supplier_ref) between 1 and 60),
  constraint goods_receipts_notes_length check (notes is null or char_length(notes) <= 2000),
  constraint goods_receipts_subtotal_range check (subtotal >= 0)
);

create index goods_receipts_branch_idx on public.goods_receipts (tenant_id, branch_id, received_date desc);
create index goods_receipts_warehouse_idx on public.goods_receipts (tenant_id, warehouse_id);
create index goods_receipts_supplier_idx on public.goods_receipts (tenant_id, supplier_id, received_date desc);
create index goods_receipts_purchase_order_idx on public.goods_receipts (tenant_id, purchase_order_id)
  where purchase_order_id is not null;

comment on table public.goods_receipts is
  'Goods received at a warehouse (FR-INV-04), against a purchase order or direct. Written only by create_goods_receipt.';

-- ── public.goods_receipt_items ─────────────────────────────────────────────
create table public.goods_receipt_items (
  id                     uuid primary key default gen_random_uuid(),
  tenant_id              uuid not null,
  goods_receipt_id       uuid not null,
  -- The order line it receives against (null: a direct receipt).
  purchase_order_item_id uuid,
  variant_id             uuid not null,
  sort                   smallint not null,
  quantity               numeric(14,3) not null,
  -- Before GST: what the stock is valued at.
  unit_cost              numeric(14,2) not null,
  amount                 numeric(14,2) not null,

  constraint goods_receipt_items_tenant_id_id_key unique (tenant_id, id),
  constraint goods_receipt_items_variant_key unique (tenant_id, goods_receipt_id, variant_id),
  constraint goods_receipt_items_receipt_fkey foreign key (tenant_id, goods_receipt_id)
    references public.goods_receipts (tenant_id, id) on delete cascade,
  constraint goods_receipt_items_order_item_fkey foreign key (tenant_id, purchase_order_item_id)
    references public.purchase_order_items (tenant_id, id) on delete restrict,
  constraint goods_receipt_items_variant_fkey foreign key (tenant_id, variant_id)
    references public.product_variants (tenant_id, id) on delete restrict,
  constraint goods_receipt_items_quantity_range check (quantity > 0 and quantity <= 1000000000),
  constraint goods_receipt_items_cost_range check (unit_cost between 0 and 10000000),
  constraint goods_receipt_items_amount_range check (amount >= 0)
);

create index goods_receipt_items_variant_idx on public.goods_receipt_items (tenant_id, variant_id);
create index goods_receipt_items_order_item_idx on public.goods_receipt_items (tenant_id, purchase_order_item_id)
  where purchase_order_item_id is not null;

comment on table public.goods_receipt_items is
  'Goods receipt lines: item, quantity and cost before GST; each is one grn stock movement.';

grant select on public.goods_receipts, public.goods_receipt_items to authenticated;
grant all on public.goods_receipts, public.goods_receipt_items to service_role;
alter table public.goods_receipts enable row level security;
alter table public.goods_receipt_items enable row level security;

create policy goods_receipts_select_permitted on public.goods_receipts
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('inventory.stock.view'))
         and branch_id in (select app_private.branch_ids_with_permission('inventory.stock.view')));
create policy goods_receipt_items_select_with_receipt on public.goods_receipt_items
  for select to authenticated
  using (exists (
    select 1 from public.goods_receipts g
    where g.tenant_id = goods_receipt_items.tenant_id and g.id = goods_receipt_items.goods_receipt_id
  ));

-- A member with an authenticator reaches nothing on a password alone (Task 11.9).
create policy mfa_verified on public.goods_receipts as restrictive for all to authenticated
  using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()));
create policy mfa_verified on public.goods_receipt_items as restrictive for all to authenticated
  using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()));

-- ── create_goods_receipt ───────────────────────────────────────────────────
-- p_data: purchase_order_id (an approved or partly received order: its
-- supplier and warehouse) or supplier_id + warehouse_id (direct);
-- received_date (default today; not in the future, nor before the order
-- date), supplier_ref, notes, lines [{ variant_id, quantity, unit_cost }]
-- (1 to 200, an item once; no cost: the order line's, else the item's
-- purchase price, else 0). Returns { id, grn_number }.
create or replace function public.create_goods_receipt(p_tenant_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := (select auth.uid());
  v_order     public.purchase_orders;
  v_warehouse public.warehouses;
  v_supplier  public.suppliers;
  v_receipt   public.goods_receipts;
  v_number    jsonb;
  v_tz        text;
  v_today     date;
  v_lines     jsonb := p_data -> 'lines';
  v_line      jsonb;
  v_ord       integer;
  v_variant   uuid;
  v_seen      uuid[] := '{}';
  v_item      public.purchase_order_items;
  v_quantity  numeric;
  v_cost      numeric;
  v_amount    numeric;
  v_subtotal  numeric := 0;
  v_status    text;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.reject_unknown_keys(p_data, array[
    'purchase_order_id', 'supplier_id', 'warehouse_id', 'received_date', 'supplier_ref', 'notes', 'lines']);

  if app_private.json_uuid(p_data -> 'purchase_order_id') is not null then
    select * into v_order from public.purchase_orders po
    where po.tenant_id = p_tenant_id and po.id = app_private.json_uuid(p_data -> 'purchase_order_id');
    if not found then
      raise exception 'purchase_order: choose a purchase order' using errcode = '22023';
    end if;
    select * into v_warehouse from public.warehouses w
    where w.tenant_id = p_tenant_id and w.id = v_order.warehouse_id and w.deleted_at is null;
    if not found then
      raise exception 'warehouse: this order''s warehouse isn''t there any more' using errcode = '22023';
    end if;
  else
    select * into v_warehouse from public.warehouses w
    where w.tenant_id = p_tenant_id and w.id = app_private.json_uuid(p_data -> 'warehouse_id')
      and w.deleted_at is null;
    if not found then
      raise exception 'warehouse: choose where the goods arrived' using errcode = '22023';
    end if;
  end if;
  perform app_private.require_branch_permission(p_tenant_id, 'inventory.stock.create', v_warehouse.branch_id);
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.require_inventory_module(p_tenant_id);

  if v_order.id is not null then
    -- One receipt at a time per order, so two can't both take what is left.
    select * into v_order from public.purchase_orders po where po.id = v_order.id for update;
    if v_order.status = 'draft' then
      raise exception 'approve this purchase order before receiving goods against it' using errcode = 'MZ045';
    elsif v_order.status = 'received' then
      raise exception 'everything on this purchase order has been received' using errcode = 'MZ045';
    elsif v_order.status = 'cancelled' then
      raise exception 'this purchase order is cancelled' using errcode = 'MZ045';
    end if;
    if p_data ? 'warehouse_id' and app_private.json_uuid(p_data -> 'warehouse_id') is distinct from v_order.warehouse_id then
      raise exception 'warehouse: goods for this order arrive at its warehouse' using errcode = '22023';
    end if;
    if p_data ? 'supplier_id' and app_private.json_uuid(p_data -> 'supplier_id') is distinct from v_order.supplier_id then
      raise exception 'supplier: this order is from another supplier' using errcode = '22023';
    end if;
    select * into v_supplier from public.suppliers s
    where s.tenant_id = p_tenant_id and s.id = v_order.supplier_id;
  else
    v_supplier := app_private.supplier_for_order(p_tenant_id, app_private.json_uuid(p_data -> 'supplier_id'));
  end if;

  v_today := app_private.business_today(p_tenant_id);
  v_receipt.received_date := coalesce(
    app_private.json_date(p_data -> 'received_date', 'received_date'), v_today);
  if v_receipt.received_date > v_today then
    raise exception 'received_date: goods can''t be received in the future' using errcode = '22023';
  end if;
  if v_receipt.received_date < v_order.order_date then
    raise exception 'received_date: goods can''t arrive before the order date (%)', to_char(v_order.order_date, 'DD Mon YYYY')
      using errcode = '22023';
  end if;
  v_receipt.supplier_ref := app_private.json_text(p_data, 'supplier_ref');
  if char_length(v_receipt.supplier_ref) > 60 then
    raise exception 'supplier_ref: use up to 60 characters' using errcode = '22023';
  end if;
  v_receipt.notes := app_private.json_text(p_data, 'notes');
  if char_length(v_receipt.notes) > 2000 then
    raise exception 'notes: use up to 2000 characters' using errcode = '22023';
  end if;
  if v_lines is null or jsonb_typeof(v_lines) <> 'array' or jsonb_array_length(v_lines) = 0 then
    raise exception 'lines: add at least one item' using errcode = '22023';
  end if;
  if jsonb_array_length(v_lines) > 200 then
    raise exception 'lines: add up to 200 items' using errcode = '22023';
  end if;

  select s.timezone into v_tz from public.tenant_settings s where s.tenant_id = p_tenant_id;
  v_number := app_private.take_document_number(p_tenant_id, v_warehouse.branch_id, 'goods_receipt',
    (v_receipt.received_date + time '12:00') at time zone coalesce(v_tz, 'Asia/Kolkata'));

  insert into public.goods_receipts (
    tenant_id, branch_id, warehouse_id, supplier_id, purchase_order_id, grn_number, financial_year,
    received_date, supplier_ref, notes, created_by
  ) values (
    p_tenant_id, v_warehouse.branch_id, v_warehouse.id, v_supplier.id, v_order.id, v_number ->> 'number',
    v_number ->> 'financial_year', v_receipt.received_date, v_receipt.supplier_ref, v_receipt.notes, v_user
  )
  returning * into v_receipt;

  for v_line, v_ord in select t.e, (t.o - 1)::integer from jsonb_array_elements(v_lines) with ordinality as t (e, o) loop
    if jsonb_typeof(v_line) <> 'object' then
      raise exception 'lines.%: expected an object', v_ord using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_line, array['variant_id', 'quantity', 'unit_cost']);
    v_variant := app_private.json_uuid(v_line -> 'variant_id');
    if v_variant is null or not exists (
      select 1 from public.product_variants v
      where v.tenant_id = p_tenant_id and v.id = v_variant and v.deleted_at is null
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

    v_item := null;
    if v_order.id is not null then
      select * into v_item from public.purchase_order_items i
      where i.tenant_id = p_tenant_id and i.purchase_order_id = v_order.id and i.variant_id = v_variant;
      if not found then
        raise exception 'lines.%.variant_id: this item isn''t on the purchase order', v_ord using errcode = '22023';
      end if;
      if v_quantity > v_item.quantity - v_item.qty_received then
        raise exception 'lines.%.quantity: only % left to receive', v_ord, trim_scale(v_item.quantity - v_item.qty_received)
          using errcode = '22023';
      end if;
    end if;

    v_cost := app_private.json_money(v_line -> 'unit_cost');
    if v_cost is null then
      v_cost := coalesce(v_item.unit_cost, (
        select v.purchase_price from public.product_variants v where v.tenant_id = p_tenant_id and v.id = v_variant), 0);
    elsif v_cost not between 0 and 10000000 then
      raise exception 'lines.%.unit_cost: enter a cost from 0 to 1,00,00,000', v_ord using errcode = '22023';
    end if;
    v_amount := round(v_quantity * v_cost, 2);

    insert into public.goods_receipt_items (
      tenant_id, goods_receipt_id, purchase_order_item_id, variant_id, sort, quantity, unit_cost, amount
    ) values (
      p_tenant_id, v_receipt.id, v_item.id, v_variant, v_ord, v_quantity, v_cost, v_amount
    );
    perform app_private.stock_move(p_tenant_id, v_warehouse.id, v_variant, 'grn', v_quantity, 0, v_cost,
      'goods_receipt', v_receipt.id, v_receipt.grn_number);
    if v_item.id is not null then
      update public.purchase_order_items i set qty_received = i.qty_received + v_quantity where i.id = v_item.id;
    end if;
    v_subtotal := v_subtotal + v_amount;
  end loop;

  update public.goods_receipts g set subtotal = v_subtotal where g.id = v_receipt.id
  returning * into v_receipt;

  if v_order.id is not null then
    v_status := case when exists (select 1 from public.purchase_order_items i
                                  where i.purchase_order_id = v_order.id and i.qty_received < i.quantity)
                     then 'partially_received' else 'received' end;
    update public.purchase_orders po set status = v_status, updated_by = v_user where po.id = v_order.id;
  end if;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'goods_receipt.created', 'goods_receipt',
    v_receipt.id::text, jsonb_build_object('after', to_jsonb(v_receipt),
      'lines', jsonb_array_length(v_lines), 'purchase_order_status', v_status));
  return jsonb_build_object('id', v_receipt.id, 'grn_number', v_receipt.grn_number);
end;
$$;

revoke all on function public.create_goods_receipt(uuid, jsonb) from public, anon;
grant execute on function public.create_goods_receipt(uuid, jsonb) to authenticated;

-- ── Data export and account deletion ──────────────────────────────────────
insert into app_private.data_export_tables (table_name, included, drop_columns, row_filter, note) values
  ('goods_receipts', true, '{}', null, 'goods received'),
  ('goods_receipt_items', true, '{}', null, 'goods receipt lines');
