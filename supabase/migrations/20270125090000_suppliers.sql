-- Task 13.4: suppliers (FR-INV-05), in the Inventory module.
--
--   suppliers  who the business buys from: name, code, contact, phone,
--              email, GSTIN and GST state, address, payment terms, notes.
--              Business-wide, like customers. Purchase orders, goods
--              receipts, supplier invoices and purchase returns (the next
--              tasks) refer to them.
--
-- The role matrix (§15) groups suppliers with purchase orders, so the
-- permissions are inventory.purchase_order.*: the Owner, Business Admin and
-- Inventory Manager manage them, a Branch Manager sees and adds them, the
-- Accountant sees them. Reads go through RLS; writes only through the
-- functions below, which need the Inventory module and audit (supplier.*).
-- A supplier that is no longer used is made inactive (kept for its history)
-- or removed (soft delete).

create table public.suppliers (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete restrict,
  -- Short reference, unique in the business: SUP-1, or their own (e.g. from Tally).
  code               text not null,
  name               text not null,
  contact_person     text,
  phone_e164         text,
  email              extensions.citext,
  gstin              text,
  -- The supplier's GST state (the GSTIN's first two digits when it has one):
  -- decides IGST or CGST + SGST on its bills.
  state_code         text,
  -- Same shape as tenants.address.
  address            jsonb not null default '{}'::jsonb,
  -- Days to pay a bill; null: not agreed.
  payment_terms_days integer,
  notes              text,
  -- Inactive: kept for its history, not offered for new purchases.
  is_active          boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  created_by         uuid references auth.users (id) on delete set null,
  updated_by         uuid references auth.users (id) on delete set null,
  deleted_at         timestamptz,

  constraint suppliers_tenant_id_id_key unique (tenant_id, id),
  constraint suppliers_name_length check (char_length(btrim(name)) between 1 and 200),
  constraint suppliers_code_format check (code ~ '^[A-Z0-9][A-Z0-9/_-]{0,19}$'),
  constraint suppliers_contact_length check (contact_person is null or char_length(contact_person) between 1 and 120),
  constraint suppliers_phone_format check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  constraint suppliers_email_format check (
    email is null or (char_length(email::text) <= 254 and email::text ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
  ),
  constraint suppliers_gstin_format check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  constraint suppliers_state_code_format check (state_code is null or state_code ~ '^[0-9]{2}$'),
  constraint suppliers_gstin_state check (gstin is null or state_code is null or left(gstin, 2) = state_code),
  constraint suppliers_address_shape check (app_private.address_problem(address) is null),
  constraint suppliers_payment_terms_range check (payment_terms_days is null or payment_terms_days between 0 and 365),
  constraint suppliers_notes_length check (notes is null or char_length(notes) <= 2000)
);

create unique index suppliers_code_key on public.suppliers (tenant_id, code) where deleted_at is null;
create unique index suppliers_name_key on public.suppliers (tenant_id, lower(name)) where deleted_at is null;
create unique index suppliers_gstin_key on public.suppliers (tenant_id, gstin)
  where gstin is not null and deleted_at is null;

comment on table public.suppliers is
  'Who the business buys from (FR-INV-05). Business-wide; soft delete. Written only by the supplier functions.';

grant select on public.suppliers to authenticated;
grant all on public.suppliers to service_role;
alter table public.suppliers enable row level security;

create trigger set_updated_at before update on public.suppliers
  for each row execute function app_private.set_updated_at();

create policy suppliers_select_permitted on public.suppliers
  for select to authenticated
  using (deleted_at is null
         and tenant_id in (select app_private.tenant_ids_with_permission('inventory.purchase_order.view')));

-- A member with an authenticator reaches nothing on a password alone (Task 11.9).
create policy mfa_verified on public.suppliers as restrictive for all to authenticated
  using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()));

-- ── Fields ─────────────────────────────────────────────────────────────────
create or replace function app_private.next_supplier_code(p_tenant_id uuid)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_n    integer;
  v_code text;
begin
  select count(*) + 1 into v_n from public.suppliers where tenant_id = p_tenant_id;
  loop
    v_code := 'SUP-' || v_n;
    exit when not exists (select 1 from public.suppliers
                          where tenant_id = p_tenant_id and code = v_code and deleted_at is null);
    v_n := v_n + 1;
  end loop;
  return v_code;
end;
$$;
revoke all on function app_private.next_supplier_code(uuid) from public;

