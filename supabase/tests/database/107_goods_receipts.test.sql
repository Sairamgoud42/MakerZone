-- Task 13.6: goods receipts (migration 20270127090000_goods_receipts).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(43);

-- A owns T1 (Professional: Inventory; Main, North) · M is the Branch Manager
-- of North · X the Accountant · I the Inventory Manager (all branches) · C
-- owns T3 (Starter)
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000010701', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000010703', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000010704', 'x@example.com', now()),
  ('00000000-0000-0000-0000-000000010705', 'i@example.com', now()),
  ('00000000-0000-0000-0000-000000010706', 'c@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;

create function pg_temp.line(p_variant text, p_quantity numeric, p_cost numeric default null) returns jsonb
language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object('variant_id', pg_temp.id(p_variant), 'quantity', p_quantity,
                                              'unit_cost', p_cost))
$$;
grant execute on function pg_temp.line(text, numeric, numeric) to authenticated;
-- Against an order.
create function pg_temp.against(p_order text, p_lines jsonb) returns jsonb language sql stable as $$
  select jsonb_build_object('purchase_order_id', pg_temp.id(p_order), 'lines', p_lines)
$$;
grant execute on function pg_temp.against(text, jsonb) to authenticated;
-- Direct, from a supplier.
create function pg_temp.direct(p_supplier text, p_warehouse text, p_lines jsonb) returns jsonb
language sql stable as $$
  select jsonb_build_object('supplier_id', pg_temp.id(p_supplier), 'warehouse_id', pg_temp.id(p_warehouse),
                            'lines', p_lines)
$$;
grant execute on function pg_temp.direct(text, text, jsonb) to authenticated;
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'Asia/Kolkata')::date
$$;
grant execute on function pg_temp.today() to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010701'); end $$;
insert into ids values ('t1', public.provision_tenant('grn-one', 'One', 'One', 'retail', 'professional'));
insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
reset role;
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code) values (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010701'); end $$;
insert into ids values ('shampoo', public.create_product(pg_temp.id('t1'),
  '{"name": "Shampoo", "variants": [{"selling_price": 100, "purchase_price": 45}]}'));
insert into ids values ('oil', public.create_product(pg_temp.id('t1'),
  '{"name": "Hair oil", "variants": [{"selling_price": 150, "purchase_price": 80}]}'));
insert into ids values ('comb', public.create_product(pg_temp.id('t1'),
  '{"name": "Comb", "variants": [{"selling_price": 50, "purchase_price": 20}]}'));
insert into ids select 'sham', id from public.product_variants where product_id = pg_temp.id('shampoo');
insert into ids select 'oilv', id from public.product_variants where product_id = pg_temp.id('oil');
insert into ids select 'combv', id from public.product_variants where product_id = pg_temp.id('comb');
insert into ids values ('wmain', public.create_warehouse(pg_temp.id('t1'),
  jsonb_build_object('branch_id', pg_temp.id('main'), 'name', 'Main store')));
insert into ids values ('wnorth', public.create_warehouse(pg_temp.id('t1'),
  jsonb_build_object('branch_id', pg_temp.id('north'), 'name', 'North store')));
insert into ids values ('local', public.create_supplier(pg_temp.id('t1'), '{"name": "Local Traders"}'));
insert into ids values ('cash', public.create_supplier(pg_temp.id('t1'), '{"name": "Market stall"}'));
insert into ids values ('sleepy', public.create_supplier(pg_temp.id('t1'), '{"name": "Sleepy Co", "is_active": false}'));
insert into ids select 'po1', (public.create_purchase_order(pg_temp.id('t1'), jsonb_build_object(
  'supplier_id', pg_temp.id('local'), 'warehouse_id', pg_temp.id('wmain'),
  'lines', jsonb_build_array(pg_temp.line('sham', 10, 50), pg_temp.line('oilv', 4)))) ->> 'id')::uuid;
insert into ids select 'draft', (public.create_purchase_order(pg_temp.id('t1'), jsonb_build_object(
  'supplier_id', pg_temp.id('local'), 'warehouse_id', pg_temp.id('wmain'),
  'lines', jsonb_build_array(pg_temp.line('sham', 1)))) ->> 'id')::uuid;
insert into ids select 'gone', (public.create_purchase_order(pg_temp.id('t1'), jsonb_build_object(
  'supplier_id', pg_temp.id('local'), 'warehouse_id', pg_temp.id('wmain'),
  'lines', jsonb_build_array(pg_temp.line('sham', 1)))) ->> 'id')::uuid;
insert into ids select 'po3', (public.create_purchase_order(pg_temp.id('t1'), jsonb_build_object(
  'supplier_id', pg_temp.id('cash'), 'warehouse_id', pg_temp.id('wnorth'),
  'lines', jsonb_build_array(pg_temp.line('combv', 5, 18)))) ->> 'id')::uuid;
do $$ begin
  perform public.approve_purchase_order(pg_temp.id('po1'));
  perform public.approve_purchase_order(pg_temp.id('po3'));
  perform public.cancel_purchase_order(pg_temp.id('gone'));
end $$;
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010706'); end $$;
insert into ids values ('t3', public.provision_tenant('grn-three', 'Three', 'Three', 'retail', 'starter'));
reset role;
insert into ids select 't3main', id from public.tenant_branches where tenant_id = pg_temp.id('t3') and is_default;
insert into ids values ('w3', gen_random_uuid());
insert into public.warehouses (id, tenant_id, branch_id, name, code)
values (pg_temp.id('w3'), pg_temp.id('t3'), pg_temp.id('t3main'), 'Back room', 'WH-1');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000010c703', pg_temp.id('t1'), '00000000-0000-0000-0000-000000010703', false, now()),
  ('00000000-0000-0000-0000-00000010c704', pg_temp.id('t1'), '00000000-0000-0000-0000-000000010704', true, now()),
  ('00000000-0000-0000-0000-00000010c705', pg_temp.id('t1'), '00000000-0000-0000-0000-000000010705', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
values (pg_temp.id('t1'), '00000000-0000-0000-0000-00000010c703', pg_temp.id('north'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000010c703'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000010c704'::uuid, 'accountant'),
             ('00000000-0000-0000-0000-00000010c705'::uuid, 'inventory_manager')) as m (id, role_key)
  on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

-- ── Against a purchase order ───────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010701'); end $$;
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.against('draft', jsonb_build_array(pg_temp.line('sham', 1)))) $$,
  'MZ045', 'approve this purchase order before receiving goods against it', 'a draft order isn''t received against');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.against('gone', jsonb_build_array(pg_temp.line('sham', 1)))) $$,
  'MZ045', 'this purchase order is cancelled', '... nor a cancelled one');

