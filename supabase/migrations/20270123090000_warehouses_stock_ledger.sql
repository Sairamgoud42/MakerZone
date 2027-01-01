-- Task 13.2: warehouses and the stock ledger (FR-INV-02, FR-INV-03, FR-INV-08,
-- FR-INV-10, FR-INV-13; §24 D10).
--
--   warehouses              where stock is kept. Each belongs to a branch
--                           (branch-wise inventory); one per branch is its default.
--   stock_balances          on hand, reserved and weighted average cost per
--                           variant and warehouse. A read model: only
--                           stock_move() writes it.
--   inventory_transactions  the stock ledger: every movement, with the balance
--                           after it. Append-only.
--
-- Stock changes only through app_private.stock_move(). It locks the balance row,
-- writes the ledger line and the balance in the same transaction, and refuses
-- to go below zero unless the business allows negative stock
-- (tenant_settings.allow_negative_stock). Inflows update the weighted average
-- cost; outflows are valued at it.
--
-- The first movement built on it is opening stock (record_opening_stock).
-- Goods receipts, issues, transfers and adjustments come in the next tasks and
-- use the same function.
--
-- Reads go through RLS: inventory.warehouse.view and inventory.stock.view, in
-- the caller's branches. Writes go through the functions below. They check the
-- permission for the warehouse's branch and the Inventory module, and audit.

-- ── Existing businesses get the new permission ─────────────────────────────
-- Roles are copied from the templates when a business is created; the
-- catalogue sync before this one only changed the templates.
insert into public.role_permissions (tenant_id, role_id, permission_key, scope)
select r.tenant_id, r.id, t.permission_key, t.scope
from public.roles r
join platform.role_template_permissions t on t.role_template_key = r.template_key
where r.is_system and t.permission_key like 'inventory.warehouse.%'
on conflict do nothing;

-- ── The negative-stock rule (FR-INV-13) ────────────────────────────────────
alter table public.tenant_settings
  add column allow_negative_stock boolean not null default false;

comment on column public.tenant_settings.allow_negative_stock is
  'Whether stock may go below zero (sell before the goods receipt is entered). Off by default.';

-- ── public.warehouses ──────────────────────────────────────────────────────
create table public.warehouses (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants (id) on delete restrict,
  -- Fixed once created: its stock and history belong to this branch.
  branch_id  uuid not null,
  name       text not null,
  -- Short code, unique in the business: MAIN, WH-2, GODOWN.
  code       text not null,
  -- The branch's usual warehouse: where its stock comes from unless another is chosen.
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  deleted_at timestamptz,

  constraint warehouses_tenant_id_id_key unique (tenant_id, id),
  constraint warehouses_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete restrict,
  constraint warehouses_name_length check (char_length(btrim(name)) between 1 and 60),
  constraint warehouses_code_format check (code ~ '^[A-Z0-9][A-Z0-9-]{0,11}$')
);

create unique index warehouses_code_key on public.warehouses (tenant_id, code) where deleted_at is null;
create unique index warehouses_name_key on public.warehouses (tenant_id, branch_id, lower(name))
  where deleted_at is null;
create unique index warehouses_default_key on public.warehouses (tenant_id, branch_id)
  where is_default and deleted_at is null;
create index warehouses_branch_idx on public.warehouses (tenant_id, branch_id);

comment on table public.warehouses is
  'Where stock is kept; each belongs to a branch (FR-INV-02, D10). Soft delete, only when empty.';

