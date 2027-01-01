-- Task 13.5: purchase orders (migration 20270126090000_purchase_orders).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(44);

-- A owns T1 (Professional: Inventory; Main in Karnataka (29), North) · M is
-- the Branch Manager of North · X the Accountant · I the Inventory Manager
-- (all branches) · C owns T3 (Starter)
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000010601', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000010603', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000010604', 'x@example.com', now()),
  ('00000000-0000-0000-0000-000000010605', 'i@example.com', now()),
  ('00000000-0000-0000-0000-000000010606', 'c@example.com', now());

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

-- A purchase order's lines as create_purchase_order takes them.
create function pg_temp.line(p_variant text, p_quantity numeric, p_cost numeric default null) returns jsonb
language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object('variant_id', pg_temp.id(p_variant), 'quantity', p_quantity,
                                              'unit_cost', p_cost))
$$;
grant execute on function pg_temp.line(text, numeric, numeric) to authenticated;
create function pg_temp.order_data(p_supplier text, p_warehouse text, p_lines jsonb) returns jsonb
language sql stable as $$
  select jsonb_build_object('supplier_id', pg_temp.id(p_supplier), 'warehouse_id', pg_temp.id(p_warehouse),
                            'lines', p_lines)
$$;
grant execute on function pg_temp.order_data(text, text, jsonb) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010601'); end $$;
insert into ids values ('t1', public.provision_tenant('po-one', 'One', 'One', 'retail', 'professional'));
insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
reset role;
update public.tenant_branches set gstin = '29AAAAA0000A1Z5', state_code = '29' where id = pg_temp.id('main');
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code, state_code)
values (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH', '29');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010601'); end $$;
insert into ids values ('gst18', public.create_tax_rate(pg_temp.id('t1'), '{"name": "GST 18%", "rate": 18}'));
insert into ids values ('shampoo', public.create_product(pg_temp.id('t1'), jsonb_build_object(
  'name', 'Shampoo', 'tax_rate_id', pg_temp.id('gst18'),
  'variants', jsonb_build_array(jsonb_build_object('selling_price', 100, 'purchase_price', 45)))));
insert into ids values ('oil', public.create_product(pg_temp.id('t1'),
  '{"name": "Hair oil", "variants": [{"selling_price": 150, "purchase_price": 80}]}'));
insert into ids select 'sham', id from public.product_variants where product_id = pg_temp.id('shampoo');
insert into ids select 'oilv', id from public.product_variants where product_id = pg_temp.id('oil');
insert into ids values ('wmain', public.create_warehouse(pg_temp.id('t1'),
  jsonb_build_object('branch_id', pg_temp.id('main'), 'name', 'Main store')));
insert into ids values ('wnorth', public.create_warehouse(pg_temp.id('t1'),
  jsonb_build_object('branch_id', pg_temp.id('north'), 'name', 'North store')));
