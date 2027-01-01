-- Task 13.2: warehouses and the stock ledger (migration 20270123090000_warehouses_stock_ledger).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(70);

-- A owns T1 (Professional: Inventory; branches Main + North) · M is the Branch
-- manager of North only · S has the Staff role in T1 · B owns T2 (Professional)
-- · C owns T3 (Starter: no Inventory)
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000010301', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000010302', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000010303', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000010304', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000010305', 'c@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

-- Every id the tests need is captured here, as postgres: RLS hides other
-- businesses' rows once a user is signed in.
create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;

-- One movement in T1, as the function's callers make it.
create function pg_temp.move(p_variant text, p_warehouse text, p_type text, p_in numeric, p_out numeric,
                             p_cost numeric default null)
returns numeric language sql as $$
  select (app_private.stock_move(pg_temp.id('t1'), pg_temp.id(p_warehouse), pg_temp.id(p_variant), p_type,
                                 p_in, p_out, p_cost)).balance_after
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010301'); end $$;
insert into ids values ('t1', public.provision_tenant('sl-one', 'One', 'One', 'retail', 'professional'));
insert into ids values ('shampoo', public.create_product(pg_temp.id('t1'),
  '{"name": "Shampoo", "variants": [{"selling_price": 100, "purchase_price": 50}]}'));
insert into ids values ('oil', public.create_product(pg_temp.id('t1'),
  '{"name": "Hair oil", "variants": [{"selling_price": 150, "purchase_price": 80}]}'));
insert into ids select 'sham', id from public.product_variants where product_id = pg_temp.id('shampoo');
insert into ids select 'oilv', id from public.product_variants where product_id = pg_temp.id('oil');
insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010302'); end $$;
insert into ids values ('t2', public.provision_tenant('sl-two', 'Two', 'Two', 'retail', 'professional'));
insert into ids values ('t2prod', public.create_product(pg_temp.id('t2'),
  '{"name": "Their soap", "variants": [{"selling_price": 40}]}'));
insert into ids select 't2var', id from public.product_variants where product_id = pg_temp.id('t2prod');
insert into ids select 't2main', id from public.tenant_branches where tenant_id = pg_temp.id('t2') and is_default;
insert into ids values ('t2wh', public.create_warehouse(pg_temp.id('t2'),
  jsonb_build_object('branch_id', pg_temp.id('t2main'), 'name', 'Their store')));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010305'); end $$;
insert into ids values ('t3', public.provision_tenant('sl-three', 'Three', 'Three', 'retail', 'starter'));
insert into ids select 't3main', id from public.tenant_branches where tenant_id = pg_temp.id('t3') and is_default;
reset role;

insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code) values (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH');
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000010b303', pg_temp.id('t1'), '00000000-0000-0000-0000-000000010303', false, now()),
  ('00000000-0000-0000-0000-00000010b304', pg_temp.id('t1'), '00000000-0000-0000-0000-000000010304', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
values (pg_temp.id('t1'), '00000000-0000-0000-0000-00000010b303', pg_temp.id('north'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000010b303'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000010b304'::uuid, 'staff')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

-- ── Access to the functions ────────────────────────────────────────────────
select function_privs_are('public', 'create_warehouse', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot create warehouses');
select function_privs_are('app_private', 'stock_move',
  array['uuid', 'uuid', 'uuid', 'text', 'numeric', 'numeric', 'numeric', 'text', 'uuid', 'text',
        'timestamp with time zone'],
  'authenticated', array[]::text[], 'members cannot move stock directly: only through the functions');
select results_eq(
  $$ select role_template_key, string_agg(permission_key, ',' order by permission_key)
     from platform.role_template_permissions
     where permission_key like 'inventory.warehouse.%' and role_template_key in ('branch_manager', 'staff')
     group by 1 order by 1 $$,
  $$ values ('branch_manager', 'inventory.warehouse.create,inventory.warehouse.update,inventory.warehouse.view'),
            ('staff', 'inventory.warehouse.view') $$,
  'the new permission is in the role templates');

-- ── Warehouses ─────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010301'); end $$;
select lives_ok(
  $$ insert into ids values ('wmain', public.create_warehouse(pg_temp.id('t1'),
       jsonb_build_object('branch_id', pg_temp.id('main'), 'name', '  Main store ', 'code', ''))) $$,
  'the owner adds a warehouse');
select lives_ok(
  $$ insert into ids values ('wgod', public.create_warehouse(pg_temp.id('t1'),
       jsonb_build_object('branch_id', pg_temp.id('main'), 'name', 'Godown', 'code', ' godown '))) $$,
  '... and another with its own code');
select results_eq(
  $$ select name, code, is_default from public.warehouses where tenant_id = pg_temp.id('t1') order by is_default desc $$,
  $$ values ('Main store', 'WH-1', true), ('Godown', 'GODOWN', false) $$,
  'trimmed, the code given in capitals or WH-n, and the first of the branch is its default');
select lives_ok(
  $$ insert into ids values ('wback', public.create_warehouse(pg_temp.id('t1'),
       jsonb_build_object('branch_id', pg_temp.id('main'), 'name', 'Back room', 'is_default', true))) $$,
  'a new default for the branch');
select results_eq(
  $$ select code from public.warehouses where tenant_id = pg_temp.id('t1') and is_default $$,
  $$ values ('WH-3') $$,
  '... replaces the old one');
select throws_ok(
  $$ select public.create_warehouse(pg_temp.id('t1'),
       jsonb_build_object('branch_id', pg_temp.id('main'), 'name', 'Other', 'code', 'GODOWN')) $$,
  '23505', null, 'codes are unique in the business');
select throws_ok(
  $$ select public.create_warehouse(pg_temp.id('t1'),
       jsonb_build_object('branch_id', pg_temp.id('main'), 'name', 'godown')) $$,
  '23505', null, 'and names in the branch');
select throws_ok(
  $$ select public.create_warehouse(pg_temp.id('t1'),
       jsonb_build_object('branch_id', pg_temp.id('main'), 'name', 'Odd', 'code', 'A B')) $$,
  '22023', 'code: use up to 12 letters, digits or dashes', 'a code is letters, digits and dashes');
select throws_ok(
  $$ select public.create_warehouse(pg_temp.id('t1'), '{"name": "Nowhere"}') $$,
  '22023', 'branch: choose the branch the warehouse belongs to', 'a warehouse needs its branch');
select throws_ok(
  $$ select public.create_warehouse(pg_temp.id('t1'), jsonb_build_object('branch_id', pg_temp.id('main'))) $$,
  '22023', 'name: give the warehouse a name of up to 60 characters', 'and a name');
select throws_ok(
  $$ select public.create_warehouse(pg_temp.id('t1'),
       jsonb_build_object('branch_id', pg_temp.id('t2main'), 'name', 'Theirs')) $$,
  '22023', 'branch: choose one of the business''s branches', 'not another business''s branch');
select throws_ok(
  $$ select public.create_warehouse(pg_temp.id('t1'),
       jsonb_build_object('branch_id', pg_temp.id('main'), 'name', 'X', 'stock', 1)) $$,
  '22023', 'unknown field: stock', 'unknown fields are refused');

select lives_ok(
  $$ select public.update_warehouse(pg_temp.id('wgod'), '{"name": "Godown 1", "code": "gd-1"}') $$,
  'a warehouse is renamed');
select results_eq(
  $$ select name, code from public.warehouses where id = pg_temp.id('wgod') $$,
  $$ values ('Godown 1', 'GD-1') $$,
  '... with its new code');
select throws_ok(
  $$ select public.update_warehouse(pg_temp.id('wgod'), jsonb_build_object('branch_id', pg_temp.id('north'))) $$,
  '22023', 'unknown field: branch_id', 'its branch stays');
select throws_ok(
  $$ select public.update_warehouse(pg_temp.id('wback'), '{"is_default": false}') $$,
  '22023', 'is_default: make another warehouse the branch''s default instead', 'a branch keeps a default');
select lives_ok(
  $$ select public.update_warehouse(pg_temp.id('wmain'), '{"is_default": true}') $$,
  'another warehouse becomes the default');
select results_eq(
  $$ select code from public.warehouses where tenant_id = pg_temp.id('t1') and is_default $$,
  $$ values ('WH-1') $$,
  '... and the old default isn''t any more');

-- ── Who may ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010303'); end $$;
select lives_ok(
  $$ insert into ids values ('wnorth', public.create_warehouse(pg_temp.id('t1'),
       jsonb_build_object('branch_id', pg_temp.id('north'), 'name', 'North store'))) $$,
  'a branch manager adds a warehouse to their branch');
select throws_ok(
  $$ select public.create_warehouse(pg_temp.id('t1'),
       jsonb_build_object('branch_id', pg_temp.id('main'), 'name', 'Mine')) $$,
  '42501', 'this needs access to all branches', '... but not to another branch');
select throws_ok(
  $$ select public.update_warehouse(pg_temp.id('wgod'), '{"name": "Mine"}') $$,
  '42501', 'this needs access to all branches', '... nor changes another branch''s');
select throws_ok(
  $$ select public.delete_warehouse(pg_temp.id('wnorth')) $$,
  '42501', 'you are not allowed to do this (inventory.warehouse.delete)', '... nor removes one');
select results_eq(
  $$ select name, is_default from public.warehouses $$,
  $$ values ('North store', true) $$,
  'they see their branch''s warehouses only');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010304'); end $$;
select throws_ok(
  $$ select public.create_warehouse(pg_temp.id('t1'),
       jsonb_build_object('branch_id', pg_temp.id('main'), 'name', 'Staff room')) $$,
  '42501', 'you are not allowed to do this (inventory.warehouse.create)', 'staff don''t add warehouses');
select is((select count(*)::integer from public.warehouses), 4, '... but see them all');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010305'); end $$;
select throws_ok(
  $$ select public.create_warehouse(pg_temp.id('t3'),
       jsonb_build_object('branch_id', pg_temp.id('t3main'), 'name', 'Store')) $$,
  '42501', 'this needs the Inventory Management module', 'a plan without Inventory has no warehouses');
reset role;

-- ── Opening stock ──────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010301'); end $$;
select lives_ok(
  $$ insert into ids select 'opening', (public.record_opening_stock(pg_temp.id('t1'), jsonb_build_object(
       'warehouse_id', pg_temp.id('wmain'), 'note', 'Stock count 1 Jan',
       'lines', jsonb_build_array(
         jsonb_build_object('variant_id', pg_temp.id('sham'), 'quantity', 10, 'unit_cost', 50),
         jsonb_build_object('variant_id', pg_temp.id('oilv'), 'quantity', '4.5')))) ->> 'id')::uuid $$,
  'the owner records opening stock');
select results_eq(
  $$ select v.id = pg_temp.id('sham'), b.qty_on_hand, b.avg_cost, b.qty_reserved
     from public.stock_balances b join public.product_variants v on v.id = b.variant_id
     where b.warehouse_id = pg_temp.id('wmain') order by 1 desc $$,
  $$ values (true, 10.000, 50.0000, 0.000), (false, 4.500, 80.0000, 0.000) $$,
  'the balances: quantity, and the cost given or the purchase price');
select results_eq(
  $$ select txn_type, qty_in, qty_out, unit_cost, balance_after, source_type, source_id = pg_temp.id('opening'),
            note, created_by
     from public.inventory_transactions where warehouse_id = pg_temp.id('wmain') order by seq $$,
  $$ values ('opening', 10.000, 0.000, 50.0000, 10.000, 'opening_stock', true, 'Stock count 1 Jan',
             '00000000-0000-0000-0000-000000010301'::uuid),
            ('opening', 4.500, 0.000, 80.0000, 4.500, 'opening_stock', true, 'Stock count 1 Jan',
             '00000000-0000-0000-0000-000000010301'::uuid) $$,
  '... and a ledger line for each, in order, grouped by the entry');
select throws_ok(
  $$ select public.record_opening_stock(pg_temp.id('t1'), jsonb_build_object(
       'warehouse_id', pg_temp.id('wmain'), 'lines', jsonb_build_array(
         jsonb_build_object('variant_id', pg_temp.id('sham'), 'quantity', 2)))) $$,
  '22023', 'lines.0.variant_id: this item already has stock movements at this warehouse',
  'an item already counted at the warehouse is refused');
select throws_ok(
  $$ select public.record_opening_stock(pg_temp.id('t1'), jsonb_build_object(
       'warehouse_id', pg_temp.id('wgod'), 'lines', jsonb_build_array(
         jsonb_build_object('variant_id', pg_temp.id('sham'), 'quantity', 2),
         jsonb_build_object('variant_id', pg_temp.id('sham'), 'quantity', 3)))) $$,
  '22023', 'lines.1.variant_id: this item is already in the list', 'an item once per entry');
select throws_ok(
  $$ select public.record_opening_stock(pg_temp.id('t1'), jsonb_build_object(
       'warehouse_id', pg_temp.id('wgod'), 'lines', jsonb_build_array(
         jsonb_build_object('variant_id', pg_temp.id('sham'), 'quantity', 0)))) $$,
  '22023', 'lines.0.quantity: enter a quantity above 0', 'a quantity above 0');
select throws_ok(
  $$ select public.record_opening_stock(pg_temp.id('t1'), jsonb_build_object(
       'warehouse_id', pg_temp.id('wgod'), 'lines', '[]'::jsonb)) $$,
  '22023', 'lines: add at least one item', 'at least one line');
select throws_ok(
  $$ select public.record_opening_stock(pg_temp.id('t1'), jsonb_build_object(
       'warehouse_id', pg_temp.id('wgod'), 'lines', jsonb_build_array(
         jsonb_build_object('variant_id', pg_temp.id('t2var'), 'quantity', 1)))) $$,
  '22023', 'lines.0.variant_id: choose a product', 'not another business''s product');
select throws_ok(
  $$ select public.record_opening_stock(pg_temp.id('t1'), jsonb_build_object(
       'warehouse_id', pg_temp.id('t2wh'), 'lines', jsonb_build_array(
         jsonb_build_object('variant_id', pg_temp.id('sham'), 'quantity', 1)))) $$,
  '22023', 'warehouse: choose a warehouse', 'nor its warehouse');
select is((select count(*)::integer from public.inventory_transactions where tenant_id = pg_temp.id('t1')), 2,
  'a refused entry moves nothing');
reset role;

-- ── stock_move: balance, cost and the negative-stock rule ──────────────────
select is(pg_temp.move('sham', 'wmain', 'sale', 0, 3), 7.000, 'an outflow takes stock out');
select results_eq(
  $$ select unit_cost, balance_after from public.inventory_transactions
     where variant_id = pg_temp.id('sham') order by seq desc limit 1 $$,
  $$ values (50.0000, 7.000) $$,
  '... valued at the average cost');
select is(pg_temp.move('sham', 'wmain', 'grn', 5, 0, 62), 12.000, 'an inflow adds stock');
select is((select avg_cost from public.stock_balances where variant_id = pg_temp.id('sham')
            and warehouse_id = pg_temp.id('wmain')), 55.0000,
  '... and the weighted average cost: (7 × 50 + 5 × 62) / 12');
select throws_ok(
  $$ select pg_temp.move('sham', 'wmain', 'sale', 0, 20) $$,
  'MZ043', 'not enough stock: 12 on hand', 'no more out than is on hand');
select is((select qty_on_hand from public.stock_balances where variant_id = pg_temp.id('sham')
            and warehouse_id = pg_temp.id('wmain')), 12.000, '... and nothing moved');
select throws_ok(
  $$ select pg_temp.move('sham', 'wmain', 'opening', 0, 1) $$,
  '23514', null, 'an opening line only adds');
select throws_ok(
  $$ select pg_temp.move('sham', 'wmain', 'adjust', 0, 0) $$,
  '22023', 'quantity: enter a quantity above 0', 'a movement moves something');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010304'); end $$;
select throws_ok(
  $$ select public.update_inventory_settings(pg_temp.id('t1'), '{"allow_negative_stock": true}') $$,
  '42501', null, 'staff don''t change the stock rules');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010301'); end $$;
select throws_ok(
  $$ select public.update_inventory_settings(pg_temp.id('t1'), '{"allow_negative_stock": "yes"}') $$,
  '22023', 'allow_negative_stock must be true or false', 'the setting is true or false');
select lives_ok(
  $$ select public.update_inventory_settings(pg_temp.id('t1'), '{"allow_negative_stock": true}') $$,
  'the owner allows negative stock');
reset role;
select is(pg_temp.move('sham', 'wmain', 'sale', 0, 20), -8.000, '... and stock may go below zero');
select is(pg_temp.move('sham', 'wmain', 'grn', 10, 0, 70), 2.000, 'goods in after that');
select is((select avg_cost from public.stock_balances where variant_id = pg_temp.id('sham')
            and warehouse_id = pg_temp.id('wmain')), 70.0000,
  '... set the cost, since nothing was on hand');
select is_empty(
  $$ select b.variant_id from public.stock_balances b
     left join lateral (select coalesce(sum(t.qty_in - t.qty_out), 0) as net,
                               (array_agg(t.balance_after order by t.seq desc))[1] as last
                        from public.inventory_transactions t
                        where t.tenant_id = b.tenant_id and t.variant_id = b.variant_id
                          and t.warehouse_id = b.warehouse_id) l on true
     where b.tenant_id = pg_temp.id('t1') and (l.net <> b.qty_on_hand or l.last is distinct from b.qty_on_hand) $$,
  'every balance equals its ledger, and its last line');

-- ── The ledger is append-only ──────────────────────────────────────────────
select throws_ok(
  $$ update public.inventory_transactions set qty_in = 100 where variant_id = pg_temp.id('oilv') $$,
  '42501', 'the stock ledger can''t be changed; record a new movement', 'a ledger line is never changed');
select lives_ok(
  $$ update public.inventory_transactions set created_by = null where variant_id = pg_temp.id('oilv') $$,
  '... except that deleting its user clears who made it');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010301'); end $$;
select throws_ok(
  $$ insert into public.stock_balances (tenant_id, variant_id, warehouse_id, qty_on_hand)
     values (pg_temp.id('t1'), pg_temp.id('oilv'), pg_temp.id('wgod'), 5) $$,
  '42501', null, 'members can''t write balances directly');

-- ── Who sees stock ─────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010303'); end $$;
select lives_ok(
  $$ select public.record_opening_stock(pg_temp.id('t1'), jsonb_build_object(
       'warehouse_id', pg_temp.id('wnorth'), 'lines', jsonb_build_array(
         jsonb_build_object('variant_id', pg_temp.id('oilv'), 'quantity', 6)))) $$,
  'the branch manager counts their branch''s stock');
select throws_ok(
  $$ select public.record_opening_stock(pg_temp.id('t1'), jsonb_build_object(
       'warehouse_id', pg_temp.id('wgod'), 'lines', jsonb_build_array(
         jsonb_build_object('variant_id', pg_temp.id('oilv'), 'quantity', 6)))) $$,
  '42501', 'this needs access to all branches', '... not another branch''s');
select results_eq(
  $$ select (select count(*)::integer from public.stock_balances),
            (select count(*)::integer from public.inventory_transactions) $$,
  $$ values (1, 1) $$,
  'they see their branch''s stock and ledger only');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010304'); end $$;
select results_eq(
  $$ select (select count(*)::integer from public.stock_balances),
            (select count(*)::integer from public.inventory_transactions) $$,
  $$ values (3, 7) $$,
  'staff see every branch''s stock');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010302'); end $$;
select results_eq(
  $$ select (select count(*)::integer from public.warehouses),
            (select count(*)::integer from public.stock_balances where tenant_id = pg_temp.id('t1')),
            (select count(*)::integer from public.inventory_transactions where tenant_id = pg_temp.id('t1')) $$,
  $$ values (1, 0, 0) $$,
  'another business sees none of it');

-- ── Removing a warehouse ───────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010301'); end $$;
select throws_ok(
  $$ select public.delete_warehouse(pg_temp.id('wmain')) $$,
  'MZ044', 'this warehouse still holds stock; move it out first', 'a warehouse with stock stays');
select lives_ok(
  $$ select public.update_warehouse(pg_temp.id('wback'), '{"is_default": true}') $$,
  'the back room is the default again');
select throws_ok(
  $$ select public.delete_warehouse(pg_temp.id('wback')) $$,
  '22023', 'make another warehouse the branch''s default first', 'the default goes last');
select lives_ok(
  $$ select public.delete_warehouse(pg_temp.id('wgod')) $$,
  'an empty warehouse is removed');
select results_eq(
  $$ select code from public.warehouses where branch_id = pg_temp.id('main') order by code $$,
  $$ values ('WH-1'), ('WH-3') $$,
  '... and is gone from the list');
select lives_ok(
  $$ select public.create_warehouse(pg_temp.id('t1'),
       jsonb_build_object('branch_id', pg_temp.id('main'), 'name', 'Godown', 'code', 'GD-1')) $$,
  '... freeing its name and code');
reset role;
select throws_ok(
  $$ select pg_temp.move('sham', 'wgod', 'grn', 1, 0) $$,
  'P0002', 'warehouse not found', 'nothing moves into a removed warehouse');

select results_eq(
  $$ select action, count(*)::integer from audit.logs
     where tenant_id = pg_temp.id('t1') and (action like 'warehouse.%' or action like 'stock.%')
     group by action order by action $$,
  $$ values ('stock.opening_recorded', 2), ('warehouse.created', 5), ('warehouse.deleted', 1),
            ('warehouse.updated', 3) $$,
  'every change is audited');

select * from finish();
rollback;