-- ── public.stock_balances ──────────────────────────────────────────────────
create table public.stock_balances (
  tenant_id    uuid not null references public.tenants (id) on delete restrict,
  variant_id   uuid not null,
  warehouse_id uuid not null,
  -- Below zero only while the business allows negative stock.
  qty_on_hand  numeric(14, 3) not null default 0,
  -- Promised to open orders (sales orders, later); not yet taken out.
  qty_reserved numeric(14, 3) not null default 0,
  -- Weighted average cost of what is on hand (FR-INV-10).
  avg_cost     numeric(14, 4) not null default 0,
  updated_at   timestamptz not null default now(),

  constraint stock_balances_pkey primary key (tenant_id, variant_id, warehouse_id),
  constraint stock_balances_variant_fkey foreign key (tenant_id, variant_id)
    references public.product_variants (tenant_id, id) on delete restrict,
  constraint stock_balances_warehouse_fkey foreign key (tenant_id, warehouse_id)
    references public.warehouses (tenant_id, id) on delete restrict,
  constraint stock_balances_on_hand_range check (qty_on_hand between -1000000000 and 1000000000),
  constraint stock_balances_reserved_range check (qty_reserved between 0 and 1000000000),
  constraint stock_balances_avg_cost_range check (avg_cost between 0 and 10000000)
);

create index stock_balances_warehouse_idx on public.stock_balances (tenant_id, warehouse_id);

comment on table public.stock_balances is
  'Stock per variant and warehouse (D10). Written only by app_private.stock_move(), with the ledger.';

-- ── public.inventory_transactions ──────────────────────────────────────────
create table public.inventory_transactions (
  id            uuid primary key default gen_random_uuid(),
  -- Ledger order: the order the movements were applied in.
  seq           bigint generated always as identity,
  tenant_id     uuid not null references public.tenants (id) on delete restrict,
  variant_id    uuid not null,
  warehouse_id  uuid not null,
  txn_type      text not null,
  qty_in        numeric(14, 3) not null default 0,
  qty_out       numeric(14, 3) not null default 0,
  -- In: what each cost. Out: the average cost at the time.
  unit_cost     numeric(14, 4) not null default 0,
  -- On hand at the warehouse after this movement.
  balance_after numeric(14, 3) not null,
  -- The document that moved the stock: opening_stock, goods_receipt, invoice, …
  source_type   text,
  source_id     uuid,
  note          text,
  occurred_at   timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  created_by    uuid references auth.users (id) on delete set null,

  constraint inventory_transactions_tenant_id_id_key unique (tenant_id, id),
  constraint inventory_transactions_variant_fkey foreign key (tenant_id, variant_id)
    references public.product_variants (tenant_id, id) on delete restrict,
  constraint inventory_transactions_warehouse_fkey foreign key (tenant_id, warehouse_id)
    references public.warehouses (tenant_id, id) on delete restrict,
  constraint inventory_transactions_txn_type_check check (
    txn_type in ('opening', 'grn', 'issue', 'sale', 'return', 'adjust', 'transfer_out', 'transfer_in')),
  -- One direction per line.
  constraint inventory_transactions_qty_check check (
    (qty_in > 0 and qty_out = 0) or (qty_out > 0 and qty_in = 0)),
  constraint inventory_transactions_qty_range check (qty_in <= 1000000000 and qty_out <= 1000000000),
  constraint inventory_transactions_direction check (
    not (txn_type in ('opening', 'grn', 'transfer_in') and qty_out > 0)
    and not (txn_type in ('issue', 'sale', 'transfer_out') and qty_in > 0)),
  constraint inventory_transactions_unit_cost_range check (unit_cost between 0 and 10000000),
  constraint inventory_transactions_source check ((source_type is null) = (source_id is null)),
  constraint inventory_transactions_source_type_format check (source_type ~ '^[a-z][a-z_]{0,39}$'),
  constraint inventory_transactions_note_length check (note is null or char_length(note) <= 500)
);

create index inventory_transactions_ledger_idx
  on public.inventory_transactions (tenant_id, variant_id, warehouse_id, occurred_at);
create index inventory_transactions_warehouse_idx
  on public.inventory_transactions (tenant_id, warehouse_id, occurred_at);
create index inventory_transactions_source_idx
  on public.inventory_transactions (tenant_id, source_type, source_id) where source_id is not null;

comment on table public.inventory_transactions is
  'The stock ledger (FR-INV-03, FR-INV-08): every movement. Append-only; written by app_private.stock_move().';

create trigger set_updated_at before update on public.warehouses
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.stock_balances
  for each row execute function app_private.set_updated_at();