-- Text from json: a string or null (22023 otherwise), trimmed; blank is null.
create or replace function app_private.json_text(p_fields jsonb, p_key text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(p_fields -> p_key) not in ('string', 'null') then
    raise exception '%: must be text', p_key using errcode = '22023';
  end if;
  return nullif(btrim(p_fields ->> p_key), '');
end;
$$;
revoke all on function app_private.json_text(jsonb, text) from public;

-- Applies the keys present in p_fields onto a supplier; 22023 with the field
-- first ("gstin: enter a valid 15-character GSTIN"). A supplier with a GSTIN
-- always has its GST state: a new GSTIN (without a state code) or a blank
-- state code takes the GSTIN's first two digits.
create or replace function app_private.apply_supplier_fields(p_row public.suppliers, p_fields jsonb)
returns public.suppliers
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_row     public.suppliers := p_row;
  v_problem text;
begin
  if p_fields ? 'name' then
    v_row.name := coalesce(app_private.json_text(p_fields, 'name'), '');
  end if;
  if p_fields ? 'code' then
    v_row.code := upper(coalesce(app_private.json_text(p_fields, 'code'), ''));
  end if;
  if p_fields ? 'contact_person' then
    v_row.contact_person := app_private.json_text(p_fields, 'contact_person');
  end if;
  if p_fields ? 'phone_e164' then
    v_row.phone_e164 := app_private.json_text(p_fields, 'phone_e164');
  end if;
  if p_fields ? 'email' then
    v_row.email := lower(app_private.json_text(p_fields, 'email'));
  end if;
  if p_fields ? 'gstin' then
    v_row.gstin := upper(app_private.json_text(p_fields, 'gstin'));
  end if;
  if p_fields ? 'state_code' then
    v_row.state_code := app_private.json_text(p_fields, 'state_code');
  elsif p_fields ? 'gstin' and v_row.gstin is not null then
    v_row.state_code := left(v_row.gstin, 2);
  end if;
  if p_fields ? 'address' then
    if jsonb_typeof(p_fields -> 'address') not in ('object', 'null') then
      raise exception 'address: must be an object' using errcode = '22023';
    end if;
    v_row.address := coalesce(nullif(p_fields -> 'address', 'null'::jsonb), '{}'::jsonb);
  end if;
  if p_fields ? 'payment_terms_days' then
    if jsonb_typeof(p_fields -> 'payment_terms_days') = 'null' then
      v_row.payment_terms_days := null;
    elsif jsonb_typeof(p_fields -> 'payment_terms_days') <> 'number'
          or (p_fields ->> 'payment_terms_days')::numeric not between 0 and 365
          or (p_fields ->> 'payment_terms_days')::numeric <> trunc((p_fields ->> 'payment_terms_days')::numeric) then
      raise exception 'payment_terms_days: use whole days from 0 to 365' using errcode = '22023';
    else
      v_row.payment_terms_days := (p_fields ->> 'payment_terms_days')::integer;
    end if;
  end if;
  if p_fields ? 'notes' then
    v_row.notes := app_private.json_text(p_fields, 'notes');
  end if;
  if p_fields ? 'is_active' then
    if jsonb_typeof(p_fields -> 'is_active') <> 'boolean' then
      raise exception 'is_active: must be true or false' using errcode = '22023';
    end if;
    v_row.is_active := (p_fields ->> 'is_active')::boolean;
  end if;

  if v_row.gstin is not null and v_row.state_code is null then
    v_row.state_code := left(v_row.gstin, 2);
  end if;

  if coalesce(char_length(v_row.name), 0) not between 1 and 200 then
    raise exception 'name: give the supplier a name of up to 200 characters' using errcode = '22023';
  end if;
  if coalesce(v_row.code, '') !~ '^[A-Z0-9][A-Z0-9/_-]{0,19}$' then
    raise exception 'code: use up to 20 letters, digits, /, _ or -' using errcode = '22023';
  end if;
  if char_length(v_row.contact_person) > 120 then
    raise exception 'contact_person: use up to 120 characters' using errcode = '22023';
  end if;
  if v_row.phone_e164 !~ '^\+[1-9][0-9]{6,14}$' then
    raise exception 'phone_e164: enter a valid phone number' using errcode = '22023';
  end if;
  if char_length(v_row.email::text) > 254 or v_row.email::text !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'email: enter a valid email address' using errcode = '22023';
  end if;
  if v_row.gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
    raise exception 'gstin: enter a valid 15-character GSTIN' using errcode = '22023';
  end if;
  if v_row.state_code !~ '^[0-9]{2}$' then
    raise exception 'state_code: use the 2-digit GST state code' using errcode = '22023';
  end if;
  if v_row.gstin is not null and v_row.state_code is not null and left(v_row.gstin, 2) <> v_row.state_code then
    raise exception 'state_code: the state code must match the GSTIN''s first 2 digits' using errcode = '22023';
  end if;
  v_problem := app_private.address_problem(v_row.address);
  if v_problem is not null then
    raise exception 'address: %', v_problem using errcode = '22023';
  end if;
  if char_length(v_row.notes) > 2000 then
    raise exception 'notes: use up to 2000 characters' using errcode = '22023';
  end if;
  return v_row;
end;
$$;
revoke all on function app_private.apply_supplier_fields(public.suppliers, jsonb) from public;

-- ── create_supplier ────────────────────────────────────────────────────────
-- p_data: name (required), code (blank: the next free SUP-n), contact_person,
-- phone_e164, email, gstin, state_code, address, payment_terms_days, notes,
-- is_active. Returns the id.
create or replace function public.create_supplier(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row  public.suppliers;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'inventory.purchase_order.create');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.require_inventory_module(p_tenant_id);
  perform app_private.reject_unknown_keys(p_data, array[
    'name', 'code', 'contact_person', 'phone_e164', 'email', 'gstin', 'state_code', 'address',
    'payment_terms_days', 'notes', 'is_active']);

  -- One at a time per business: the next code. (Duplicate names, codes and
  -- GSTINs break the unique indexes: 23505.)
  perform 1 from public.tenants where id = p_tenant_id for update;

  v_row.tenant_id := p_tenant_id;
  v_row.address := '{}'::jsonb;
  v_row.is_active := true;
  v_row.code := app_private.next_supplier_code(p_tenant_id);
  if nullif(btrim(coalesce(p_data ->> 'code', '')), '') is null then
    v_row := app_private.apply_supplier_fields(v_row, p_data - 'code');
  else
    v_row := app_private.apply_supplier_fields(v_row, p_data);
  end if;

  insert into public.suppliers (
    tenant_id, code, name, contact_person, phone_e164, email, gstin, state_code, address,
    payment_terms_days, notes, is_active, created_by, updated_by
  ) values (
    p_tenant_id, v_row.code, v_row.name, v_row.contact_person, v_row.phone_e164, v_row.email, v_row.gstin,
    v_row.state_code, v_row.address, v_row.payment_terms_days, v_row.notes, v_row.is_active, v_user, v_user
  )
  returning * into v_row;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'supplier.created', 'supplier',
    v_row.id::text, jsonb_build_object('after', to_jsonb(v_row)));
  return v_row.id;
