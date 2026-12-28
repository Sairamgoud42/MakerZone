-- Phase 11 · Task 11.2: memberships (FR-SAL-03, §24.5 `memberships`,
-- `customer_memberships`, `membership_redemptions`).
--
-- Paid for now, used later, until an end date. Two kinds:
--   sessions  a number of sessions of chosen services ("10 facials")
--   value     a balance to spend on bills ("pay ₹5,000, get ₹6,000")
--
--   memberships                   what is sold; soft delete
--   membership_services           sessions: how many of each service
--   customer_memberships          one a customer bought: a copy of what was sold
--   customer_membership_services  its sessions, and how many are used
--   membership_redemptions        the ledger: every use, and every give-back
--
-- Selling: a create_invoice line { membership_id }, to a customer. It can be
-- used while that invoice is paid in full, up to and including expires_on
-- (counted from the day it was sold). Its state is worked out from the invoice
-- and the date, never stored. Once used, the invoice can't stop being paid
-- (MZ027): undo the uses first.
--
-- Using: a session is a create_invoice line { service_id,
-- customer_membership_id }, billed at 0; a balance is a payment with the
-- method membership. Cancelling the bill, or reversing the payment, gives the
-- sessions or the money back.
--
-- GST: sessions are a known service, so they are taxed when sold, and the
-- lines that use them are 0. A balance is not (its rate isn't known yet): it is
-- sold without tax, and the bills it pays are taxed as usual.
--
-- Money: a balance spent was collected when the membership was sold, so
-- membership payments are left out of what was collected (payment_summary and
-- the daily summaries).
--
-- Permissions: the catalogue's (core.service.*) for what is sold,
-- core.customer.view for what customers hold, and those of the bill or the
-- payment to sell and to use. Needs the Salon module.

-- ── public.memberships ─────────────────────────────────────────────────────
create table public.memberships (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete restrict,
  name               text not null,
  description        text,
  -- sessions · value; fixed once added
  kind               text not null,
  price              numeric(12, 2) not null,
  -- value: what the customer can spend.
  credit             numeric(12, 2),
  validity_days      integer not null,
  -- sessions only: a balance is taxed when it is spent.
  tax_rate_id        uuid,
  price_includes_tax boolean,
  sac_code           text,
  is_active          boolean not null default true,
  created_at         timestamptz not null default now(),
  created_by         uuid references auth.users (id) on delete set null,
  updated_at         timestamptz not null default now(),
  updated_by         uuid references auth.users (id) on delete set null,
  deleted_at         timestamptz,

  constraint memberships_tenant_id_id_key unique (tenant_id, id),
  constraint memberships_tax_rate_fkey foreign key (tenant_id, tax_rate_id)
    references public.tax_rates (tenant_id, id) on delete restrict,
  constraint memberships_name_length check (char_length(btrim(name)) between 1 and 60),
  constraint memberships_description_length check (char_length(description) <= 1000),
  constraint memberships_kind_check check (kind in ('sessions', 'value')),
  constraint memberships_price_range check (price between 0 and 10000000),
  constraint memberships_credit check (
    (kind = 'sessions' and credit is null)
    or (kind = 'value' and credit is not null and credit > 0 and credit <= 10000000)
  ),
  constraint memberships_value_untaxed check (
    kind = 'sessions' or (tax_rate_id is null and price_includes_tax is null and sac_code is null)
  ),
  constraint memberships_validity_range check (validity_days between 1 and 3650),
  constraint memberships_sac_format check (sac_code ~ '^[0-9]{4,8}$')
);

create unique index memberships_name_key on public.memberships (tenant_id, lower(name)) where deleted_at is null;
create index memberships_tax_rate_idx on public.memberships (tenant_id, tax_rate_id) where tax_rate_id is not null;

create trigger set_updated_at before update on public.memberships
  for each row execute function app_private.set_updated_at();

comment on table public.memberships is
  'Prepaid sessions or a prepaid balance, as sold (FR-SAL-03, Task 11.2). Soft delete.';

-- ── public.membership_services ─────────────────────────────────────────────
create table public.membership_services (
  tenant_id     uuid not null references public.tenants (id) on delete restrict,
  membership_id uuid not null,
  service_id    uuid not null,
  position      smallint not null,
  sessions      smallint not null,

  constraint membership_services_pkey primary key (tenant_id, membership_id, service_id),
  constraint membership_services_membership_fkey foreign key (tenant_id, membership_id)
    references public.memberships (tenant_id, id) on delete cascade,
  constraint membership_services_service_fkey foreign key (tenant_id, service_id)
    references public.services (tenant_id, id) on delete restrict,
  constraint membership_services_position_key unique (membership_id, position),
  constraint membership_services_sessions_range check (sessions between 1 and 100)
);

create index membership_services_service_idx on public.membership_services (tenant_id, service_id);

comment on table public.membership_services is 'The sessions in a membership: how many of each service.';

-- ── Invoice lines selling a membership ─────────────────────────────────────
alter table public.invoice_items
  add column membership_id uuid,
  add constraint invoice_items_membership_fkey foreign key (tenant_id, membership_id)
    references public.memberships (tenant_id, id) on delete restrict,
  drop constraint invoice_items_item_type_check,
  add constraint invoice_items_item_type_check check (
    (item_type = 'service' and item_id is not null and membership_id is null)
    or (item_type = 'custom' and item_id is null and membership_id is null)
    or (item_type = 'membership' and item_id is null and membership_id is not null)
  );

create index invoice_items_membership_idx on public.invoice_items (tenant_id, membership_id)
  where membership_id is not null;

-- ── public.customer_memberships ────────────────────────────────────────────
create table public.customer_memberships (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete restrict,
  membership_id   uuid not null,
  customer_id     uuid not null,
  -- The bill it was sold on, and its line.
  invoice_id      uuid not null,
  invoice_item_id uuid not null,
  -- As sold: changing the membership later doesn't change these.
  name            text not null,
  kind            text not null,
  credit          numeric(12, 2),
  balance         numeric(12, 2),
  starts_on       date not null,
  -- The last day it can be used.
  expires_on      date not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint customer_memberships_tenant_id_id_key unique (tenant_id, id),
  constraint customer_memberships_membership_fkey foreign key (tenant_id, membership_id)
    references public.memberships (tenant_id, id) on delete restrict,
  constraint customer_memberships_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete restrict,
  constraint customer_memberships_invoice_fkey foreign key (tenant_id, invoice_id)
    references public.invoices (tenant_id, id) on delete restrict,
  constraint customer_memberships_invoice_item_fkey foreign key (tenant_id, invoice_item_id)
    references public.invoice_items (tenant_id, id) on delete restrict,
  constraint customer_memberships_invoice_item_key unique (tenant_id, invoice_item_id),
  constraint customer_memberships_kind_check check (kind in ('sessions', 'value')),
  constraint customer_memberships_balance check (
    (kind = 'sessions' and credit is null and balance is null)
    or (kind = 'value' and credit is not null and balance is not null and balance between 0 and credit)
  ),
  constraint customer_memberships_dates check (expires_on >= starts_on)
);

create index customer_memberships_customer_idx on public.customer_memberships (tenant_id, customer_id);
create index customer_memberships_membership_idx on public.customer_memberships (tenant_id, membership_id);
create index customer_memberships_invoice_idx on public.customer_memberships (tenant_id, invoice_id);

create trigger set_updated_at before update on public.customer_memberships
  for each row execute function app_private.set_updated_at();

comment on table public.customer_memberships is
  'Memberships customers bought. Usable while the invoice is paid, up to expires_on (Task 11.2).';

-- ── public.customer_membership_services ────────────────────────────────────
create table public.customer_membership_services (
  tenant_id              uuid not null references public.tenants (id) on delete restrict,
  customer_membership_id uuid not null,
  service_id             uuid not null,
  position               smallint not null,
  sessions               smallint not null,
  used                   smallint not null default 0,

  constraint customer_membership_services_pkey primary key (tenant_id, customer_membership_id, service_id),
  constraint customer_membership_services_membership_fkey foreign key (tenant_id, customer_membership_id)
    references public.customer_memberships (tenant_id, id) on delete cascade,
  constraint customer_membership_services_service_fkey foreign key (tenant_id, service_id)
    references public.services (tenant_id, id) on delete restrict,
  constraint customer_membership_services_used check (used between 0 and sessions)
);

create index customer_membership_services_service_idx
  on public.customer_membership_services (tenant_id, service_id);

comment on table public.customer_membership_services is 'The sessions of a customer''s membership, and how many are used.';

-- ── Payments from a membership ─────────────────────────────────────────────
alter table public.payments
  add column customer_membership_id uuid,
  add constraint payments_membership_fkey foreign key (tenant_id, customer_membership_id)
    references public.customer_memberships (tenant_id, id) on delete restrict,
  drop constraint payments_method_check,
  add constraint payments_method_check check (
    method in ('cash', 'upi', 'card', 'bank_transfer', 'cheque', 'online', 'other', 'membership')
  ),
  add constraint payments_membership_method check ((method = 'membership') = (customer_membership_id is not null));

create index payments_membership_idx on public.payments (tenant_id, customer_membership_id)
  where customer_membership_id is not null;

-- ── public.membership_redemptions ──────────────────────────────────────────
-- Never changed or deleted: a use that is undone gets a second row giving it back.
create table public.membership_redemptions (
  id                     uuid primary key default gen_random_uuid(),
  tenant_id              uuid not null references public.tenants (id) on delete restrict,
  customer_membership_id uuid not null,
  branch_id              uuid not null,
  -- redeemed · restored (gives restores_id back)
  entry                  text not null,
  -- Sessions of a service, or an amount of the balance.
  service_id             uuid,
  sessions               smallint,
  amount                 numeric(12, 2),
  invoice_id             uuid not null,
  invoice_item_id        uuid,
  payment_id             uuid,
  restores_id            uuid,
  created_at             timestamptz not null default now(),
  created_by             uuid references auth.users (id) on delete set null,

  constraint membership_redemptions_tenant_id_id_key unique (tenant_id, id),
  constraint membership_redemptions_membership_fkey foreign key (tenant_id, customer_membership_id)
    references public.customer_memberships (tenant_id, id) on delete restrict,
  constraint membership_redemptions_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete restrict,
  constraint membership_redemptions_service_fkey foreign key (tenant_id, service_id)
    references public.services (tenant_id, id) on delete restrict,
  constraint membership_redemptions_invoice_fkey foreign key (tenant_id, invoice_id)
    references public.invoices (tenant_id, id) on delete restrict,
  constraint membership_redemptions_invoice_item_fkey foreign key (tenant_id, invoice_item_id)
    references public.invoice_items (tenant_id, id) on delete restrict,
  constraint membership_redemptions_payment_fkey foreign key (tenant_id, payment_id)
    references public.payments (tenant_id, id) on delete restrict,
  constraint membership_redemptions_restores_fkey foreign key (tenant_id, restores_id)
    references public.membership_redemptions (tenant_id, id) on delete restrict,
  -- A use is given back once.
  constraint membership_redemptions_restores_key unique (tenant_id, restores_id),
  constraint membership_redemptions_entry_check check (
    (entry = 'redeemed' and restores_id is null) or (entry = 'restored' and restores_id is not null)
  ),
  constraint membership_redemptions_what check (
    (service_id is not null and sessions is not null and sessions > 0 and invoice_item_id is not null
     and amount is null and payment_id is null)
    or (amount is not null and amount > 0 and payment_id is not null
        and service_id is null and sessions is null and invoice_item_id is null)
  )
);

create index membership_redemptions_membership_idx
  on public.membership_redemptions (tenant_id, customer_membership_id, created_at);
create index membership_redemptions_branch_idx on public.membership_redemptions (tenant_id, branch_id);
create index membership_redemptions_service_idx on public.membership_redemptions (tenant_id, service_id)
  where service_id is not null;
create index membership_redemptions_invoice_idx on public.membership_redemptions (tenant_id, invoice_id);
create index membership_redemptions_invoice_item_idx on public.membership_redemptions (tenant_id, invoice_item_id)
  where invoice_item_id is not null;
create index membership_redemptions_payment_idx on public.membership_redemptions (tenant_id, payment_id)
  where payment_id is not null;

comment on table public.membership_redemptions is
  'Every use of a customer''s membership, and every use given back (append-only, Task 11.2).';

-- ── RLS ────────────────────────────────────────────────────────────────────
alter table public.memberships enable row level security;
alter table public.membership_services enable row level security;
alter table public.customer_memberships enable row level security;
alter table public.customer_membership_services enable row level security;
alter table public.membership_redemptions enable row level security;

revoke all on public.memberships, public.membership_services, public.customer_memberships,
  public.customer_membership_services, public.membership_redemptions from authenticated, anon;
grant select on public.memberships, public.membership_services, public.customer_memberships,
  public.customer_membership_services, public.membership_redemptions to authenticated;
grant select, insert, update, delete on public.memberships, public.membership_services,
  public.customer_memberships, public.customer_membership_services, public.membership_redemptions to service_role;

create policy memberships_select_permitted on public.memberships
  for select to authenticated
  using (deleted_at is null
         and tenant_id in (select app_private.tenant_ids_with_permission('core.service.view')));
create policy membership_services_select_permitted on public.membership_services
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('core.service.view')));
create policy customer_memberships_select_permitted on public.customer_memberships
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('core.customer.view')));
create policy customer_membership_services_select_permitted on public.customer_membership_services
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('core.customer.view')));
create policy membership_redemptions_select_permitted on public.membership_redemptions
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('core.customer.view')));