-- The ledger is never changed. (Rows go only when the whole business is erased,
-- and created_by is cleared when its user is deleted.)
create or replace function app_private.refuse_ledger_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.created_by is null and (to_jsonb(new) - 'created_by') = (to_jsonb(old) - 'created_by') then
    return new;
  end if;
  raise exception 'the stock ledger can''t be changed; record a new movement' using errcode = '42501';
end;
$$;
revoke all on function app_private.refuse_ledger_update() from public;

create trigger refuse_update before update on public.inventory_transactions
  for each row execute function app_private.refuse_ledger_update();

-- ── Access ─────────────────────────────────────────────────────────────────
alter table public.warehouses enable row level security;
alter table public.stock_balances enable row level security;
alter table public.inventory_transactions enable row level security;

revoke all on public.warehouses, public.stock_balances, public.inventory_transactions
  from public, anon, authenticated;
grant select on public.warehouses, public.stock_balances, public.inventory_transactions to authenticated;
-- (The ledger's trigger refuses updates, for every role.)
grant select, insert, update, delete
  on public.warehouses, public.stock_balances, public.inventory_transactions to service_role;

-- Warehouses (deleted ones too: their history stays readable) in the branches
-- where the caller holds p_permission. Set-based, for RLS (§13.4 rule 10).
create or replace function app_private.warehouse_ids_with_permission(p_permission text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select w.id
  from public.warehouses w
  where w.branch_id in (select app_private.branch_ids_with_permission(p_permission))
$$;
revoke all on function app_private.warehouse_ids_with_permission(text) from public;
grant execute on function app_private.warehouse_ids_with_permission(text) to authenticated;

create policy warehouses_select_permitted on public.warehouses
  for select to authenticated
  using (deleted_at is null
         and tenant_id in (select app_private.tenant_ids_with_permission('inventory.warehouse.view'))
         and branch_id in (select app_private.branch_ids_with_permission('inventory.warehouse.view')));
create policy stock_balances_select_permitted on public.stock_balances
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('inventory.stock.view'))
         and warehouse_id in (select app_private.warehouse_ids_with_permission('inventory.stock.view')));
create policy inventory_transactions_select_permitted on public.inventory_transactions
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('inventory.stock.view'))
         and warehouse_id in (select app_private.warehouse_ids_with_permission('inventory.stock.view')));

-- A member with an authenticator reaches nothing on a password alone (Task 11.9).
create policy mfa_verified on public.warehouses as restrictive for all to authenticated
  using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()));
create policy mfa_verified on public.stock_balances as restrictive for all to authenticated
  using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()));
create policy mfa_verified on public.inventory_transactions as restrictive for all to authenticated
  using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()));

-- ── The Inventory module ───────────────────────────────────────────────────
create or replace function app_private.has_inventory_module(p_tenant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.tenant_entitlements te
                 where te.tenant_id = p_tenant_id and te.module_key = 'inventory'
                   and (te.valid_until is null or te.valid_until > now()))
     and exists (select 1 from public.tenant_modules tm
                 where tm.tenant_id = p_tenant_id and tm.module_key = 'inventory' and tm.is_enabled)
$$;
revoke all on function app_private.has_inventory_module(uuid) from public;