end;
$$;

-- ── update_supplier ────────────────────────────────────────────────────────
-- p_changes: any create field; absent keys are kept, null or blank clears an
-- optional one (the code and name can't be cleared).
create or replace function public.update_supplier(p_supplier_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.suppliers;
  v_row    public.suppliers;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.suppliers where id = p_supplier_id and deleted_at is null;
  if not found then
    raise exception 'supplier not found' using errcode = 'P0002';
  end if;
  perform app_private.require_permission(v_before.tenant_id, 'inventory.purchase_order.update');
  perform app_private.require_active_tenant(v_before.tenant_id);
  perform app_private.require_inventory_module(v_before.tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array[
    'name', 'code', 'contact_person', 'phone_e164', 'email', 'gstin', 'state_code', 'address',
    'payment_terms_days', 'notes', 'is_active']);

  perform 1 from public.tenants where id = v_before.tenant_id for update;
  select * into v_before from public.suppliers where id = p_supplier_id and deleted_at is null for update;
  if not found then
    raise exception 'supplier not found' using errcode = 'P0002';
  end if;

  v_row := app_private.apply_supplier_fields(v_before, p_changes);

  update public.suppliers s set
    code = v_row.code, name = v_row.name, contact_person = v_row.contact_person,
    phone_e164 = v_row.phone_e164, email = v_row.email, gstin = v_row.gstin,
    state_code = v_row.state_code, address = v_row.address,
    payment_terms_days = v_row.payment_terms_days, notes = v_row.notes,
    is_active = v_row.is_active, updated_by = v_user
  where s.id = p_supplier_id
  returning * into v_row;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'supplier.updated', 'supplier',
    p_supplier_id::text, jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_row)));
end;
$$;

-- ── delete_supplier ────────────────────────────────────────────────────────
-- Soft delete: hidden everywhere; its name, code and GSTIN are free again.
-- (Purchase documents that point at it keep working; a supplier with open
-- purchase orders will be refused once they exist.)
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

  update public.suppliers set deleted_at = now(), updated_by = v_user where id = p_supplier_id;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'supplier.deleted', 'supplier',
    p_supplier_id::text, jsonb_build_object('before', to_jsonb(v_before)));
end;
$$;

revoke all on function public.create_supplier(uuid, jsonb) from public, anon;
revoke all on function public.update_supplier(uuid, jsonb) from public, anon;
revoke all on function public.delete_supplier(uuid) from public, anon;
grant execute on function public.create_supplier(uuid, jsonb) to authenticated;
grant execute on function public.update_supplier(uuid, jsonb) to authenticated;
grant execute on function public.delete_supplier(uuid) to authenticated;

-- ── Data export and account deletion ──────────────────────────────────────
insert into app_private.data_export_tables (table_name, included, drop_columns, row_filter, note) values
  ('suppliers', true, '{}', null, 'suppliers');