-- ── Helpers: what is sold ──────────────────────────────────────────────────
-- As in 20270102090000; the message no longer names packages.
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
    raise exception 'this needs the Salon Management module' using errcode = '22023';
  end if;
end;
$$;

-- Applies membership fields from json onto a row (keys present only) and
-- checks them: 22023 with a readable message.
create or replace function app_private.apply_membership_fields(p_row public.memberships, p_fields jsonb)
returns public.memberships
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row public.memberships := p_row;
  v_key text;
begin
  foreach v_key in array array['name', 'description', 'sac_code'] loop
    if p_fields ? v_key and jsonb_typeof(p_fields -> v_key) not in ('string', 'null') then
      raise exception '%: expected text', v_key using errcode = '22023';
    end if;
  end loop;
  if p_fields ? 'name' then v_row.name := btrim(p_fields ->> 'name'); end if;
  if p_fields ? 'description' then v_row.description := nullif(btrim(p_fields ->> 'description'), ''); end if;
  if p_fields ? 'sac_code' then v_row.sac_code := nullif(btrim(p_fields ->> 'sac_code'), ''); end if;
  if p_fields ? 'price' then v_row.price := app_private.json_money(p_fields -> 'price'); end if;
  if p_fields ? 'credit' then v_row.credit := app_private.json_money(p_fields -> 'credit'); end if;
  if p_fields ? 'validity_days' then
    if not app_private.json_whole_number_between(p_fields -> 'validity_days', 1, 3650) then
      raise exception 'validity_days: use 1 to 3650 days' using errcode = '22023';
    end if;
    v_row.validity_days := (p_fields ->> 'validity_days')::integer;
  end if;
  if p_fields ? 'tax_rate_id' and nullif(btrim(p_fields ->> 'tax_rate_id'), '')::uuid is distinct from v_row.tax_rate_id then
    v_row.tax_rate_id := app_private.tax_rate_of(v_row.tenant_id, p_fields -> 'tax_rate_id');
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
    raise exception 'name: give the membership a name of up to 60 characters' using errcode = '22023';
  end if;
  if char_length(v_row.description) > 1000 then
    raise exception 'description: use up to 1000 characters' using errcode = '22023';
  end if;
  if v_row.price is null or v_row.price not between 0 and 10000000 then
    raise exception 'price: enter a price from 0 to 1,00,00,000' using errcode = '22023';
  end if;
  if v_row.validity_days is null then
    raise exception 'validity_days: use 1 to 3650 days' using errcode = '22023';
  end if;
  if v_row.kind = 'value' then
    if v_row.credit is null or v_row.credit <= 0 or v_row.credit > 10000000 then
      raise exception 'credit: enter what the customer can spend, up to 1,00,00,000' using errcode = '22023';
    end if;
    if v_row.tax_rate_id is not null or v_row.price_includes_tax is not null or v_row.sac_code is not null then
      raise exception 'a balance is sold without tax; the bills it pays are taxed' using errcode = '22023';
    end if;
  elsif v_row.credit is not null then
    raise exception 'credit: only a balance membership has an amount to spend' using errcode = '22023';
  end if;
  if v_row.sac_code !~ '^[0-9]{4,8}$' then
    raise exception 'sac_code: use a 4 to 8 digit code' using errcode = '22023';
  end if;
  return v_row;