create or replace function app_private.require_inventory_module(p_tenant_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.has_inventory_module(p_tenant_id) then
    raise exception 'this needs the Inventory Management module' using errcode = '42501';
  end if;
end;
$$;
revoke all on function app_private.require_inventory_module(uuid) from public;

-- ── stock_move: the only way stock changes (FR-INV-03, FR-INV-13) ───────────
-- One movement of one variant at one warehouse: qty_in or qty_out (one of them
-- above zero). Locks the balance row, so concurrent movements of the same
-- variant and warehouse run one after another and never oversell. Inflows
-- without a cost come in at the current average. Raises MZ043 (with detail
-- { on_hand }) when an outflow would take stock below zero and the business
-- doesn't allow it.
--
-- Callers check permissions, the module and the active business; this only
-- checks that the warehouse and variant are the business's and live.
create or replace function app_private.stock_move(
  p_tenant_id    uuid,
  p_warehouse_id uuid,
  p_variant_id   uuid,
  p_txn_type     text,
  p_qty_in       numeric,
  p_qty_out      numeric,
  p_unit_cost    numeric default null,
  p_source_type  text default null,
  p_source_id    uuid default null,
  p_note         text default null,
  p_occurred_at  timestamptz default null
)
returns public.inventory_transactions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_in       numeric := round(coalesce(p_qty_in, 0), 3);
  v_out      numeric := round(coalesce(p_qty_out, 0), 3);
  v_balance  public.stock_balances%rowtype;
  v_on_hand  numeric;
  v_cost     numeric;
  v_avg      numeric;
  v_negative boolean;
  v_row      public.inventory_transactions%rowtype;
begin
  if v_in < 0 or v_out < 0 or (v_in > 0) = (v_out > 0) then
    raise exception 'quantity: enter a quantity above 0' using errcode = '22023';
  end if;
  if greatest(v_in, v_out) > 1000000000 then
    raise exception 'quantity: enter up to 1,00,00,00,000' using errcode = '22023';
  end if;
  if p_unit_cost is not null and p_unit_cost not between 0 and 10000000 then
    raise exception 'unit cost: enter 0 to 1,00,00,000' using errcode = '22023';
  end if;
  -- The warehouse can't be removed while a movement is on its way in.
  perform 1 from public.warehouses w
  where w.tenant_id = p_tenant_id and w.id = p_warehouse_id and w.deleted_at is null
  for share;
  if not found then
    raise exception 'warehouse not found' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.product_variants v
                 where v.tenant_id = p_tenant_id and v.id = p_variant_id and v.deleted_at is null) then
    raise exception 'product variant not found' using errcode = 'P0002';
  end if;

  insert into public.stock_balances (tenant_id, variant_id, warehouse_id)
  values (p_tenant_id, p_variant_id, p_warehouse_id)
  on conflict do nothing;
  select * into v_balance from public.stock_balances b
  where b.tenant_id = p_tenant_id and b.variant_id = p_variant_id and b.warehouse_id = p_warehouse_id
  for update;

  v_on_hand := v_balance.qty_on_hand + v_in - v_out;
  if v_out > 0 and v_on_hand < 0 then
    select s.allow_negative_stock into v_negative from public.tenant_settings s where s.tenant_id = p_tenant_id;
    if not coalesce(v_negative, false) then
      raise exception 'not enough stock: % on hand', trim_scale(v_balance.qty_on_hand)
        using errcode = 'MZ043',
              detail = json_build_object('on_hand', v_balance.qty_on_hand, 'requested', v_out)::text;
    end if;
  end if;

  if v_in > 0 then
    v_cost := round(coalesce(p_unit_cost, v_balance.avg_cost), 4);
    -- Nothing (or less than nothing) on hand: the new goods set the cost.
    v_avg := case when v_balance.qty_on_hand <= 0 then v_cost
                  else round((v_balance.qty_on_hand * v_balance.avg_cost + v_in * v_cost)
                             / (v_balance.qty_on_hand + v_in), 4) end;
  else
    v_cost := v_balance.avg_cost;
    v_avg := v_balance.avg_cost;
  end if;

  update public.stock_balances b set qty_on_hand = v_on_hand, avg_cost = v_avg
  where b.tenant_id = p_tenant_id and b.variant_id = p_variant_id and b.warehouse_id = p_warehouse_id;

  insert into public.inventory_transactions (
    tenant_id, variant_id, warehouse_id, txn_type, qty_in, qty_out, unit_cost, balance_after,
    source_type, source_id, note, occurred_at, created_by)
  values (
    p_tenant_id, p_variant_id, p_warehouse_id, p_txn_type, v_in, v_out, v_cost, v_on_hand,
    p_source_type, p_source_id, nullif(btrim(p_note), ''), coalesce(p_occurred_at, now()),
    (select auth.uid()))
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function app_private.stock_move(uuid, uuid, uuid, text, numeric, numeric, numeric, text, uuid, text, timestamptz)
  from public;