insert into ids values ('local', public.create_supplier(pg_temp.id('t1'), '{"name": "Local Traders", "gstin": "29BBBBB1111B1Z5"}'));
insert into ids values ('kerala', public.create_supplier(pg_temp.id('t1'), '{"name": "Kerala Oils", "gstin": "32CCCCC2222C1Z5"}'));
insert into ids values ('cash', public.create_supplier(pg_temp.id('t1'), '{"name": "Market stall"}'));
insert into ids values ('sleepy', public.create_supplier(pg_temp.id('t1'), '{"name": "Sleepy Co", "is_active": false}'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010606'); end $$;
insert into ids values ('t3', public.provision_tenant('po-three', 'Three', 'Three', 'retail', 'starter'));
reset role;

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000010c603', pg_temp.id('t1'), '00000000-0000-0000-0000-000000010603', false, now()),
  ('00000000-0000-0000-0000-00000010c604', pg_temp.id('t1'), '00000000-0000-0000-0000-000000010604', true, now()),
  ('00000000-0000-0000-0000-00000010c605', pg_temp.id('t1'), '00000000-0000-0000-0000-000000010605', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
values (pg_temp.id('t1'), '00000000-0000-0000-0000-00000010c603', pg_temp.id('north'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000010c603'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000010c604'::uuid, 'accountant'),
             ('00000000-0000-0000-0000-00000010c605'::uuid, 'inventory_manager')) as m (id, role_key)
  on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

-- ── Ordering ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010601'); end $$;
select lives_ok(
  $$ insert into ids select 'po1', (public.create_purchase_order(pg_temp.id('t1'),
       pg_temp.order_data('local', 'wmain', jsonb_build_array(
         pg_temp.line('sham', 10, 50),
         jsonb_build_object('variant_id', pg_temp.id('oilv'), 'quantity', 2.5, 'tax_rate_id', null)))
       || '{"notes": "Before Diwali", "expected_date": "2099-01-31"}') ->> 'id')::uuid $$,
  'the owner orders from a supplier in the same state');
select results_eq(
  $$ select status, supply, subtotal, cgst_total, sgst_total, igst_total, tax_total, total, notes, branch_id
     from public.purchase_orders where id = pg_temp.id('po1') $$,
  $$ values ('draft', 'intra', 700.00, 45.00, 45.00, 0.00, 90.00, 790.00, 'Before Diwali', pg_temp.id('main')) $$,
  '... a draft for the warehouse''s branch: CGST + SGST on the shampoo''s 18%, none on the oil');
select results_eq(
  $$ select sort, quantity, unit_cost, tax_rate, amount, tax_amount, total, qty_received
     from public.purchase_order_items where purchase_order_id = pg_temp.id('po1') order by sort $$,
  $$ values (0::smallint, 10.000, 50.00, 18.00, 500.00, 90.00, 590.00, 0.000),
            (1::smallint, 2.500, 80.00, 0.00, 200.00, 0.00, 200.00, 0.000) $$,
  '... lines in order; no cost: the purchase price');
select matches(
  (select po_number from public.purchase_orders where id = pg_temp.id('po1')),
  '^PO/[0-9]{2}-[0-9]{2}/0001$', 'numbered in the branch''s purchase order series');
select is(
  (select order_date from public.purchase_orders where id = pg_temp.id('po1')),
  (now() at time zone 'Asia/Kolkata')::date, '... dated today in the business''s time zone');

select lives_ok(
  $$ insert into ids select 'po2', (public.create_purchase_order(pg_temp.id('t1'),
       pg_temp.order_data('kerala', 'wmain', jsonb_build_array(pg_temp.line('sham', 4, 100)))) ->> 'id')::uuid $$,
  'an order from another state');
select results_eq(
  $$ select supply, cgst_total, igst_total, total, right(po_number, 4) from public.purchase_orders where id = pg_temp.id('po2') $$,
  $$ values ('inter', 0.00, 72.00, 472.00, '0002') $$,
  '... is IGST, and the next number');
select lives_ok(
  $$ insert into ids select 'po3', (public.create_purchase_order(pg_temp.id('t1'),
       pg_temp.order_data('cash', 'wnorth', jsonb_build_array(pg_temp.line('sham', 1, 100)))) ->> 'id')::uuid $$,
  'an order from a supplier without a GSTIN, for the other branch');
select results_eq(
  $$ select supply, tax_total, total, left(po_number, 4) from public.purchase_orders where id = pg_temp.id('po3') $$,
  $$ values (null::text, 0.00, 100.00, 'PO2/') $$,
  '... has no GST, and the branch''s own series');

select throws_ok(
  $$ select public.create_purchase_order(pg_temp.id('t1'), pg_temp.order_data('local', 'wmain', '[]')) $$,
  '22023', 'lines: add at least one item', 'an order needs a line');
select throws_ok(
  $$ select public.create_purchase_order(pg_temp.id('t1'), pg_temp.order_data('local', 'wmain',
       jsonb_build_array(pg_temp.line('sham', 1), pg_temp.line('sham', 2)))) $$,
  '22023', 'lines.1.variant_id: this item is already in the list', 'an item once');
select throws_ok(
  $$ select public.create_purchase_order(pg_temp.id('t1'), pg_temp.order_data('local', 'wmain',
       jsonb_build_array(pg_temp.line('sham', 0)))) $$,
  '22023', 'lines.0.quantity: enter a quantity above 0', 'quantities above 0');
select throws_ok(
  $$ select public.create_purchase_order(pg_temp.id('t1'), pg_temp.order_data('sleepy', 'wmain',
       jsonb_build_array(pg_temp.line('sham', 1)))) $$,
  '22023', 'supplier: Sleepy Co is inactive; make it active first', 'not from an inactive supplier');
select throws_ok(
  $$ select public.create_purchase_order(pg_temp.id('t1'), pg_temp.order_data('local', 'wmain',
       jsonb_build_array(pg_temp.line('sham', 1))) || '{"order_date": "2099-02-01", "expected_date": "2099-01-01"}') $$,
  '22023', 'expected_date: the expected date can''t be before the order date', 'expected after ordered');
select throws_ok(
  $$ select public.create_purchase_order(pg_temp.id('t1'), jsonb_build_object('supplier_id', pg_temp.id('local'),
       'warehouse_id', gen_random_uuid(), 'lines', jsonb_build_array(pg_temp.line('sham', 1)))) $$,
  '22023', 'warehouse: choose where the goods go', 'a warehouse of the business');
select throws_ok(
  $$ select public.create_purchase_order(pg_temp.id('t1'), pg_temp.order_data('local', 'wmain',
       jsonb_build_array(jsonb_build_object('variant_id', pg_temp.id('sham'), 'quantity', 1,
                                            'tax_rate_id', gen_random_uuid())))) $$,
  '22023', 'lines.0.tax_rate_id: choose an active tax rate', 'an active tax rate');

-- ── Changing a draft ───────────────────────────────────────────────────────
select lives_ok(
  $$ select public.update_purchase_order(pg_temp.id('po1'), jsonb_build_object(
       'supplier_id', pg_temp.id('kerala'), 'notes', null,
       'lines', jsonb_build_array(pg_temp.line('oilv', 5, 90)))) $$,
  'a draft''s supplier and lines change');
select results_eq(
  $$ select supply, subtotal, tax_total, total, notes, supplier_id = pg_temp.id('kerala'),
            (select count(*)::integer from public.purchase_order_items i where i.purchase_order_id = po.id)
     from public.purchase_orders po where id = pg_temp.id('po1') $$,
  $$ values ('inter', 450.00, 0.00, 450.00, null::text, true, 1) $$,
  '... its GST and totals follow');
select lives_ok(
  $$ select public.update_purchase_order(pg_temp.id('po1'), '{"notes": "Call first"}') $$,
  'a note alone');
select is(
  (select total from public.purchase_orders where id = pg_temp.id('po1')), 450.00, '... keeps the lines');
select throws_ok(
  $$ select public.update_purchase_order(pg_temp.id('po1'), jsonb_build_object('warehouse_id', pg_temp.id('wnorth'))) $$,
  '22023', 'warehouse: choose a warehouse of the same branch', 'the branch stays (and the number with it)');
select throws_ok(
  $$ select public.update_purchase_order(pg_temp.id('po1'), '{"order_date": "2020-05-01"}') $$,
  '22023', null, '... and the financial year');

-- ── Approving and cancelling ───────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010605'); end $$;
select throws_ok(
  $$ select public.approve_purchase_order(pg_temp.id('po1')) $$,
  '42501', null, 'the inventory manager prepares orders but doesn''t approve them');
select lives_ok(
  $$ select public.update_purchase_order(pg_temp.id('po1'), jsonb_build_object(
       'lines', jsonb_build_array(pg_temp.line('oilv', 6, 90)))) $$,
  '... and changes drafts');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010604'); end $$;
select lives_ok(
  $$ select public.approve_purchase_order(pg_temp.id('po1')) $$, 'the accountant approves');
select results_eq(
  $$ select status, approved_by, approved_at is not null from public.purchase_orders where id = pg_temp.id('po1') $$,
  $$ values ('approved', '00000000-0000-0000-0000-000000010604'::uuid, true) $$,
  '... who and when');
select throws_ok(
  $$ select public.approve_purchase_order(pg_temp.id('po1')) $$,
  'MZ045', 'only a draft purchase order can be approved', 'once');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010601'); end $$;
select throws_ok(
  $$ select public.update_purchase_order(pg_temp.id('po1'), '{"notes": "Too late"}') $$,
  'MZ045', 'only a draft purchase order can be changed', 'an approved order doesn''t change');
select throws_ok(
  $$ select public.delete_supplier(pg_temp.id('kerala')) $$,
  'MZ045', 'this supplier has open purchase orders; receive or cancel them first',
  'a supplier with open orders stays');
select lives_ok(
  $$ select public.cancel_purchase_order(pg_temp.id('po1'), '  Supplier out of stock  ') $$,
  'the owner cancels an approved order nothing was received against');
select results_eq(
  $$ select status, cancel_reason, cancelled_by from public.purchase_orders where id = pg_temp.id('po1') $$,
  $$ values ('cancelled', 'Supplier out of stock', '00000000-0000-0000-0000-000000010601'::uuid) $$,
  '... with the reason');
select throws_ok(
  $$ select public.cancel_purchase_order(pg_temp.id('po1')) $$,
  'MZ045', 'only a draft or approved purchase order can be cancelled', 'once');
reset role;
update public.purchase_order_items set qty_received = 1 where purchase_order_id = pg_temp.id('po2');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010601'); end $$;
select throws_ok(
  $$ select public.cancel_purchase_order(pg_temp.id('po2')) $$,
  'MZ045', 'goods have been received against this purchase order', 'not once goods came in');

-- ── A branch's own orders ──────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010603'); end $$;
select lives_ok(
  $$ insert into ids select 'po4', (public.create_purchase_order(pg_temp.id('t1'),
       pg_temp.order_data('local', 'wnorth', jsonb_build_array(pg_temp.line('oilv', 3)))) ->> 'id')::uuid $$,
  'a branch manager orders for their branch');
select throws_ok(
  $$ select public.create_purchase_order(pg_temp.id('t1'), pg_temp.order_data('local', 'wmain',
       jsonb_build_array(pg_temp.line('oilv', 3)))) $$,
  '42501', null, '... not for another branch');
select throws_ok(
  $$ select public.update_purchase_order(pg_temp.id('po4'), '{"notes": "x"}') $$,
  '42501', null, '... and doesn''t change or approve orders');
select results_eq(
  $$ select right(po_number, 4) from public.purchase_orders order by po_number $$,
  $$ values ('0001'), ('0002') $$,
  '... seeing only their branch''s orders');
select is(
  (select count(*)::integer from public.purchase_order_items), 2, '... and their lines');

-- ── Who may ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010606'); end $$;
select throws_ok(
  $$ select public.create_purchase_order(pg_temp.id('t3'), '{}') $$,
  '22023', 'warehouse: choose where the goods go', 'another business''s warehouses aren''t theirs');
select is((select count(*)::integer from public.purchase_orders), 0, 'nor its orders');
reset role;

-- ── Numbering and history ──────────────────────────────────────────────────
select results_eq(
  $$ select s.prefix, b.is_default from public.document_series s
     join public.tenant_branches b on b.id = s.branch_id
     where s.tenant_id = pg_temp.id('t1') and s.doc_type = 'purchase_order' order by s.prefix $$,
  $$ values ('PO/', true), ('PO2/', false) $$,
  'each branch has a purchase order series (Settings → Numbering)');
select results_eq(
  $$ select action, count(*)::integer from audit.logs
     where tenant_id = pg_temp.id('t1') and entity_type = 'purchase_order' group by action order by action $$,
  $$ values ('purchase_order.approved', 1), ('purchase_order.cancelled', 1), ('purchase_order.created', 4),
            ('purchase_order.updated', 3) $$,
  'every change is audited');
select ok(
  (select bool_and(i.tax_rate_id is null) from public.purchase_order_items i
   where i.purchase_order_id = pg_temp.id('po3')) is false,
  'lines keep the product''s rate even when the supplier charges no GST');
select is(
  (select tax_rate from public.purchase_order_items i where i.purchase_order_id = pg_temp.id('po3')), 0.00,
  '... at 0%');

select * from finish();
rollback;