select lives_ok(
  $$ insert into ids select 'g1', (public.create_goods_receipt(pg_temp.id('t1'),
       pg_temp.against('po1', jsonb_build_array(pg_temp.line('sham', 4)))
       || '{"supplier_ref": " DC-101 ", "notes": "Two boxes"}') ->> 'id')::uuid $$,
  'the owner receives part of an approved order');
select results_eq(
  $$ select purchase_order_id, supplier_id, warehouse_id, branch_id, received_date, supplier_ref, notes, subtotal
     from public.goods_receipts where id = pg_temp.id('g1') $$,
  $$ values (pg_temp.id('po1'), pg_temp.id('local'), pg_temp.id('wmain'), pg_temp.id('main'), pg_temp.today(),
             'DC-101', 'Two boxes', 200.00) $$,
  '... from the order''s supplier, into its warehouse, today, at the order''s cost');
select matches(
  (select grn_number from public.goods_receipts where id = pg_temp.id('g1')),
  '^GRN/[0-9]{2}-[0-9]{2}/0001$', '... numbered in the branch''s goods receipt series');
select results_eq(
  $$ select t.txn_type, t.qty_in, t.unit_cost, t.balance_after, t.source_type, t.note = g.grn_number
     from public.inventory_transactions t join public.goods_receipts g on g.id = t.source_id
     where t.source_id = pg_temp.id('g1') $$,
  $$ values ('grn', 4.000, 50.0000, 4.000, 'goods_receipt', true) $$,
  '... each line is a goods-received movement in the ledger');
select results_eq(
  $$ select qty_on_hand, avg_cost from public.stock_balances
     where variant_id = pg_temp.id('sham') and warehouse_id = pg_temp.id('wmain') $$,
  $$ values (4.000, 50.0000) $$,
  '... and in stock');
select results_eq(
  $$ select po.status, i.qty_received from public.purchase_orders po
     join public.purchase_order_items i on i.purchase_order_id = po.id
     where po.id = pg_temp.id('po1') order by i.sort $$,
  $$ values ('partially_received', 4.000), ('partially_received', 0.000) $$,
  '... the order is partly received');