-- ── Warehouses ─────────────────────────────────────────────────────────────
-- WH-1, WH-2, …: the first free one. The caller holds the tenant lock.
create or replace function app_private.next_warehouse_code(p_tenant_id uuid)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_n    integer;
  v_code text;
begin
  select count(*) + 1 into v_n from public.warehouses where tenant_id = p_tenant_id;
  loop
    v_code := 'WH-' || v_n;
    exit when not exists (select 1 from public.warehouses
                          where tenant_id = p_tenant_id and code = v_code and deleted_at is null);
    v_n := v_n + 1;
  end loop;
  return v_code;
end;
$$;
revoke all on function app_private.next_warehouse_code(uuid) from public;

-- Applies name and code from json onto a row (keys present only); 22023 with a
-- readable message.
create or replace function app_private.apply_warehouse_fields(p_row public.warehouses, p_fields jsonb)
returns public.warehouses
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_row public.warehouses := p_row;
begin
  if p_fields ? 'name' then
    if jsonb_typeof(p_fields -> 'name') not in ('string', 'null') then
      raise exception 'name must be text' using errcode = '22023';
    end if;
    v_row.name := btrim(coalesce(p_fields ->> 'name', ''));
  end if;
  if p_fields ? 'code' then
    if jsonb_typeof(p_fields -> 'code') not in ('string', 'null') then
      raise exception 'code must be text' using errcode = '22023';
    end if;
    v_row.code := upper(btrim(coalesce(p_fields ->> 'code', '')));
  end if;
  if p_fields ? 'is_default' and jsonb_typeof(p_fields -> 'is_default') <> 'boolean' then
    raise exception 'is_default must be true or false' using errcode = '22023';
  end if;
  if coalesce(char_length(v_row.name), 0) not between 1 and 60 then
    raise exception 'name: give the warehouse a name of up to 60 characters' using errcode = '22023';
  end if;
  if coalesce(v_row.code, '') !~ '^[A-Z0-9][A-Z0-9-]{0,11}$' then
    raise exception 'code: use up to 12 letters, digits or dashes' using errcode = '22023';
  end if;
  return v_row;
end;
$$;
revoke all on function app_private.apply_warehouse_fields(public.warehouses, jsonb) from public;

-- p_data: branch_id, name, code (blank: WH-n), is_default. The first warehouse
-- of a branch is its default. Returns the id.
create or replace function public.create_warehouse(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_branch  uuid;
  v_default boolean;
  v_row     public.warehouses;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.reject_unknown_keys(p_data, array['branch_id', 'name', 'code', 'is_default']);
  v_branch := app_private.json_uuid(p_data -> 'branch_id');
  if v_branch is null then
    raise exception 'branch: choose the branch the warehouse belongs to' using errcode = '22023';
  end if;
  perform app_private.require_branch_permission(p_tenant_id, 'inventory.warehouse.create', v_branch);
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.require_inventory_module(p_tenant_id);
  if not exists (select 1 from public.tenant_branches b where b.tenant_id = p_tenant_id and b.id = v_branch) then
    raise exception 'branch: choose one of the business''s branches' using errcode = '22023';
  end if;

  -- One at a time per business: codes and the branch default.
  perform 1 from public.tenants where id = p_tenant_id for update;

  v_row.tenant_id := p_tenant_id;
  v_row.branch_id := v_branch;
  v_row.code := app_private.next_warehouse_code(p_tenant_id);
  if nullif(btrim(coalesce(p_data ->> 'code', '')), '') is null then
    v_row := app_private.apply_warehouse_fields(v_row, p_data - 'code');
  else
    v_row := app_private.apply_warehouse_fields(v_row, p_data);
  end if;

  v_default := coalesce((p_data ->> 'is_default')::boolean, false)
    or not exists (select 1 from public.warehouses w
                   where w.tenant_id = p_tenant_id and w.branch_id = v_branch and w.deleted_at is null);
  if v_default then
    update public.warehouses w set is_default = false, updated_by = v_user
    where w.tenant_id = p_tenant_id and w.branch_id = v_branch and w.is_default and w.deleted_at is null;
  end if;

  insert into public.warehouses (tenant_id, branch_id, name, code, is_default, created_by, updated_by)
  values (p_tenant_id, v_branch, v_row.name, v_row.code, v_default, v_user, v_user)
  returning * into v_row;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'warehouse.created', 'warehouse',
    v_row.id::text, jsonb_build_object('after', to_jsonb(v_row)));
  return v_row.id;
