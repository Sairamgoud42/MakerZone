-- Phase 6 · Task 6.6: invoices (FR-CORE-06).
--
-- create_invoice() is the only way in: one transaction that
--   1. checks core.invoice.create in that branch,
--   2. resolves each line (a service of the catalogue offered at the branch,
--      at the branch's price, with the service's tax rate and price basis;
--      or a custom line),
--   3. runs the GST engine (app_private.compute_tax),
--   4. takes the next gap-free number (app_private.take_document_number),
--   5. stores the invoice, its lines and snapshots of seller and buyer.
-- If anything fails, nothing is stored and the number is not used.
--
-- Invoices are legal documents: never updated except for payments (6.7) and
-- cancellation, never deleted. A cancelled invoice keeps its number.
--
-- Who sees what: core.invoice.view in the invoice's branch (members with all
-- branches see every branch).

-- ── Helper: branches where the caller holds a permission ───────────────────
create or replace function app_private.branch_ids_with_permission(p_permission text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct b.id
  from public.tenant_users tu
  join public.user_roles ur on ur.tenant_id = tu.tenant_id and ur.tenant_user_id = tu.id
  join public.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
  join public.tenant_branches b on b.tenant_id = tu.tenant_id
  where tu.user_id = (select auth.uid()) and tu.status = 'active' and rp.permission_key = p_permission
    and (tu.all_branches or exists (
      select 1 from public.tenant_user_branches tub
      where tub.tenant_user_id = tu.id and tub.branch_id = b.id))
$$;

revoke all on function app_private.branch_ids_with_permission(text) from public;
grant execute on function app_private.branch_ids_with_permission(text) to authenticated;

-- Problems with an invoice's bill-to snapshot, or null.
create or replace function app_private.bill_to_problem(p_bill_to jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(p_bill_to) is distinct from 'object' then 'not an object'
    when exists (select 1 from jsonb_object_keys(p_bill_to) k where k <> all (array['name', 'phone', 'email', 'address']))
      then 'unknown field'
    when coalesce(char_length(p_bill_to ->> 'name'), 0) > 200
      or coalesce(char_length(p_bill_to ->> 'phone'), 0) > 20
      or coalesce(char_length(p_bill_to ->> 'email'), 0) > 254 then 'too long'
    when p_bill_to ? 'address' and app_private.address_problem(p_bill_to -> 'address') is not null then 'address'
  end
$$;

revoke all on function app_private.bill_to_problem(jsonb) from public;
grant execute on function app_private.bill_to_problem(jsonb) to authenticated, service_role;

-- ── public.invoices ────────────────────────────────────────────────────────
create table public.invoices (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete restrict,
  branch_id       uuid not null,
  customer_id     uuid,
  invoice_number  text not null,
  financial_year  text not null,
  -- The business's local date when issued.
  invoice_date    date not null,
  issued_at       timestamptz not null default now(),
  -- tax_invoice · bill_of_supply (a branch without a GSTIN)
  doc_type        text not null,
  -- intra (CGST+SGST) · inter (IGST) · null (no GST)
  supply          text,
  place_of_supply text,
  -- The buyer's GSTIN for B2B invoices.
  buyer_gstin     text,
  -- Snapshots, so the invoice reads the same whatever changes later.
  bill_to         jsonb not null default '{}'::jsonb,
  seller          jsonb not null default '{}'::jsonb,
  currency        text not null,
  tax_rounding    text not null,
  -- Totals, as computed by the GST engine.
  subtotal        numeric(12, 2) not null,
  discount_total  numeric(12, 2) not null default 0,
  cgst_total      numeric(12, 2) not null default 0,
  sgst_total      numeric(12, 2) not null default 0,
  igst_total      numeric(12, 2) not null default 0,
  cess_total      numeric(12, 2) not null default 0,
  tax_total       numeric(12, 2) not null default 0,
  round_off       numeric(12, 2) not null default 0,
  grand_total     numeric(12, 2) not null,
  amount_paid     numeric(12, 2) not null default 0,
  -- unpaid · partially_paid · paid · cancelled
  status          text not null default 'unpaid',
  notes           text,
  -- The appointment / order billed (the only link between them, §24).
  source_type     text,
  source_id       uuid,
  -- Repeating a create with the same key returns the first invoice.
  idempotency_key text,
  cancelled_at    timestamptz,
  cancelled_by    uuid references auth.users (id) on delete set null,
  cancel_reason   text,
  version         integer not null default 1,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      uuid references auth.users (id) on delete set null,
  updated_by      uuid references auth.users (id) on delete set null,

  constraint invoices_tenant_id_id_key unique (tenant_id, id),
  constraint invoices_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete restrict,
  constraint invoices_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete restrict,
  constraint invoices_number_key unique (tenant_id, branch_id, financial_year, invoice_number),
  -- GST: at most 16 characters, letters, digits, / and -.
  constraint invoices_number_format check (
    char_length(invoice_number) <= 16 and invoice_number ~ '^[A-Za-z0-9/-]+$'
  ),
  constraint invoices_financial_year_format check (financial_year ~ '^[0-9]{4}-[0-9]{2}$'),
  constraint invoices_doc_type_check check (doc_type in ('tax_invoice', 'bill_of_supply')),
  constraint invoices_supply_check check (
    (doc_type = 'tax_invoice' and supply in ('intra', 'inter'))
    or (doc_type = 'bill_of_supply' and supply is null)
  ),
  constraint invoices_place_of_supply_format check (place_of_supply is null or place_of_supply ~ '^[0-9]{2}$'),
  constraint invoices_buyer_gstin_format check (
    buyer_gstin is null or buyer_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'
  ),
  constraint invoices_bill_to_shape check (app_private.bill_to_problem(bill_to) is null),
  constraint invoices_seller_object check (jsonb_typeof(seller) = 'object'),
  constraint invoices_tax_rounding_check check (tax_rounding in ('line', 'invoice')),
  constraint invoices_amounts check (
    grand_total >= 0 and amount_paid >= 0 and amount_paid <= grand_total and discount_total >= 0
  ),
  constraint invoices_status_check check (status in ('unpaid', 'partially_paid', 'paid', 'cancelled')),
  constraint invoices_cancelled check (
    (status = 'cancelled') = (cancelled_at is not null)
    and (cancelled_at is null or cancel_reason is not null)
  ),
  constraint invoices_source check (
    (source_type is null) = (source_id is null)
    and (source_type is null or source_type in ('appointment', 'order'))
  ),
  constraint invoices_notes_length check (notes is null or char_length(notes) <= 1000),
  constraint invoices_cancel_reason_length check (
    cancel_reason is null or char_length(btrim(cancel_reason)) between 1 and 500
  ),
  constraint invoices_idempotency_key_length check (
    idempotency_key is null or char_length(idempotency_key) between 1 and 100
  )
);

create unique index invoices_idempotency_key on public.invoices (tenant_id, idempotency_key)
  where idempotency_key is not null;
-- One live invoice per appointment / order.
create unique index invoices_source_key on public.invoices (tenant_id, source_type, source_id)
  where source_type is not null and status <> 'cancelled';
create index invoices_branch_date_idx on public.invoices (tenant_id, branch_id, invoice_date desc, issued_at desc);
create index invoices_customer_idx on public.invoices (tenant_id, customer_id) where customer_id is not null;

comment on table public.invoices is
  'Invoices and bills of supply (FR-CORE-06). Created by create_invoice() only; never deleted (cancelled instead).';

-- ── public.invoice_items ───────────────────────────────────────────────────
create table public.invoice_items (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null,
  invoice_id         uuid not null,
  position           smallint not null,
  -- service (from the catalogue) · custom (typed in); products / packages later.
  item_type          text not null,
  item_id            uuid,
  description        text not null,
  hsn_sac            text,
  -- Who did the work (staff reports, commissions later).
  staff_id           uuid,
  qty                numeric(12, 3) not null,
  unit_price         numeric(12, 2) not null,
  gross              numeric(12, 2) not null,
  discount           numeric(12, 2) not null default 0,
  taxable_value      numeric(12, 2) not null,
  tax_rate_id        uuid,
  -- Snapshot of the rate charged.
  tax_rate           numeric(5, 2) not null default 0,
  cess_rate          numeric(5, 2) not null default 0,
  price_includes_tax boolean not null,
  cgst               numeric(12, 2) not null default 0,
  sgst               numeric(12, 2) not null default 0,
  igst               numeric(12, 2) not null default 0,
  cess               numeric(12, 2) not null default 0,
  line_total         numeric(12, 2) not null,
  created_at         timestamptz not null default now(),

  constraint invoice_items_tenant_id_id_key unique (tenant_id, id),
  constraint invoice_items_invoice_fkey foreign key (tenant_id, invoice_id)
    references public.invoices (tenant_id, id) on delete restrict,
  constraint invoice_items_service_fkey foreign key (tenant_id, item_id)
    references public.services (tenant_id, id) on delete restrict,
  constraint invoice_items_staff_fkey foreign key (tenant_id, staff_id)
    references public.staff (tenant_id, id) on delete restrict,
  constraint invoice_items_tax_rate_fkey foreign key (tenant_id, tax_rate_id)
    references public.tax_rates (tenant_id, id) on delete restrict,
  constraint invoice_items_position_key unique (invoice_id, position),
  constraint invoice_items_item_type_check check (
    (item_type = 'service' and item_id is not null) or (item_type = 'custom' and item_id is null)
  ),
  constraint invoice_items_description_length check (char_length(btrim(description)) between 1 and 200),
  constraint invoice_items_hsn_sac_format check (hsn_sac is null or hsn_sac ~ '^[0-9]{4,8}$'),
  constraint invoice_items_amounts check (qty > 0 and unit_price >= 0 and discount >= 0 and discount <= gross)
);

create index invoice_items_invoice_idx on public.invoice_items (tenant_id, invoice_id);

comment on table public.invoice_items is 'Lines of an invoice with their GST split (FR-CORE-06). Never changed after issue.';

create trigger set_updated_at before update on public.invoices
  for each row execute function app_private.set_updated_at();

-- ── Access ─────────────────────────────────────────────────────────────────
alter table public.invoices enable row level security;
alter table public.invoice_items enable row level security;

revoke all on public.invoices, public.invoice_items from authenticated;
grant select on public.invoices, public.invoice_items to authenticated;
grant select, insert, update, delete on public.invoices, public.invoice_items to service_role;

create policy invoices_select_permitted on public.invoices
  for select to authenticated
  using (
    tenant_id in (select app_private.tenant_ids_with_permission('core.invoice.view'))
    and branch_id in (select app_private.branch_ids_with_permission('core.invoice.view'))
  );
-- A line is visible with its invoice.
create policy invoice_items_select_with_invoice on public.invoice_items
  for select to authenticated
  using (exists (
    select 1 from public.invoices i where i.tenant_id = invoice_items.tenant_id and i.id = invoice_items.invoice_id
  ));

-- ── create_invoice ─────────────────────────────────────────────────────────
-- p_data: branch_id (required), lines (required), customer_id, bill_to
-- { name, phone, email, address } (overrides the customer's details),
-- buyer_gstin (B2B; its state becomes the place of supply), place_of_supply,
-- notes, idempotency_key.
-- A line: service_id (defaults the description, branch price, tax rate,
-- price basis and SAC) or description + unit_price; qty, discount,
-- tax_rate_id, price_includes_tax, hsn_sac, staff_id.
-- Returns the invoice id.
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
  v_id        uuid;
begin
  perform app_private.reject_unknown_keys(p_data, array[
    'branch_id', 'lines', 'customer_id', 'bill_to', 'buyer_gstin', 'place_of_supply', 'notes',
    'idempotency_key']);
  v_branch_id := nullif(btrim(p_data ->> 'branch_id'), '')::uuid;
  if v_branch_id is null then
    raise exception 'choose a branch' using errcode = '22023';
  end if;
  perform app_private.require_branch_permission(p_tenant_id, 'core.invoice.create', v_branch_id);
  perform app_private.require_active_tenant(p_tenant_id);

  -- A repeated request (double click, retry) gets the invoice it already made.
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

  -- Buyer.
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

  -- Lines.
  if p_data -> 'lines' is null or jsonb_typeof(p_data -> 'lines') <> 'array'
     or jsonb_array_length(p_data -> 'lines') = 0 then
    raise exception 'add at least one line' using errcode = '22023';
  end if;

  for v_line, v_ord in select t.e, t.o from jsonb_array_elements(p_data -> 'lines') with ordinality as t (e, o) loop
    if jsonb_typeof(v_line) <> 'object' then
      raise exception 'line %: expected an object', v_ord using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_line, array[
      'service_id', 'description', 'qty', 'unit_price', 'discount', 'tax_rate_id', 'price_includes_tax',
      'hsn_sac', 'staff_id']);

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
        'item_type', 'service', 'item_id', v_service.id,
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

    v_engine := v_engine || jsonb_build_array(jsonb_build_object(
      'unit_price', v_price, 'qty', v_line -> 'qty', 'discount', v_line -> 'discount',
      'tax_rate_id', v_rate_id, 'price_includes_tax', v_incl));
  end loop;

  -- GST, then the number: both inside this transaction.
  v_tax := app_private.compute_tax(p_tenant_id, v_branch_id, v_engine, v_pos);
  v_number := app_private.take_document_number(p_tenant_id, v_branch_id, 'invoice', now());

  insert into public.invoices (
    tenant_id, branch_id, customer_id, invoice_number, financial_year, invoice_date, doc_type, supply,
    place_of_supply, buyer_gstin, bill_to, seller, currency, tax_rounding, subtotal, discount_total,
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
    (v_tax ->> 'cgst_total')::numeric, (v_tax ->> 'sgst_total')::numeric, (v_tax ->> 'igst_total')::numeric,
    (v_tax ->> 'cess_total')::numeric, (v_tax ->> 'tax_total')::numeric, (v_tax ->> 'round_off')::numeric,
    (v_tax ->> 'grand_total')::numeric,
    case when (v_tax ->> 'grand_total')::numeric = 0 then 'paid' else 'unpaid' end,
    nullif(btrim(p_data ->> 'notes'), ''), v_key, v_user, v_user
  )
  returning id into v_id;

  insert into public.invoice_items (
    tenant_id, invoice_id, position, item_type, item_id, description, hsn_sac, staff_id, qty,
    unit_price, gross, discount, taxable_value, tax_rate_id, tax_rate, cess_rate, price_includes_tax,
    cgst, sgst, igst, cess, line_total
  )
  select p_tenant_id, v_id, m.o, m.e ->> 'item_type', (m.e ->> 'item_id')::uuid, m.e ->> 'description',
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
      'customer_id', v_customer.id, 'grand_total', v_tax -> 'grand_total', 'lines', jsonb_array_length(v_meta)));
  return v_id;