end;
$$;

-- A membership's sessions as json: [{ service_id, sessions }], in order.
create or replace function app_private.membership_services_json(p_tenant_id uuid, p_membership_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('service_id', s.service_id, 'sessions', s.sessions)
                            order by s.position), '[]')
  from public.membership_services s
  where s.tenant_id = p_tenant_id and s.membership_id = p_membership_id
$$;

-- Makes p_services ([{ service_id, sessions }]) the membership's sessions.
-- Each is a live service of the business, locked (share) until commit.
create or replace function app_private.set_membership_services(
  p_tenant_id uuid, p_membership_id uuid, p_kind text, p_services jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_ord  bigint;
begin
  if p_kind = 'value' then
    if coalesce(p_services, '[]'::jsonb) not in ('[]'::jsonb, 'null'::jsonb) then
      raise exception 'services: a balance is spent on any service' using errcode = '22023';
    end if;
    return;
  end if;
  if p_services is null or jsonb_typeof(p_services) <> 'array'
     or jsonb_array_length(p_services) not between 1 and 20 then
    raise exception 'services: choose 1 to 20 services' using errcode = '22023';
  end if;
  for v_item, v_ord in select t.e, t.o from jsonb_array_elements(p_services) with ordinality as t (e, o) loop
    perform app_private.reject_unknown_keys(v_item, array['service_id', 'sessions']);
    perform 1 from public.services
    where tenant_id = p_tenant_id and id = app_private.json_uuid(v_item -> 'service_id') and deleted_at is null
    for share;
    if not found then
      raise exception 'services: choose a service of this business (service %)', v_ord using errcode = '22023';
    end if;
    if v_item -> 'sessions' is null
       or not app_private.json_whole_number_between(v_item -> 'sessions', 1, 100) then
      raise exception 'services: give 1 to 100 sessions of each (service %)', v_ord using errcode = '22023';
    end if;
  end loop;
  if (select count(distinct app_private.json_uuid(e -> 'service_id')) from jsonb_array_elements(p_services) e)
     <> jsonb_array_length(p_services) then
    raise exception 'services: list each service once, with its sessions' using errcode = '22023';
  end if;

  delete from public.membership_services where tenant_id = p_tenant_id and membership_id = p_membership_id;
  insert into public.membership_services (tenant_id, membership_id, service_id, position, sessions)
  select p_tenant_id, p_membership_id, app_private.json_uuid(t.e -> 'service_id'), t.o, (t.e ->> 'sessions')::integer
  from jsonb_array_elements(p_services) with ordinality as t (e, o);
end;
$$;

revoke all on function app_private.apply_membership_fields(public.memberships, jsonb) from public;
revoke all on function app_private.membership_services_json(uuid, uuid) from public;
revoke all on function app_private.set_membership_services(uuid, uuid, text, jsonb) from public;

-- ── create_membership ──────────────────────────────────────────────────────
-- p_data: { kind, name, description?, price, validity_days, is_active?,
--           sessions: services: [{ service_id, sessions }], tax_rate_id?,
--                     price_includes_tax?, sac_code?
--           value:    credit }
create or replace function public.create_membership(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row  public.memberships;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'core.service.create');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.require_salon_module(p_tenant_id);
  perform app_private.reject_unknown_keys(p_data, array[
    'kind', 'name', 'description', 'price', 'credit', 'validity_days', 'tax_rate_id', 'price_includes_tax',
    'sac_code', 'is_active', 'services']);
  if coalesce(p_data ->> 'kind', '') not in ('sessions', 'value') then
    raise exception 'kind: choose sessions or value' using errcode = '22023';
  end if;
  v_row.tenant_id := p_tenant_id;
  v_row.kind := p_data ->> 'kind';
  v_row.is_active := true;
  v_row := app_private.apply_membership_fields(v_row, p_data);
  if (select count(*) from public.memberships where tenant_id = p_tenant_id and deleted_at is null) >= 200 then
    raise exception 'a business has at most 200 memberships' using errcode = '22023';
  end if;

  insert into public.memberships (tenant_id, name, description, kind, price, credit, validity_days, tax_rate_id,
                                  price_includes_tax, sac_code, is_active, created_by, updated_by)
  values (p_tenant_id, v_row.name, v_row.description, v_row.kind, v_row.price, v_row.credit, v_row.validity_days,
          v_row.tax_rate_id, v_row.price_includes_tax, v_row.sac_code, v_row.is_active, v_user, v_user)
  returning * into v_row;
  perform app_private.set_membership_services(p_tenant_id, v_row.id, v_row.kind, p_data -> 'services');

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'membership.created', 'membership', v_row.id::text,
    jsonb_build_object('after', to_jsonb(v_row) || jsonb_build_object(
      'services', app_private.membership_services_json(p_tenant_id, v_row.id))));
  return v_row.id;
end;
$$;

-- ── update_membership ──────────────────────────────────────────────────────
-- p_changes: any of create_membership's fields but kind; absent keys are kept.
-- services replaces the whole list. Memberships already sold don't change.
create or replace function public.update_membership(p_membership_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user            uuid := (select auth.uid());
  v_before          public.memberships;
  v_after           public.memberships;
  v_services_before jsonb;
  v_services_after  jsonb;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.memberships
  where id = p_membership_id and deleted_at is null
    and tenant_id in (select app_private.current_user_tenant_ids())
  for update;
  if not found then
    raise exception 'membership not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'core.service.update');
  perform app_private.require_active_tenant(v_before.tenant_id);
  perform app_private.require_salon_module(v_before.tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array[
    'name', 'description', 'price', 'credit', 'validity_days', 'tax_rate_id', 'price_includes_tax', 'sac_code',
    'is_active', 'services']);
  v_after := app_private.apply_membership_fields(v_before, p_changes);

  v_services_before := app_private.membership_services_json(v_before.tenant_id, p_membership_id);
  if p_changes ? 'services' then
    perform app_private.set_membership_services(v_before.tenant_id, p_membership_id, v_before.kind,
      p_changes -> 'services');
  end if;
  v_services_after := app_private.membership_services_json(v_before.tenant_id, p_membership_id);
  if v_before is not distinct from v_after and v_services_before = v_services_after then
    return;
  end if;

  update public.memberships
  set name = v_after.name, description = v_after.description, price = v_after.price, credit = v_after.credit,
      validity_days = v_after.validity_days, tax_rate_id = v_after.tax_rate_id,
      price_includes_tax = v_after.price_includes_tax, sac_code = v_after.sac_code,
      is_active = v_after.is_active, updated_by = v_user
  where id = p_membership_id
  returning * into v_after;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'membership.updated', 'membership',
    p_membership_id::text, jsonb_build_object(
      'before', to_jsonb(v_before) || jsonb_build_object('services', v_services_before),
      'after', to_jsonb(v_after) || jsonb_build_object('services', v_services_after)));
end;
$$;

-- ── delete_membership ──────────────────────────────────────────────────────
-- Soft: no longer sold, and its name is free again. Customers keep theirs.
create or replace function public.delete_membership(p_membership_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.memberships;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.memberships
  where id = p_membership_id and deleted_at is null
    and tenant_id in (select app_private.current_user_tenant_ids())
  for update;
  if not found then
    raise exception 'membership not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'core.service.delete');
  perform app_private.require_active_tenant(v_before.tenant_id);

  update public.memberships set deleted_at = now(), updated_by = v_user where id = p_membership_id;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'membership.deleted', 'membership',
    p_membership_id::text, jsonb_build_object('before', to_jsonb(v_before) || jsonb_build_object(
      'services', app_private.membership_services_json(v_before.tenant_id, p_membership_id))));
end;
$$;