end;
$$;

-- p_changes: name, code, is_default (true only: make another warehouse the
-- default to change it). The branch stays.
create or replace function public.update_warehouse(p_warehouse_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.warehouses;
  v_row    public.warehouses;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.warehouses where id = p_warehouse_id and deleted_at is null;
  if not found then
    raise exception 'warehouse not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'inventory.warehouse.update', v_before.branch_id);
  perform app_private.require_active_tenant(v_before.tenant_id);
  perform app_private.require_inventory_module(v_before.tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array['name', 'code', 'is_default']);

  perform 1 from public.tenants where id = v_before.tenant_id for update;
  select * into v_before from public.warehouses where id = p_warehouse_id and deleted_at is null for update;
  if not found then
    raise exception 'warehouse not found' using errcode = 'P0002';
  end if;

  v_row := app_private.apply_warehouse_fields(v_before, p_changes);
  if p_changes ? 'is_default' then
    if (p_changes ->> 'is_default')::boolean then
      update public.warehouses w set is_default = false, updated_by = v_user
      where w.tenant_id = v_before.tenant_id and w.branch_id = v_before.branch_id and w.is_default
        and w.id <> p_warehouse_id and w.deleted_at is null;
      v_row.is_default := true;
    elsif v_before.is_default then
      raise exception 'is_default: make another warehouse the branch''s default instead' using errcode = '22023';
    end if;
  end if;

  update public.warehouses w set name = v_row.name, code = v_row.code, is_default = v_row.is_default,
    updated_by = v_user
  where w.id = p_warehouse_id
  returning * into v_row;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'warehouse.updated', 'warehouse',
    p_warehouse_id::text, jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_row)));
end;
$$;

-- Only an empty warehouse goes (MZ044 otherwise), and the default only as the
-- branch's last one. Its history stays in the ledger.
create or replace function public.delete_warehouse(p_warehouse_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.warehouses;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.warehouses where id = p_warehouse_id and deleted_at is null;
  if not found then
    raise exception 'warehouse not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'inventory.warehouse.delete', v_before.branch_id);
  perform app_private.require_active_tenant(v_before.tenant_id);
  perform app_private.require_inventory_module(v_before.tenant_id);

  -- Waits for movements on their way in (they hold a share lock).
  select * into v_before from public.warehouses where id = p_warehouse_id and deleted_at is null for update;
  if not found then
    raise exception 'warehouse not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.stock_balances b
             where b.tenant_id = v_before.tenant_id and b.warehouse_id = p_warehouse_id
               and (b.qty_on_hand <> 0 or b.qty_reserved <> 0)) then
    raise exception 'this warehouse still holds stock; move it out first' using errcode = 'MZ044';
  end if;
  if v_before.is_default and exists (
    select 1 from public.warehouses w
    where w.tenant_id = v_before.tenant_id and w.branch_id = v_before.branch_id
      and w.id <> p_warehouse_id and w.deleted_at is null
  ) then
    raise exception 'make another warehouse the branch''s default first' using errcode = '22023';
  end if;

  update public.warehouses set deleted_at = now(), is_default = false, updated_by = v_user
  where id = p_warehouse_id;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'warehouse.deleted', 'warehouse',
    p_warehouse_id::text, jsonb_build_object('before', to_jsonb(v_before)));
end;
$$;