end;
$$;

-- ── cancel_invoice ─────────────────────────────────────────────────────────
-- The number stays used (it is part of the gap-free sequence). Refused once
-- payments were received (MZ020): refund them first.
create or replace function public.cancel_invoice(p_invoice_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_invoice public.invoices%rowtype;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_invoice from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'invoice not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_invoice.tenant_id, 'core.invoice.update', v_invoice.branch_id);
  perform app_private.require_active_tenant(v_invoice.tenant_id);
  if v_invoice.status = 'cancelled' then
    raise exception 'this invoice is already cancelled' using errcode = '22023';
  end if;
  if v_invoice.amount_paid > 0 then
    raise exception 'payments were received for this invoice' using errcode = 'MZ020',
      detail = json_build_object('amount_paid', v_invoice.amount_paid)::text;
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'give a reason for cancelling' using errcode = '22023';
  end if;

  update public.invoices set
    status = 'cancelled', cancelled_at = now(), cancelled_by = v_user, cancel_reason = btrim(p_reason),
    version = version + 1, updated_by = v_user
  where id = p_invoice_id;

  perform app_private.record_audit(v_invoice.tenant_id, 'user', v_user, 'invoice.cancelled', 'invoice',
    p_invoice_id::text, jsonb_build_object('invoice_number', v_invoice.invoice_number, 'reason', btrim(p_reason)));
end;
$$;

revoke all on function public.create_invoice(uuid, jsonb) from public, anon;
revoke all on function public.cancel_invoice(uuid, text) from public, anon;
grant execute on function public.create_invoice(uuid, jsonb) to authenticated;
grant execute on function public.cancel_invoice(uuid, text) to authenticated;