select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.against('po1', jsonb_build_array(pg_temp.line('sham', 7)))) $$,
  '22023', 'lines.0.quantity: only 6 left to receive', 'no more than is still to come');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.against('po1', jsonb_build_array(pg_temp.line('combv', 1)))) $$,
  '22023', 'lines.0.variant_id: this item isn''t on the purchase order', 'only what was ordered');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.against('po1', jsonb_build_array(pg_temp.line('sham', 1)))
       || jsonb_build_object('warehouse_id', pg_temp.id('wnorth'))) $$,
  '22023', 'warehouse: goods for this order arrive at its warehouse', 'at the order''s warehouse');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.against('po1', jsonb_build_array(pg_temp.line('sham', 1)))
       || jsonb_build_object('supplier_id', pg_temp.id('cash'))) $$,
  '22023', 'supplier: this order is from another supplier', 'from the order''s supplier');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.against('po1', jsonb_build_array(pg_temp.line('sham', 1)))
       || jsonb_build_object('received_date', pg_temp.today() - 1)) $$,
  '22023', 'received_date: goods can''t arrive before the order date (' || to_char(pg_temp.today(), 'DD Mon YYYY') || ')',
  'not before the order date');
select throws_ok(
  $$ select public.cancel_purchase_order(pg_temp.id('po1')) $$,
  'MZ045', 'only a draft or approved purchase order can be cancelled', 'a partly received order isn''t cancelled');

select lives_ok(
  $$ insert into ids select 'g2', (public.create_goods_receipt(pg_temp.id('t1'),
       pg_temp.against('po1', jsonb_build_array(pg_temp.line('oilv', 4), pg_temp.line('sham', 6, 55)))) ->> 'id')::uuid $$,
  'the rest arrives, the shampoo dearer');
select results_eq(
  $$ select po.status, right(g.grn_number, 4), g.subtotal from public.purchase_orders po, public.goods_receipts g
     where po.id = pg_temp.id('po1') and g.id = pg_temp.id('g2') $$,
  $$ values ('received', '0002', 650.00) $$,
  '... the order is received; the next number; oil at the order''s cost');
select results_eq(
  $$ select v.name, b.qty_on_hand, b.avg_cost from public.stock_balances b
     join (values (pg_temp.id('sham'), 'sham'), (pg_temp.id('oilv'), 'oil')) as v (id, name) on v.id = b.variant_id
     where b.warehouse_id = pg_temp.id('wmain') order by v.name $$,
  $$ values ('oil', 4.000, 80.0000), ('sham', 10.000, 53.0000) $$,
  '... the average cost moves: (4 × 50 + 6 × 55) / 10');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.against('po1', jsonb_build_array(pg_temp.line('sham', 1)))) $$,
  'MZ045', 'everything on this purchase order has been received', 'a received order takes nothing more');

-- ── Direct ─────────────────────────────────────────────────────────────────
select lives_ok(
  $$ insert into ids select 'g3', (public.create_goods_receipt(pg_temp.id('t1'),
       pg_temp.direct('cash', 'wnorth', jsonb_build_array(pg_temp.line('combv', 3)))
       || jsonb_build_object('received_date', pg_temp.today() - 3)) ->> 'id')::uuid $$,
  'goods received without an order, a few days ago');
select results_eq(
  $$ select purchase_order_id, branch_id, received_date, subtotal, left(grn_number, 5)
     from public.goods_receipts where id = pg_temp.id('g3') $$,
  $$ values (null::uuid, pg_temp.id('north'), pg_temp.today() - 3, 60.00, 'GRN2/') $$,
  '... at the item''s purchase price, in the other branch''s series');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.direct('sleepy', 'wmain', jsonb_build_array(pg_temp.line('sham', 1)))) $$,
  '22023', 'supplier: Sleepy Co is inactive; make it active first', 'not from an inactive supplier');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), jsonb_build_object('supplier_id', pg_temp.id('cash'),
       'lines', jsonb_build_array(pg_temp.line('sham', 1)))) $$,
  '22023', 'warehouse: choose where the goods arrived', 'a direct receipt needs a warehouse');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.direct('cash', 'wmain', jsonb_build_array(pg_temp.line('sham', 1)))
       || jsonb_build_object('received_date', pg_temp.today() + 1)) $$,
  '22023', 'received_date: goods can''t be received in the future', 'not in the future');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.direct('cash', 'wmain', '[]')) $$,
  '22023', 'lines: add at least one item', 'a receipt needs a line');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.direct('cash', 'wmain',
       jsonb_build_array(pg_temp.line('sham', 1), pg_temp.line('sham', 2)))) $$,
  '22023', 'lines.1.variant_id: this item is already in the list', 'an item once');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.direct('cash', 'wmain',
       jsonb_build_array(pg_temp.line('sham', 0)))) $$,
  '22023', 'lines.0.quantity: enter a quantity above 0', 'a quantity above 0');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.direct('cash', 'wmain',
       jsonb_build_array(pg_temp.line('sham', 1))) || '{"supplier_ref": "12345678901234567890123456789012345678901234567890123456789012"}') $$,
  '22023', 'supplier_ref: use up to 60 characters', 'a short reference');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.direct('cash', 'wmain',
       jsonb_build_array(pg_temp.line('sham', 1))) || '{"status": "posted"}') $$,
  '22023', null, 'unknown keys are refused');