-- ── Helpers: selling and using ─────────────────────────────────────────────
-- The business's date.
create or replace function app_private.business_today(p_tenant_id uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select (now() at time zone coalesce(
    (select s.timezone from public.tenant_settings s where s.tenant_id = p_tenant_id), 'Asia/Kolkata'))::date
$$;

-- The membership a bill line { membership_id, qty?, discount?,
-- discount_percent?, staff_id? } sells, checked and locked (share).
create or replace function app_private.membership_for_sale(
  p_tenant_id uuid, p_customer_id uuid, p_line jsonb, p_ord bigint
)
returns public.memberships
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row     public.memberships;
  v_removed text;
begin
  perform app_private.require_salon_module(p_tenant_id);
  perform app_private.reject_unknown_keys(p_line, array[
    'membership_id', 'qty', 'discount', 'discount_percent', 'staff_id']);
  select * into v_row from public.memberships
  where tenant_id = p_tenant_id and id = app_private.json_uuid(p_line -> 'membership_id')
    and deleted_at is null and is_active
  for share;
  if not found then
    raise exception 'line %: choose a membership of this business that is on sale', p_ord using errcode = '22023';
  end if;
  if p_customer_id is null then
    raise exception 'line %: choose the customer who is buying %', p_ord, v_row.name using errcode = '22023';
  end if;
  if not app_private.json_whole_number_between(p_line -> 'qty', 1, 1) then
    raise exception 'line %: sell one membership per line', p_ord using errcode = '22023';
  end if;
  select min(s.name) into v_removed
  from public.membership_services ms
  join public.services s on s.tenant_id = ms.tenant_id and s.id = ms.service_id
  where ms.tenant_id = p_tenant_id and ms.membership_id = v_row.id and s.deleted_at is not null;
  if v_removed is not null then
    raise exception 'line %: % can''t be sold: % is no longer in the catalogue', p_ord, v_row.name, v_removed
      using errcode = '22023';
  end if;
  return v_row;
end;
$$;

-- A customer's membership that can be used now, locked until commit. Its
-- invoice is locked first (share), so it can't stop being paid meanwhile.
-- p_where starts the messages: "line 2", "payment 1".
create or replace function app_private.lock_customer_membership(
  p_tenant_id uuid, p_customer_id uuid, p_id uuid, p_where text
)
returns public.customer_memberships
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row    public.customer_memberships;
  v_status text;
begin
  perform app_private.require_salon_module(p_tenant_id);
  select * into v_row from public.customer_memberships
  where tenant_id = p_tenant_id and id = p_id and customer_id = p_customer_id;
  if not found then
    raise exception '%: choose a membership of the customer being billed', p_where using errcode = '22023';
  end if;
  select i.status into v_status from public.invoices i
  where i.tenant_id = p_tenant_id and i.id = v_row.invoice_id
  for share;
  select * into v_row from public.customer_memberships where id = p_id for update;

  if v_status = 'cancelled' then
    raise exception '%: % was cancelled', p_where, v_row.name using errcode = '22023';
  end if;
  if v_status <> 'paid' then
    raise exception '%: % is not paid for yet', p_where, v_row.name using errcode = '22023';
  end if;
  if v_row.expires_on < app_private.business_today(p_tenant_id) then
    raise exception '%: % ended on %', p_where, v_row.name, to_char(v_row.expires_on, 'FMDD Mon YYYY')
      using errcode = '22023';
  end if;
  return v_row;
end;
$$;

-- After create_invoice saved the lines (p_meta, in order): gives the customer
-- the memberships sold, and takes the sessions used.
create or replace function app_private.apply_membership_lines(p_invoice_id uuid, p_meta jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_invoice public.invoices;
  v_line    jsonb;
  v_ord     bigint;
  v_item    public.invoice_items;
  v_plan    public.memberships;
  v_id      uuid;
  v_name    text;
  v_left    integer;
begin
  select * into v_invoice from public.invoices where id = p_invoice_id;
  for v_line, v_ord in
    select t.e, t.o from jsonb_array_elements(p_meta) with ordinality as t (e, o)
    where t.e ->> 'membership_id' is not null or t.e ->> 'customer_membership_id' is not null
    order by t.o
  loop
    select * into v_item from public.invoice_items where invoice_id = p_invoice_id and position = v_ord;

    if v_line ->> 'membership_id' is not null then
      select * into v_plan from public.memberships
      where tenant_id = v_invoice.tenant_id and id = (v_line ->> 'membership_id')::uuid;
      insert into public.customer_memberships (tenant_id, membership_id, customer_id, invoice_id, invoice_item_id,
                                               name, kind, credit, balance, starts_on, expires_on)
      values (v_invoice.tenant_id, v_plan.id, v_invoice.customer_id, v_invoice.id, v_item.id,
              v_plan.name, v_plan.kind, v_plan.credit, v_plan.credit, v_invoice.invoice_date,
              v_invoice.invoice_date + v_plan.validity_days)
      returning id into v_id;
      insert into public.customer_membership_services
        (tenant_id, customer_membership_id, service_id, position, sessions)
      select s.tenant_id, v_id, s.service_id, s.position, s.sessions
      from public.membership_services s
      where s.tenant_id = v_invoice.tenant_id and s.membership_id = v_plan.id;
      perform app_private.record_audit(v_invoice.tenant_id, 'user', v_user, 'membership.sold',
        'customer_membership', v_id::text, jsonb_build_object('membership_id', v_plan.id, 'name', v_plan.name,
          'customer_id', v_invoice.customer_id, 'invoice_id', v_invoice.id,
          'invoice_number', v_invoice.invoice_number));
    else
      v_id := (v_line ->> 'customer_membership_id')::uuid;
      update public.customer_membership_services
      set used = used + v_item.qty::integer
      where tenant_id = v_invoice.tenant_id and customer_membership_id = v_id and service_id = v_item.item_id
        and sessions - used >= v_item.qty;
      if not found then
        select cm.name, coalesce(cs.sessions - cs.used, 0) into v_name, v_left
        from public.customer_memberships cm
        left join public.customer_membership_services cs
          on cs.tenant_id = cm.tenant_id and cs.customer_membership_id = cm.id and cs.service_id = v_item.item_id
        where cm.id = v_id;
        raise exception 'line %: % has % left of this service', v_ord, v_name,
          case v_left when 0 then 'no sessions' when 1 then '1 session' else v_left || ' sessions' end
          using errcode = '22023';
      end if;
      insert into public.membership_redemptions (tenant_id, customer_membership_id, branch_id, entry, service_id,
                                                 sessions, invoice_id, invoice_item_id, created_by)
      values (v_invoice.tenant_id, v_id, v_invoice.branch_id, 'redeemed', v_item.item_id,
              v_item.qty::integer, v_invoice.id, v_item.id, v_user);
    end if;
  end loop;
end;
$$;

-- Gives back the uses of an invoice's lines (p_payment_id null) or of one
-- payment, once.
create or replace function app_private.restore_membership_uses(
  p_tenant_id uuid, p_invoice_id uuid, p_payment_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_use public.membership_redemptions;
begin
  for v_use in
    select r.* from public.membership_redemptions r
    where r.tenant_id = p_tenant_id and r.invoice_id = p_invoice_id and r.entry = 'redeemed'
      and r.payment_id is not distinct from p_payment_id
      and not exists (select 1 from public.membership_redemptions b
                      where b.tenant_id = r.tenant_id and b.restores_id = r.id)
    order by r.customer_membership_id, r.id
  loop
    if v_use.payment_id is not null then
      update public.customer_memberships set balance = balance + v_use.amount
      where tenant_id = p_tenant_id and id = v_use.customer_membership_id;
    else
      -- The membership's row first, as when a session is used.
      perform 1 from public.customer_memberships
      where tenant_id = p_tenant_id and id = v_use.customer_membership_id for update;
      update public.customer_membership_services set used = used - v_use.sessions
      where tenant_id = p_tenant_id and customer_membership_id = v_use.customer_membership_id
        and service_id = v_use.service_id;
    end if;
    insert into public.membership_redemptions (tenant_id, customer_membership_id, branch_id, entry, service_id,
                                               sessions, amount, invoice_id, invoice_item_id, payment_id,
                                               restores_id, created_by)
    values (v_use.tenant_id, v_use.customer_membership_id, v_use.branch_id, 'restored', v_use.service_id,
            v_use.sessions, v_use.amount, v_use.invoice_id, v_use.invoice_item_id, v_use.payment_id,
            v_use.id, (select auth.uid()));
  end loop;
end;
$$;

-- Before the change, so memberships are locked before the daily summaries (as
-- when billing).
create or replace function app_private.memberships_on_invoice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if old.status = 'paid' and new.status <> 'paid' then
    select cm.name into v_name from public.customer_memberships cm
    where cm.tenant_id = old.tenant_id and cm.invoice_id = old.id
      and (cm.balance < cm.credit
           or exists (select 1 from public.customer_membership_services cs
                      where cs.tenant_id = cm.tenant_id and cs.customer_membership_id = cm.id and cs.used > 0))
    limit 1;
    if found then
      raise exception '% was sold on this invoice and has been used', v_name using errcode = 'MZ027';
    end if;
  end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    perform app_private.restore_membership_uses(old.tenant_id, old.id, null);
  end if;
  return new;
end;
$$;

create or replace function app_private.memberships_on_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'reversed' and old.status = 'completed' and old.method = 'membership' then
    perform app_private.restore_membership_uses(old.tenant_id, old.invoice_id, old.id);
  end if;
  return new;
end;
$$;

create trigger memberships before update of status on public.invoices
  for each row execute function app_private.memberships_on_invoice();
create trigger memberships before update of status on public.payments
  for each row execute function app_private.memberships_on_payment();

revoke all on function app_private.business_today(uuid) from public;
revoke all on function app_private.membership_for_sale(uuid, uuid, jsonb, bigint) from public;
revoke all on function app_private.lock_customer_membership(uuid, uuid, uuid, text) from public;
revoke all on function app_private.apply_membership_lines(uuid, jsonb) from public;
revoke all on function app_private.restore_membership_uses(uuid, uuid, uuid) from public;
revoke all on function app_private.memberships_on_invoice() from public;
revoke all on function app_private.memberships_on_payment() from public;

-- ── list_customer_memberships ──────────────────────────────────────────────
-- A customer's memberships, those that can be used first, then newest first:
-- [{ id, name, kind, status, starts_on, expires_on, credit, balance,
--    invoice: { id, invoice_number } | null,
--    services: [{ service_id, name, sessions, used }],
--    uses: [{ id, at, entry, service, sessions, amount, invoice }] }]
-- status: active · unpaid (its invoice isn't paid in full) · used (nothing
-- left) · expired · cancelled. invoice: null where the caller can't see
-- invoices. uses: the last 50, newest first. p_usable: only active ones,
-- without uses, soonest to end first (core.customer.view).
create or replace function public.list_customer_memberships(p_customer_id uuid, p_usable boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_today  date;
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select c.tenant_id into v_tenant from public.customers c
  where c.id = p_customer_id and c.deleted_at is null
    and c.tenant_id in (select app_private.current_user_tenant_ids());
  if not found then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  perform app_private.require_permission(v_tenant, 'core.customer.view');
  v_today := app_private.business_today(v_tenant);

  return (
    with held as (
      select cm.*, i.invoice_number, i.branch_id,
             case
               when i.status = 'cancelled' then 'cancelled'
               when i.status <> 'paid' then 'unpaid'
               when cm.expires_on < v_today then 'expired'
               when cm.kind = 'value' and cm.balance = 0 then 'used'
               when cm.kind = 'sessions' and not exists (
                 select 1 from public.customer_membership_services cs
                 where cs.tenant_id = cm.tenant_id and cs.customer_membership_id = cm.id and cs.used < cs.sessions)
                 then 'used'
               else 'active'
             end as status
      from public.customer_memberships cm
      join public.invoices i on i.tenant_id = cm.tenant_id and i.id = cm.invoice_id
      where cm.tenant_id = v_tenant and cm.customer_id = p_customer_id
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', h.id, 'name', h.name, 'kind', h.kind, 'status', h.status,
             'starts_on', h.starts_on, 'expires_on', h.expires_on, 'credit', h.credit, 'balance', h.balance,
             'invoice', case when app_private.has_branch_permission(v_tenant, 'core.invoice.view', h.branch_id)
                             then jsonb_build_object('id', h.invoice_id, 'invoice_number', h.invoice_number) end,
             'services', (
               select coalesce(jsonb_agg(jsonb_build_object('service_id', cs.service_id, 'name', s.name,
                                                            'sessions', cs.sessions, 'used', cs.used)
                                         order by cs.position), '[]')
               from public.customer_membership_services cs
               join public.services s on s.tenant_id = cs.tenant_id and s.id = cs.service_id
               where cs.tenant_id = v_tenant and cs.customer_membership_id = h.id),
             'uses', case when p_usable then '[]'::jsonb else (
               select coalesce(jsonb_agg(jsonb_build_object(
                        'id', r.id, 'at', r.created_at, 'entry', r.entry, 'service', r.service,
                        'sessions', r.sessions, 'amount', r.amount,
                        'invoice', case when app_private.has_branch_permission(v_tenant, 'core.invoice.view', r.branch_id)
                                        then jsonb_build_object('id', r.invoice_id, 'invoice_number', r.invoice_number) end)
                      order by r.created_at desc, r.entry desc, r.id), '[]')
               from (select mr.*, s.name as service, ui.invoice_number
                     from public.membership_redemptions mr
                     join public.invoices ui on ui.tenant_id = mr.tenant_id and ui.id = mr.invoice_id
                     left join public.services s on s.tenant_id = mr.tenant_id and s.id = mr.service_id
                     where mr.tenant_id = v_tenant and mr.customer_membership_id = h.id
                     order by mr.created_at desc, mr.entry desc, mr.id
                     limit 50) r) end)
           order by (h.status = 'active') desc, case when h.status = 'active' then h.expires_on end,
                    h.created_at desc, h.id), '[]')
    from held h
    where not coalesce(p_usable, false) or h.status = 'active'
  );
end;
$$;

-- ── create_invoice, with memberships ───────────────────────────────────────
-- As in 20270102090000, plus two kinds of line:
--   { membership_id, qty?: 1, discount?, discount_percent?, staff_id? }
--     sells a membership to the bill's customer
--   { service_id, customer_membership_id, qty?, staff_id? }
--     uses sessions of one the customer has; billed at 0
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
  v_plan      public.memberships;
  v_held      public.customer_memberships;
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
      'price_includes_tax', 'hsn_sac', 'staff_id', 'package_id', 'membership_id', 'customer_membership_id']);

    if nullif(btrim(v_line ->> 'membership_id'), '') is not null then
      v_plan := app_private.membership_for_sale(p_tenant_id, v_customer.id, jsonb_strip_nulls(v_line), v_ord);
      v_price := v_plan.price;
      v_rate_id := to_jsonb(v_plan.tax_rate_id);
      v_incl := to_jsonb(v_plan.price_includes_tax);
      v_meta := v_meta || jsonb_build_array(jsonb_build_object(
        'item_type', 'membership', 'item_id', null, 'membership_id', v_plan.id,
        'description', v_plan.name, 'hsn_sac', v_plan.sac_code));
    elsif nullif(btrim(v_line ->> 'service_id'), '') is not null then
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
      if nullif(btrim(v_line ->> 'customer_membership_id'), '') is not null then
        perform app_private.reject_unknown_keys(jsonb_strip_nulls(v_line), array[
          'service_id', 'customer_membership_id', 'qty', 'staff_id']);
        if not app_private.json_whole_number_between(v_line -> 'qty', 1, 100) then
          raise exception 'line %: use 1 to 100 sessions', v_ord using errcode = '22023';
        end if;
        v_held := app_private.lock_customer_membership(p_tenant_id, v_customer.id,
          (v_line ->> 'customer_membership_id')::uuid, 'line ' || v_ord);
        v_price := 0;
        v_meta := jsonb_set(v_meta, array[(v_ord - 1)::text], v_meta -> (v_ord - 1)::integer || jsonb_build_object(
          'customer_membership_id', v_held.id,
          'description', left(v_service.name || ' (' || v_held.name || ')', 200)));
      end if;
    elsif nullif(btrim(v_line ->> 'customer_membership_id'), '') is not null then
      raise exception 'line %: choose the service to use a session for', v_ord using errcode = '22023';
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
    tenant_id, invoice_id, position, item_type, item_id, package_id, membership_id, description, hsn_sac, staff_id, qty,
    unit_price, gross, discount, taxable_value, tax_rate_id, tax_rate, cess_rate, price_includes_tax,
    cgst, sgst, igst, cess, line_total
  )
  select p_tenant_id, v_id, m.o, m.e ->> 'item_type', (m.e ->> 'item_id')::uuid,
         (m.e ->> 'package_id')::uuid, (m.e ->> 'membership_id')::uuid, m.e ->> 'description',
         m.e ->> 'hsn_sac', (m.e ->> 'staff_id')::uuid, (t.e ->> 'qty')::numeric,
         (t.e ->> 'unit_price')::numeric, (t.e ->> 'gross')::numeric, (t.e ->> 'discount')::numeric,
         (t.e ->> 'taxable')::numeric, (t.e ->> 'tax_rate_id')::uuid, (t.e ->> 'rate')::numeric,
         (t.e ->> 'cess_rate')::numeric, (t.e ->> 'price_includes_tax')::boolean,
         (t.e ->> 'cgst')::numeric, (t.e ->> 'sgst')::numeric, (t.e ->> 'igst')::numeric,
         (t.e ->> 'cess')::numeric, (t.e ->> 'total')::numeric
  from jsonb_array_elements(v_meta) with ordinality as m (e, o)
  join jsonb_array_elements(v_tax -> 'lines') with ordinality as t (e, o) on t.o = m.o;
  perform app_private.apply_membership_lines(v_id, v_meta);

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'invoice.created', 'invoice', v_id::text,
    jsonb_build_object('invoice_number', v_number ->> 'number', 'branch_id', v_branch_id,
      'customer_id', v_customer.id, 'grand_total', v_tax -> 'grand_total', 'lines', jsonb_array_length(v_meta),
      'discount_percent', v_pct, 'discount_approved_by', v_approver,
      'approval_code_id', v_approval.id));
  return v_id;