-- ── Opening stock ──────────────────────────────────────────────────────────
-- What a warehouse holds when the business starts using Inventory.
-- p_data: warehouse_id, note, lines [{ variant_id, quantity, unit_cost }] (1 to
-- 200; a variant once). unit_cost blank: the variant's purchase price, else 0.
-- A variant that already has movements at the warehouse is refused: its stock
-- is already counted. Returns { id, lines }: id groups the ledger lines
-- (source opening_stock).
create or replace function public.record_opening_stock(p_tenant_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := (select auth.uid());
  v_warehouse public.warehouses;
  v_source    uuid := gen_random_uuid();
  v_line      jsonb;
  v_index     integer := 0;
  v_variant   uuid;
  v_quantity  numeric;
  v_cost      numeric;
  v_seen      uuid[] := '{}';
  v_lines     jsonb := '[]';
  v_note      text;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.reject_unknown_keys(p_data, array['warehouse_id', 'note', 'lines']);
  select * into v_warehouse from public.warehouses w
  where w.tenant_id = p_tenant_id and w.id = app_private.json_uuid(p_data -> 'warehouse_id')
    and w.deleted_at is null;
  if not found then
    raise exception 'warehouse: choose a warehouse' using errcode = '22023';
  end if;
  perform app_private.require_branch_permission(p_tenant_id, 'inventory.stock.create', v_warehouse.branch_id);
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.require_inventory_module(p_tenant_id);

  if jsonb_typeof(p_data -> 'note') not in ('string', 'null') then
    raise exception 'note must be text' using errcode = '22023';
  end if;
  v_note := nullif(btrim(p_data ->> 'note'), '');
  if char_length(v_note) > 500 then
    raise exception 'note: use up to 500 characters' using errcode = '22023';
  end if;
  if jsonb_typeof(p_data -> 'lines') is distinct from 'array'
     or jsonb_array_length(p_data -> 'lines') = 0 then
    raise exception 'lines: add at least one item' using errcode = '22023';
  end if;
  if jsonb_array_length(p_data -> 'lines') > 200 then
    raise exception 'lines: add up to 200 items at a time' using errcode = '22023';
  end if;

  -- 1. Check every line.
  for v_line in select value from jsonb_array_elements(p_data -> 'lines') loop
    perform app_private.reject_unknown_keys(v_line, array['variant_id', 'quantity', 'unit_cost']);
    v_variant := app_private.json_uuid(v_line -> 'variant_id');
    if v_variant is null or not exists (
      select 1 from public.product_variants v
      where v.tenant_id = p_tenant_id and v.id = v_variant and v.deleted_at is null
    ) then
      raise exception 'lines.%.variant_id: choose a product', v_index using errcode = '22023';
    end if;
    if v_variant = any (v_seen) then
      raise exception 'lines.%.variant_id: this item is already in the list', v_index using errcode = '22023';
    end if;
    v_seen := v_seen || v_variant;
    v_quantity := app_private.json_quantity(v_line -> 'quantity');
    if v_quantity is null or v_quantity <= 0 or v_quantity > 1000000000 then
      raise exception 'lines.%.quantity: enter a quantity above 0', v_index using errcode = '22023';
    end if;
    v_cost := app_private.json_money(v_line -> 'unit_cost');
    if v_cost is not null and v_cost not between 0 and 10000000 then
      raise exception 'lines.%.unit_cost: enter 0 to 1,00,00,000', v_index using errcode = '22023';
    end if;
    if v_cost is null then
      select coalesce(v.purchase_price, 0) into v_cost from public.product_variants v
      where v.tenant_id = p_tenant_id and v.id = v_variant;
    end if;
    v_lines := v_lines || jsonb_build_object('index', v_index, 'variant_id', v_variant,
                                             'quantity', v_quantity, 'unit_cost', v_cost);
    v_index := v_index + 1;
  end loop;

  -- 2. Lock the balances in one order (no deadlock with another entry), so two
  -- entries of the same item can't both pass the check below.
  insert into public.stock_balances (tenant_id, variant_id, warehouse_id)
  select p_tenant_id, v, v_warehouse.id from unnest(v_seen) v
  on conflict do nothing;
  perform 1 from public.stock_balances b
  where b.tenant_id = p_tenant_id and b.warehouse_id = v_warehouse.id and b.variant_id = any (v_seen)
  order by b.variant_id
  for update;

  -- 3. Only items not yet counted here, then the movements.
  select (l ->> 'index')::integer into v_index
  from jsonb_array_elements(v_lines) l
  where exists (select 1 from public.inventory_transactions t
                where t.tenant_id = p_tenant_id and t.warehouse_id = v_warehouse.id
                  and t.variant_id = (l ->> 'variant_id')::uuid)
  order by (l ->> 'index')::integer
  limit 1;
  if found then
    raise exception 'lines.%.variant_id: this item already has stock movements at this warehouse', v_index
      using errcode = '22023';
  end if;
  for v_line in select value from jsonb_array_elements(v_lines) loop
    perform app_private.stock_move(p_tenant_id, v_warehouse.id, (v_line ->> 'variant_id')::uuid, 'opening',
      (v_line ->> 'quantity')::numeric, 0, (v_line ->> 'unit_cost')::numeric, 'opening_stock', v_source, v_note);
  end loop;
  v_index := jsonb_array_length(v_lines);

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'stock.opening_recorded', 'warehouse',
    v_warehouse.id::text, jsonb_build_object('source_id', v_source, 'lines', v_index, 'note', v_note));
  return jsonb_build_object('id', v_source, 'lines', v_index);