select throws_ok(
  $$ insert into public.goods_receipts (tenant_id, branch_id, warehouse_id, supplier_id, grn_number, financial_year, received_date)
     values (pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('wmain'), pg_temp.id('cash'), 'X', '2026-27', current_date) $$,
  '42501', null, 'receipts are written only by create_goods_receipt');
reset role;

-- ── Who may ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010703'); end $$;
select lives_ok(
  $$ insert into ids select 'g4', (public.create_goods_receipt(pg_temp.id('t1'),
       pg_temp.against('po3', jsonb_build_array(pg_temp.line('combv', 2)))) ->> 'id')::uuid $$,
  'the branch manager receives at their branch');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.direct('cash', 'wmain', jsonb_build_array(pg_temp.line('sham', 1)))) $$,
  '42501', null, '... not at another branch');
select results_eq(
  $$ select id from public.goods_receipts order by grn_number $$,
  $$ values (pg_temp.id('g3')), (pg_temp.id('g4')) $$,
  '... and sees their branch''s receipts');
select is((select count(*)::integer from public.goods_receipt_items), 2, '... with their lines');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010704'); end $$;
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.direct('cash', 'wmain', jsonb_build_array(pg_temp.line('sham', 1)))) $$,
  '42501', null, 'the accountant doesn''t receive goods');
select is((select count(*)::integer from public.goods_receipts), 4, '... but sees every receipt');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010705'); end $$;
select lives_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t1'), pg_temp.against('po3', jsonb_build_array(pg_temp.line('combv', 3, 17)))) $$,
  'the inventory manager receives anywhere');
select results_eq(
  $$ select status from public.purchase_orders where id = pg_temp.id('po3') $$,
  $$ values ('received') $$,
  '... completing the other order');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010706'); end $$;
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t3'), jsonb_build_object('supplier_id', gen_random_uuid(),
       'warehouse_id', pg_temp.id('w3'), 'lines', '[]'::jsonb)) $$,
  '42501', 'this needs the Inventory Management module', 'a Starter business has no goods receipts');
select throws_ok(
  $$ select public.create_goods_receipt(pg_temp.id('t3'), pg_temp.direct('cash', 'wmain', jsonb_build_array(pg_temp.line('sham', 1)))) $$,
  '22023', 'warehouse: choose where the goods arrived', 'another business''s warehouses aren''t theirs');
select is((select count(*)::integer from public.goods_receipts), 0, 'nor its receipts');
reset role;

-- ── Numbering and history ──────────────────────────────────────────────────
select results_eq(
  $$ select s.prefix, b.is_default from public.document_series s
     join public.tenant_branches b on b.id = s.branch_id
     where s.tenant_id = pg_temp.id('t1') and s.doc_type = 'goods_receipt' order by s.prefix $$,
  $$ values ('GRN/', true), ('GRN2/', false) $$,
  'each branch has a goods receipt series (Settings → Numbering)');
select results_eq(
  $$ select count(*)::integer, count(distinct entity_id)::integer from audit.logs
     where tenant_id = pg_temp.id('t1') and action = 'goods_receipt.created' $$,
  $$ values (5, 5) $$,
  'every receipt is audited');
select is(
  (select count(*)::integer from public.inventory_transactions
   where tenant_id = pg_temp.id('t1') and source_type = 'goods_receipt'),
  (select count(*)::integer from public.goods_receipt_items where tenant_id = pg_temp.id('t1')),
  'one movement per line');

select * from finish();
rollback;