end;
$$;

-- ── record_payments, with memberships ──────────────────────────────────────
-- As in 20261203100000, plus { method: 'membership', customer_membership_id,
-- amount }: spends the balance of one the invoice's customer has.
create or replace function public.record_payments(
  p_invoice_id uuid, p_payments jsonb, p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_key      text := nullif(btrim(p_idempotency_key), '');
  v_invoice  public.invoices%rowtype;
  v_entry    jsonb;
  v_ord      bigint;
  v_amount   numeric;
  v_total    numeric := 0;
  v_batch    uuid;
  v_ids      uuid[] := '{}';
  v_id       uuid;
  v_paid     numeric;
  v_status   text;
  v_today    date;
  v_held     public.customer_memberships;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_invoice from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'invoice not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_invoice.tenant_id, 'core.payment.create', v_invoice.branch_id);
  perform app_private.require_active_tenant(v_invoice.tenant_id);

  -- A repeated request (double click, retry) gets the batch it already made.
  if v_key is not null then
    select p.batch_id into v_batch from public.payments p
    where p.tenant_id = v_invoice.tenant_id and p.idempotency_key = v_key;
    if found then
      return jsonb_build_object(
        'batch_id', v_batch,
        'payment_ids', (select jsonb_agg(p.id order by p.created_at, p.id) from public.payments p
                        where p.tenant_id = v_invoice.tenant_id and p.batch_id = v_batch),
        'amount_paid', v_invoice.amount_paid,
        'balance', v_invoice.grand_total - v_invoice.amount_paid,
        'status', v_invoice.status);
    end if;
  end if;

  if v_invoice.status = 'cancelled' then
    raise exception 'this invoice is cancelled' using errcode = '22023';
  end if;
  if p_payments is null or jsonb_typeof(p_payments) <> 'array' or jsonb_array_length(p_payments) = 0 then
    raise exception 'add at least one payment' using errcode = '22023';
  end if;
  if jsonb_array_length(p_payments) > 10 then
    raise exception 'split a payment into at most 10 parts' using errcode = '22023';
  end if;

  for v_entry, v_ord in select t.e, t.o from jsonb_array_elements(p_payments) with ordinality as t (e, o) loop
    if jsonb_typeof(v_entry) <> 'object' then
      raise exception 'payment %: expected an object', v_ord using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_entry, array['method', 'amount', 'reference', 'notes', 'customer_membership_id']);
    v_amount := app_private.json_money(v_entry -> 'amount');
    if v_amount is null or v_amount <= 0 then
      raise exception 'payment %: enter an amount above 0', v_ord using errcode = '22023';
    end if;
    if btrim(coalesce(v_entry ->> 'method', '')) = 'membership' then
      if exists (select 1 from public.invoice_items it
                 where it.tenant_id = v_invoice.tenant_id and it.invoice_id = v_invoice.id
                   and it.item_type = 'membership') then
        raise exception 'payment %: a membership can''t pay for a membership', v_ord using errcode = '22023';
      end if;
      v_held := app_private.lock_customer_membership(v_invoice.tenant_id, v_invoice.customer_id,
        app_private.json_uuid(v_entry -> 'customer_membership_id'), 'payment ' || v_ord);
      if v_held.kind <> 'value' then
        raise exception 'payment %: % is for sessions, not a balance to pay with', v_ord, v_held.name
          using errcode = '22023';
      end if;
    elsif coalesce(jsonb_typeof(v_entry -> 'customer_membership_id'), 'null') <> 'null' then
      raise exception 'payment %: only a membership payment names a membership', v_ord using errcode = '22023';
    end if;
    v_total := v_total + v_amount;
  end loop;

  if v_total > v_invoice.grand_total - v_invoice.amount_paid then
    raise exception 'that is more than the balance of %', v_invoice.grand_total - v_invoice.amount_paid
      using errcode = '22023',
            detail = json_build_object('balance', v_invoice.grand_total - v_invoice.amount_paid)::text;
  end if;

  v_batch := gen_random_uuid();
  v_today := (now() at time zone coalesce(
    (select s.timezone from public.tenant_settings s where s.tenant_id = v_invoice.tenant_id), 'Asia/Kolkata'))::date;

  for v_entry, v_ord in select t.e, t.o from jsonb_array_elements(p_payments) with ordinality as t (e, o) loop
    insert into public.payments (
      tenant_id, branch_id, invoice_id, customer_id, batch_id, method, amount, reference, notes,
      received_on, received_by, idempotency_key, customer_membership_id
    ) values (
      v_invoice.tenant_id, v_invoice.branch_id, v_invoice.id, v_invoice.customer_id, v_batch,
      btrim(coalesce(v_entry ->> 'method', '')),
      app_private.json_money(v_entry -> 'amount'),
      nullif(btrim(v_entry ->> 'reference'), ''),
      nullif(btrim(v_entry ->> 'notes'), ''),
      v_today, v_user,
      case when v_ord = 1 then v_key end,
      app_private.json_uuid(v_entry -> 'customer_membership_id')
    )
    returning id into v_id;
    if btrim(coalesce(v_entry ->> 'method', '')) = 'membership' then
      v_amount := app_private.json_money(v_entry -> 'amount');
      select * into v_held from public.customer_memberships
      where id = app_private.json_uuid(v_entry -> 'customer_membership_id');
      if v_held.balance < v_amount then
        raise exception 'payment %: % has % left', v_ord, v_held.name, v_held.balance using errcode = '22023';
      end if;
      update public.customer_memberships set balance = balance - v_amount where id = v_held.id;
      insert into public.membership_redemptions (tenant_id, customer_membership_id, branch_id, entry, amount,
                                                 invoice_id, payment_id, created_by)
      values (v_invoice.tenant_id, v_held.id, v_invoice.branch_id, 'redeemed', v_amount, v_invoice.id, v_id, v_user);
    end if;
    v_ids := v_ids || v_id;
  end loop;

  v_paid := v_invoice.amount_paid + v_total;
  v_status := case when v_paid >= v_invoice.grand_total then 'paid' else 'partially_paid' end;
  update public.invoices set amount_paid = v_paid, status = v_status, version = version + 1, updated_by = v_user
  where id = v_invoice.id;

  perform app_private.record_audit(v_invoice.tenant_id, 'user', v_user, 'payment.recorded', 'invoice',
    v_invoice.id::text, jsonb_build_object(
      'invoice_number', v_invoice.invoice_number, 'batch_id', v_batch, 'payments', p_payments,
      'total', v_total, 'amount_paid', v_paid, 'status', v_status));

  return jsonb_build_object(
    'batch_id', v_batch, 'payment_ids', to_jsonb(v_ids), 'amount_paid', v_paid,
    'balance', v_invoice.grand_total - v_paid, 'status', v_status);
