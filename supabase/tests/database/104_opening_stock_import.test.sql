-- Task 13.3: opening stock from a file (migration 20270124090000_opening_stock_import).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(18);

-- A owns T1 (Professional: Inventory; branches Main + North) · M is the Branch
-- manager of North only · S has the Staff role in T1 · C owns T3 (Starter)
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000010401', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000010403', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000010404', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000010405', 'c@example.com', now());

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

-- A ready row, as the app stores it.
create function pg_temp.row(p_line integer, p_warehouse text, p_variant text, p_quantity numeric,
                            p_cost numeric default null)
returns jsonb language sql stable as $$
  select jsonb_build_object('line', p_line, 'data', jsonb_strip_nulls(jsonb_build_object(
    'warehouse_id', pg_temp.id(p_warehouse), 'variant_id', pg_temp.id(p_variant),
    'quantity', p_quantity, 'unit_cost', p_cost, 'warehouse', p_warehouse, 'item', p_variant)))
$$;
grant execute on function pg_temp.row(integer, text, text, numeric, numeric) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010401'); end $$;
insert into ids values ('t1', public.provision_tenant('osi-one', 'One', 'One', 'retail', 'professional'));
insert into ids values ('shampoo', public.create_product(pg_temp.id('t1'),
  '{"name": "Shampoo", "variants": [{"selling_price": 100, "purchase_price": 45}]}'));
insert into ids values ('oil', public.create_product(pg_temp.id('t1'),
  '{"name": "Hair oil", "variants": [{"selling_price": 150, "purchase_price": 80}]}'));