end;
$$;

-- ── Inventory settings ─────────────────────────────────────────────────────
-- p_changes: allow_negative_stock. Turning it off leaves stock already below
-- zero as it is; only further outflows are refused.
create or replace function public.update_inventory_settings(p_tenant_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.tenant_settings%rowtype;
  v_after  public.tenant_settings%rowtype;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'business_admin.settings.update');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.require_inventory_module(p_tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array['allow_negative_stock']);
  if p_changes ? 'allow_negative_stock' and jsonb_typeof(p_changes -> 'allow_negative_stock') <> 'boolean' then
    raise exception 'allow_negative_stock must be true or false' using errcode = '22023';
  end if;

  select * into v_before from public.tenant_settings where tenant_id = p_tenant_id for update;
  if not found then
    raise exception 'settings not found' using errcode = 'P0002';
  end if;

  update public.tenant_settings s set
    allow_negative_stock = case when p_changes ? 'allow_negative_stock'
                             then (p_changes ->> 'allow_negative_stock')::boolean
                             else s.allow_negative_stock end,
    updated_by = v_user
  where s.tenant_id = p_tenant_id
  returning * into v_after;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'settings.updated', 'tenant',
    p_tenant_id::text, jsonb_build_object(
      'before', jsonb_build_object('allow_negative_stock', v_before.allow_negative_stock),
      'after', jsonb_build_object('allow_negative_stock', v_after.allow_negative_stock)));
end;
$$;

revoke all on function public.create_warehouse(uuid, jsonb) from public, anon;
revoke all on function public.update_warehouse(uuid, jsonb) from public, anon;
revoke all on function public.delete_warehouse(uuid) from public, anon;
revoke all on function public.record_opening_stock(uuid, jsonb) from public, anon;
revoke all on function public.update_inventory_settings(uuid, jsonb) from public, anon;
grant execute on function public.create_warehouse(uuid, jsonb) to authenticated;
grant execute on function public.update_warehouse(uuid, jsonb) to authenticated;
grant execute on function public.delete_warehouse(uuid) to authenticated;
grant execute on function public.record_opening_stock(uuid, jsonb) to authenticated;
grant execute on function public.update_inventory_settings(uuid, jsonb) to authenticated;

-- ── Data export and account deletion (Tasks 12.6, 12.7) ────────────────────
insert into app_private.data_export_tables (table_name, included, drop_columns, row_filter, note) values
  ('warehouses', true, '{}', null, 'warehouses and their branches'),
  ('stock_balances', true, '{}', null, 'stock on hand, reserved and average cost per item and warehouse'),
  ('inventory_transactions', true, '{}', null, 'the stock ledger: every movement');