end;
$$;

-- ── What was collected, without memberships ────────────────────────────────
-- As in 20261203100000, without membership payments.
create or replace function public.payment_summary(
  p_tenant_id uuid, p_from date, p_to date, p_branch_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'core.payment.view');
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'choose a date range of up to a year' using errcode = '22023';
  end if;

  return (
    with paid as (
      select p.method, p.amount
      from public.payments p
      where p.tenant_id = p_tenant_id and p.status = 'completed'
        and p.method <> 'membership'
        and p.received_on between p_from and p_to
        and (p_branch_id is null or p.branch_id = p_branch_id)
        and p.branch_id in (select app_private.branch_ids_with_permission('core.payment.view'))
    )
    select jsonb_build_object(
      'methods', coalesce((
        select jsonb_agg(jsonb_build_object('method', m.method, 'count', m.n, 'total', m.total) order by m.total desc)
        from (select method, count(*) as n, sum(amount) as total from paid group by method) m), '[]'::jsonb),
      'count', (select count(*) from paid),
      'total', coalesce((select sum(amount) from paid), 0))
  );
end;
$$;

-- As in 20261209100000, without membership payments.
create or replace function app_private.count_payment(p_payment public.payments, p_sign integer)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_payment.status = 'completed' and p_payment.method <> 'membership' then
    perform app_private.add_daily_payments(p_payment.tenant_id, p_payment.branch_id, p_payment.received_on,
      p_payment.method, p_sign, p_sign * p_payment.amount);
  end if;