insert into ids select 'sham', id from public.product_variants where product_id = pg_temp.id('shampoo');
insert into ids select 'oilv', id from public.product_variants where product_id = pg_temp.id('oil');
insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
reset role;
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code) values (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010401'); end $$;
insert into ids values ('wmain', public.create_warehouse(pg_temp.id('t1'),
  jsonb_build_object('branch_id', pg_temp.id('main'), 'name', 'Main store')));
insert into ids values ('wnorth', public.create_warehouse(pg_temp.id('t1'),
  jsonb_build_object('branch_id', pg_temp.id('north'), 'name', 'North store')));
-- Hair oil is already counted at the main store.
do $$ begin
  perform public.record_opening_stock(pg_temp.id('t1'), jsonb_build_object('warehouse_id', pg_temp.id('wmain'),
    'lines', jsonb_build_array(jsonb_build_object('variant_id', pg_temp.id('oilv'), 'quantity', 2))));
end $$;
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010405'); end $$;
insert into ids values ('t3', public.provision_tenant('osi-three', 'Three', 'Three', 'retail', 'starter'));
reset role;

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000010c403', pg_temp.id('t1'), '00000000-0000-0000-0000-000000010403', false, now()),
  ('00000000-0000-0000-0000-00000010c404', pg_temp.id('t1'), '00000000-0000-0000-0000-000000010404', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
values (pg_temp.id('t1'), '00000000-0000-0000-0000-00000010c403', pg_temp.id('north'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000010c403'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000010c404'::uuid, 'staff')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');
-- The branch manager may import (Import & export) in this business.
insert into public.role_permissions (tenant_id, role_id, permission_key, scope)
select r.tenant_id, r.id, 'core.import_export.create', 'all' from public.roles r
where r.tenant_id = pg_temp.id('t1') and r.key = 'branch_manager'
on conflict do nothing;

select function_privs_are('app_private', 'record_opening_line',
  array['uuid', 'uuid', 'uuid', 'numeric', 'numeric', 'text', 'uuid', 'text'],
  'authenticated', array[]::text[], 'members don''t count stock directly');

-- ── The preview's checks ───────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010401'); end $$;
select is(
  public.find_existing_keys(pg_temp.id('t1'), 'opening_stock', jsonb_build_object('pairs', jsonb_build_array(
    pg_temp.id('wmain') || ':' || pg_temp.id('oilv'), pg_temp.id('wmain') || ':' || pg_temp.id('sham')))),
  jsonb_build_object('pairs', jsonb_build_array(pg_temp.id('wmain') || ':' || pg_temp.id('oilv'))),
  'the preview learns which items are already counted at their warehouse');
select throws_ok(
  $$ select public.create_import_job(pg_temp.id('t1'), '{"entity": "products", "rows_total": 0}') $$,
  '22023', 'unknown import: products', 'only the kinds the framework knows');

-- ── Running it ─────────────────────────────────────────────────────────────
select lives_ok(
  $$ insert into ids values ('job', public.create_import_job(pg_temp.id('t1'), jsonb_build_object(
       'entity', 'opening_stock', 'file_name', 'stock.xlsx', 'rows_total', 4,
       'rows', jsonb_build_array(
         pg_temp.row(2, 'wmain', 'sham', 10, 50),
         pg_temp.row(3, 'wmain', 'oilv', 3),
         pg_temp.row(4, 'wnorth', 'sham', 4)),
       'errors', jsonb_build_array(jsonb_build_object('line', 5, 'column', 'SKU', 'message', 'No item has this SKU.'))))) $$,
  'the owner stores an opening-stock import');
select is(
  public.commit_import_job(pg_temp.id('job')),
  '{"status": "partially_completed", "rows_total": 4, "rows_failed": 2, "rows_succeeded": 2}'::jsonb,
  'running it counts the ready rows; one already counted fails on its own');
select results_eq(
  $$ select (e ->> 'line')::integer, e ->> 'message' from public.import_jobs j, jsonb_array_elements(j.errors) e
     where j.id = pg_temp.id('job') order by 1 $$,
  $$ values (3, 'this item already has stock movements at this warehouse'), (5, 'No item has this SKU.') $$,
  '... and is reported with the preview''s problems');
select results_eq(
  $$ select w.name, b.qty_on_hand, b.avg_cost from public.stock_balances b
     join public.warehouses w on w.id = b.warehouse_id
     where b.variant_id = pg_temp.id('sham') order by w.name $$,
  $$ values ('Main store', 10.000, 50.0000), ('North store', 4.000, 45.0000) $$,
  'the stock is counted: the cost given, or the purchase price');
select results_eq(
  $$ select txn_type, source_type, source_id = pg_temp.id('job'), note, created_by from public.inventory_transactions
     where variant_id = pg_temp.id('sham') order by seq $$,
  $$ values ('opening', 'import_job', true, 'Imported from stock.xlsx', '00000000-0000-0000-0000-000000010401'::uuid),
            ('opening', 'import_job', true, 'Imported from stock.xlsx', '00000000-0000-0000-0000-000000010401'::uuid) $$,
  'its ledger lines share the import''s id');
select is(
  (select qty_on_hand from public.stock_balances where variant_id = pg_temp.id('oilv') and warehouse_id = pg_temp.id('wmain')),
  2.000, 'the item counted before keeps its count');
select is(
  public.commit_import_job(pg_temp.id('job')),
  '{"status": "partially_completed", "rows_total": 4, "rows_failed": 2, "rows_succeeded": 2}'::jsonb,
  'running it again changes nothing');
select is(
  (select count(*)::integer from public.inventory_transactions where tenant_id = pg_temp.id('t1')), 3,
  '... and moves no more stock');
reset role;
select results_eq(
  $$ select action, changes ->> 'entity', changes ->> 'rows_succeeded' from audit.logs
     where tenant_id = pg_temp.id('t1') and action = 'import.completed' $$,
  $$ values ('import.completed', 'opening_stock', '2') $$,
  'the import is audited once');

-- ── A branch's own warehouses only ─────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010403'); end $$;
select lives_ok(
  $$ insert into ids values ('mjob', public.create_import_job(pg_temp.id('t1'), jsonb_build_object(
       'entity', 'opening_stock', 'file_name', 'north.csv', 'rows_total', 2,
       'rows', jsonb_build_array(pg_temp.row(2, 'wnorth', 'oilv', 6), pg_temp.row(3, 'wmain', 'sham', 1))))) $$,
  'a branch manager imports opening stock');
select is(
  (public.commit_import_job(pg_temp.id('mjob'))) ->> 'rows_succeeded', '1',
  '... and counts at their branch''s warehouse');
select results_eq(
  $$ select e ->> 'message' from public.import_jobs j, jsonb_array_elements(j.errors) e where j.id = pg_temp.id('mjob') $$,
  $$ values ('you can''t count stock at Main store (another branch)') $$,
  '... but not at another branch''s');

-- ── Who may ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010404'); end $$;
select throws_ok(
  $$ select public.create_import_job(pg_temp.id('t1'), '{"entity": "opening_stock", "rows_total": 0}') $$,
  '42501', null, 'staff don''t import stock');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010405'); end $$;
select throws_ok(
  $$ select public.create_import_job(pg_temp.id('t3'), '{"entity": "opening_stock", "rows_total": 0}') $$,
  '42501', 'this needs the Inventory Management module', 'a plan without Inventory imports no stock');
select throws_ok(
  $$ select public.find_existing_keys(pg_temp.id('t3'), 'opening_stock', '{"pairs": []}') $$,
  '42501', 'this needs the Inventory Management module', '... nor checks it');
reset role;

select * from finish();
rollback;