end;
$$;

-- As in 20261209100000, without membership payments.
create or replace function app_private.rebuild_daily_summaries(p_tenant_id uuid, p_branch_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.lock_daily_summaries(p_tenant_id, true);

  delete from public.daily_sales_summary s
  where s.tenant_id = p_tenant_id and (p_branch_id is null or s.branch_id = p_branch_id);
  insert into public.daily_sales_summary
    (tenant_id, branch_id, day, invoices, invoiced, discount, tax, due, cancelled, cancelled_amount)
  select i.tenant_id, i.branch_id, i.invoice_date,
         count(*) filter (where i.status <> 'cancelled'),
         coalesce(sum(i.grand_total) filter (where i.status <> 'cancelled'), 0),
         coalesce(sum(i.discount_total) filter (where i.status <> 'cancelled'), 0),
         coalesce(sum(i.tax_total) filter (where i.status <> 'cancelled'), 0),
         coalesce(sum(i.grand_total - i.amount_paid) filter (where i.status <> 'cancelled'), 0),
         count(*) filter (where i.status = 'cancelled'),
         coalesce(sum(i.grand_total) filter (where i.status = 'cancelled'), 0)
  from public.invoices i
  where i.tenant_id = p_tenant_id and (p_branch_id is null or i.branch_id = p_branch_id)
  group by i.tenant_id, i.branch_id, i.invoice_date;

  delete from public.daily_payment_summary s
  where s.tenant_id = p_tenant_id and (p_branch_id is null or s.branch_id = p_branch_id);
  insert into public.daily_payment_summary (tenant_id, branch_id, day, method, payments, amount)
  select p.tenant_id, p.branch_id, p.received_on, p.method, count(*), sum(p.amount)
  from public.payments p
  where p.tenant_id = p_tenant_id and (p_branch_id is null or p.branch_id = p_branch_id)
    and p.status = 'completed' and p.method <> 'membership'
  group by p.tenant_id, p.branch_id, p.received_on, p.method;

  delete from public.daily_appointment_summary s
  where s.tenant_id = p_tenant_id and (p_branch_id is null or s.branch_id = p_branch_id);
  insert into public.daily_appointment_summary
    (tenant_id, branch_id, day, booked, completed, cancelled, no_shows, online)
  select a.tenant_id, a.branch_id, (a.start_at at time zone z.zone)::date,
         count(*) filter (where a.status <> 'cancelled'),
         count(*) filter (where a.status = 'completed'),
         count(*) filter (where a.status = 'cancelled'),
         count(*) filter (where a.status = 'no_show'),
         count(*) filter (where a.status <> 'cancelled' and a.source = 'online')
  from public.appointments a
  join (select b.id, app_private.branch_time_zone(b.tenant_id, b.id) as zone
        from public.tenant_branches b where b.tenant_id = p_tenant_id) z on z.id = a.branch_id
  where a.tenant_id = p_tenant_id and (p_branch_id is null or a.branch_id = p_branch_id)
  group by a.tenant_id, a.branch_id, (a.start_at at time zone z.zone)::date;

  delete from public.daily_customer_summary s
  where s.tenant_id = p_tenant_id and (p_branch_id is null or s.branch_id = p_branch_id);
  insert into public.daily_customer_summary (tenant_id, branch_id, day, customer_id, visits, invoices, spent)
  select x.tenant_id, x.branch_id, x.day, x.customer_id, sum(x.visits), sum(x.invoices), sum(x.spent)
  from (
    select a.tenant_id, a.branch_id, (a.start_at at time zone z.zone)::date as day, a.customer_id,
           1 as visits, 0 as invoices, 0::numeric as spent
    from public.appointments a
    join (select b.id, app_private.branch_time_zone(b.tenant_id, b.id) as zone
          from public.tenant_branches b where b.tenant_id = p_tenant_id) z on z.id = a.branch_id
    where a.tenant_id = p_tenant_id and (p_branch_id is null or a.branch_id = p_branch_id)
      and a.status = 'completed'
    union all
    select i.tenant_id, i.branch_id, i.invoice_date, i.customer_id, 0, 1, i.grand_total
    from public.invoices i
    where i.tenant_id = p_tenant_id and (p_branch_id is null or i.branch_id = p_branch_id)
      and i.status <> 'cancelled' and i.customer_id is not null
  ) x
  group by x.tenant_id, x.branch_id, x.day, x.customer_id;
end;
$$;

-- As in 20261209090000, plus: memberships sold are a row of their own, named
-- "Memberships" (null service_id). Sessions used count as sold, at 0.
create or replace function public.report_services(
  p_tenant_id uuid, p_from date, p_to date, p_branch_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branches uuid[] := app_private.report_branches(p_tenant_id, p_from, p_to, p_branch_id);
  v_rows     jsonb;
begin
  with booked as (
    select l.service_id,
           count(*) filter (where a.status <> 'cancelled') as booked,
           count(*) filter (where a.status = 'completed') as done
    from app_private.report_appointments_in(p_tenant_id, v_branches, p_from, p_to) a
    join public.appointment_services l on l.tenant_id = p_tenant_id and l.appointment_id = a.id
    group by l.service_id
  ),
  sold as (
    select it.item_id as service_id, it.item_type = 'membership' as is_membership, sum(it.qty) as sold, sum(it.line_total) as billed
    from public.invoice_items it
    join public.invoices i on i.tenant_id = it.tenant_id and i.id = it.invoice_id
    where it.tenant_id = p_tenant_id
      and i.branch_id = any (v_branches) and i.status <> 'cancelled' and i.invoice_date between p_from and p_to
    group by it.item_id, it.item_type = 'membership'
  ),
  combined as (
    select coalesce(b.service_id, s.service_id) as service_id, coalesce(s.is_membership, false) as is_membership,
           coalesce(b.booked, 0) as booked, coalesce(b.done, 0) as done,
           coalesce(s.sold, 0) as sold, coalesce(s.billed, 0) as billed
    from booked b
    full join sold s on s.service_id = b.service_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'service_id', c.service_id,
           'name', case when c.is_membership then 'Memberships' else sv.name end,
           'booked', c.booked, 'done', c.done, 'sold', c.sold, 'billed', c.billed)
         order by c.billed desc, c.booked desc, sv.name nulls last, c.service_id), '[]')
  into v_rows
  from combined c
  left join public.services sv on sv.tenant_id = p_tenant_id and sv.id = c.service_id;

  return jsonb_build_object('from', p_from, 'to', p_to, 'rows', v_rows);
end;
$$;

-- ── invoice_appointment, with memberships ──────────────────────────────────
-- As in 20261231090000, plus use_memberships: true: each service the customer
-- has a session of is billed as one (the membership that ends first).
create or replace function public.invoice_appointment(p_appointment_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_appt     public.appointments;
  v_version  integer;
  v_invoice  public.invoices;
  v_line     public.appointment_services;
  v_service  public.services;
  v_lines    jsonb := '[]'::jsonb;
  v_customer uuid;
  v_tz       text;
  v_id       uuid;
  v_deposit  public.appointment_deposits;
  v_amount   numeric;
  v_payment  uuid;
  v_session  uuid;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_data, array[
    'version', 'discount', 'discount_approval_code', 'notes', 'use_memberships']);
  if coalesce(jsonb_typeof(p_data -> 'use_memberships'), 'boolean') <> 'boolean' then
    raise exception 'use_memberships must be true or false' using errcode = '22023';
  end if;

  -- Locked: two at once bill it once (the second finds the first's invoice).
  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if not found then
    raise exception 'appointment not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_appt.tenant_id, 'appointments.appointment.update', v_appt.branch_id);
  perform app_private.require_branch_permission(v_appt.tenant_id, 'core.invoice.create', v_appt.branch_id);
  perform app_private.require_active_tenant(v_appt.tenant_id);

  if p_data -> 'version' is null
     or not app_private.json_whole_number_between(p_data -> 'version', 1, 999999) then
    raise exception 'version: send the version you read' using errcode = '22023';
  end if;
  v_version := (p_data ->> 'version')::integer;

  select * into v_invoice from public.invoices
  where tenant_id = v_appt.tenant_id and source_type = 'appointment' and source_id = v_appt.id
    and status <> 'cancelled';
  if found then
    return jsonb_build_object('created', false, 'id', v_invoice.id, 'invoice_number', v_invoice.invoice_number,
      'status', v_invoice.status, 'grand_total', v_invoice.grand_total);
  end if;

  if v_version <> v_appt.version then
    raise exception 'this appointment was changed meanwhile; reload it' using errcode = 'MZ023';
  end if;
  if v_appt.status in ('cancelled', 'no_show') then
    raise exception 'this appointment is %, so it can''t be billed',
      case v_appt.status when 'no_show' then 'a no-show' else v_appt.status end
      using errcode = 'MZ025';
  end if;
  v_tz := app_private.branch_time_zone(v_appt.tenant_id, v_appt.branch_id);
  if (v_appt.start_at at time zone v_tz)::date > (now() at time zone v_tz)::date then
    raise exception 'it can be billed from the day of the appointment' using errcode = 'MZ025';
  end if;

  -- A customer since deleted: billed without one.
  select c.id into v_customer from public.customers c
  where c.tenant_id = v_appt.tenant_id and c.id = v_appt.customer_id and c.deleted_at is null;

  for v_line in
    select * from public.appointment_services
    where tenant_id = v_appt.tenant_id and appointment_id = v_appt.id
    order by position
  loop
    select * into v_service from public.services
    where tenant_id = v_appt.tenant_id and id = v_line.service_id;
    v_session := null;
    if (p_data ->> 'use_memberships')::boolean and v_service.deleted_at is null
       and not exists (select 1 from public.service_branches sb
                       where sb.service_id = v_service.id and sb.branch_id = v_appt.branch_id
                         and not sb.is_offered) then
      select cm.id into v_session
      from public.customer_memberships cm
      join public.customer_membership_services cs
        on cs.tenant_id = cm.tenant_id and cs.customer_membership_id = cm.id and cs.service_id = v_service.id
      join public.invoices i on i.tenant_id = cm.tenant_id and i.id = cm.invoice_id
      where cm.tenant_id = v_appt.tenant_id and cm.customer_id = v_customer and i.status = 'paid'
        and cm.expires_on >= app_private.business_today(v_appt.tenant_id)
        and cs.sessions - cs.used > (
          select count(*) from jsonb_array_elements(v_lines) l
          where l ->> 'customer_membership_id' = cm.id::text and l ->> 'service_id' = v_service.id::text)
      order by cm.expires_on, cm.created_at, cm.id
      limit 1;
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_strip_nulls(
      case
        when v_service.deleted_at is null
             and not exists (select 1 from public.service_branches sb
                             where sb.service_id = v_service.id and sb.branch_id = v_appt.branch_id
                               and not sb.is_offered)
          then jsonb_build_object('service_id', v_service.id)
        else jsonb_build_object('description', v_service.name, 'tax_rate_id', v_service.tax_rate_id,
               'price_includes_tax', v_service.price_includes_tax, 'hsn_sac', v_service.sac_code)
      end
      || case when v_session is null then jsonb_build_object('unit_price', v_line.price)
              else jsonb_build_object('customer_membership_id', v_session) end
      || jsonb_build_object('qty', 1,
           'staff_id', (select s.id from public.staff s
                        where s.tenant_id = v_appt.tenant_id and s.id = v_line.staff_id and s.is_active))));
  end loop;

  if v_appt.status <> 'completed' then
    perform public.set_appointment_status(v_appt.id,
      jsonb_build_object('status', 'completed', 'version', v_appt.version));
  end if;

  v_id := public.create_invoice(v_appt.tenant_id, jsonb_strip_nulls(jsonb_build_object(
    'branch_id', v_appt.branch_id,
    'customer_id', v_customer,
    'lines', v_lines,
    'notes', p_data -> 'notes',
    'discount', p_data -> 'discount',
    'discount_approval_code', p_data -> 'discount_approval_code')));

  update public.invoices set source_type = 'appointment', source_id = v_appt.id
  where id = v_id
  returning * into v_invoice;

  -- The deposit paid online (Task 10.6), less what was refunded (10.7),
  -- unless it is on a bill already.
  select * into v_deposit from public.appointment_deposits
  where tenant_id = v_appt.tenant_id and appointment_id = v_appt.id
    and status in ('paid', 'refunding', 'refunded') and amount > coalesce(refund_amount, 0)
  for update;
  if found and (v_deposit.invoice_payment_id is null or exists (
    select 1 from public.payments p where p.id = v_deposit.invoice_payment_id and p.status = 'reversed'
  )) then
    v_amount := least(v_deposit.amount - coalesce(v_deposit.refund_amount, 0),
                      v_invoice.grand_total - v_invoice.amount_paid);
    if v_amount > 0 then
      insert into public.payments (tenant_id, branch_id, invoice_id, customer_id, batch_id, method, amount,
                                   provider, reference, notes, received_at, received_on, received_by)
      values (v_invoice.tenant_id, v_invoice.branch_id, v_invoice.id, v_invoice.customer_id, gen_random_uuid(),
              'online', v_amount, 'razorpay', v_deposit.payment_id, 'Deposit paid online when booking',
              v_deposit.paid_at, (v_deposit.paid_at at time zone coalesce(
                (select s.timezone from public.tenant_settings s where s.tenant_id = v_invoice.tenant_id),
                'Asia/Kolkata'))::date,
              v_user)
      returning id into v_payment;
      update public.invoices
      set amount_paid = amount_paid + v_amount,
          status = case when amount_paid + v_amount >= grand_total then 'paid' else 'partially_paid' end,
          version = version + 1, updated_by = v_user
      where id = v_invoice.id
      returning * into v_invoice;
      update public.appointment_deposits set invoice_payment_id = v_payment where id = v_deposit.id;
    end if;
  end if;

  perform app_private.record_audit(v_appt.tenant_id, 'user', v_user, 'appointment.invoiced', 'appointment',
    v_appt.id::text,
    jsonb_build_object('invoice_id', v_invoice.id, 'invoice_number', v_invoice.invoice_number,
      'grand_total', v_invoice.grand_total)
      || case when v_payment is not null then jsonb_build_object('deposit', v_amount) else '{}'::jsonb end);

  return jsonb_build_object('created', true, 'id', v_invoice.id, 'invoice_number', v_invoice.invoice_number,
    'status', v_invoice.status, 'grand_total', v_invoice.grand_total);
end;
$$;

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.create_membership(uuid, jsonb) from public, anon;
revoke all on function public.update_membership(uuid, jsonb) from public, anon;
revoke all on function public.delete_membership(uuid) from public, anon;
revoke all on function public.list_customer_memberships(uuid, boolean) from public, anon;
grant execute on function public.create_membership(uuid, jsonb) to authenticated;
grant execute on function public.update_membership(uuid, jsonb) to authenticated;
grant execute on function public.delete_membership(uuid) to authenticated;
grant execute on function public.list_customer_memberships(uuid, boolean) to authenticated;
