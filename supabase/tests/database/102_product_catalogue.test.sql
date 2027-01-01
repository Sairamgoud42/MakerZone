-- Task 13.1: the product catalogue (migration 20270122090000_product_catalogue).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(57);

-- A owns T1 (branches Main + North) · M is the Inventory manager of North only · S has the Staff
-- role in T1 · B owns T2
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000010201', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000010202', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000010203', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000010204', 's@example.com', now());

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

-- A product with one variant, in T1.
create function pg_temp.simple(p_name text, p_variant jsonb default '{"selling_price": 100}', p_more jsonb default '{}')
returns uuid language sql as $$
  select public.create_product(pg_temp.id('t1'),
    jsonb_build_object('name', p_name, 'variants', jsonb_build_array(p_variant)) || p_more)
$$;
grant execute on function pg_temp.simple(text, jsonb, jsonb) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010201'); end $$;
insert into ids values ('t1', public.provision_tenant('pc-one', 'One', 'One', 'salon'));
insert into ids values ('r18', public.create_tax_rate(pg_temp.id('t1'), '{"name": "GST 18%", "rate": 18}'));
insert into ids values ('r5', public.create_tax_rate(pg_temp.id('t1'), '{"name": "GST 5%", "rate": 5}'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010202'); end $$;
insert into ids values ('t2', public.provision_tenant('pc-two', 'Two', 'Two', 'retail'));
insert into ids values ('t2cat', public.create_product_category(pg_temp.id('t2'), '{"name": "Theirs"}'));
insert into ids values ('t2rate', public.create_tax_rate(pg_temp.id('t2'), '{"name": "GST 12%", "rate": 12}'));
insert into ids values ('t2prod', public.create_product(pg_temp.id('t2'),
  '{"name": "Their soap", "variants": [{"sku": "SOAP-1", "barcode": "8900000000001", "selling_price": 40}]}'));
reset role;

insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code) values (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH');
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000010a203', pg_temp.id('t1'), '00000000-0000-0000-0000-000000010203', false, now()),
  ('00000000-0000-0000-0000-00000010a204', pg_temp.id('t1'), '00000000-0000-0000-0000-000000010204', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
values (pg_temp.id('t1'), '00000000-0000-0000-0000-00000010a203', pg_temp.id('north'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000010a203'::uuid, 'inventory_manager'),
             ('00000000-0000-0000-0000-00000010a204'::uuid, 'staff')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

select function_privs_are('public', 'create_product', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot create products');

-- ── Categories ─────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010201'); end $$;
select lives_ok(
  $$ insert into ids values ('hair', public.create_product_category(pg_temp.id('t1'), '{"name": "  Hair care "}')) $$,
  'the owner adds a category');
select lives_ok(
  $$ insert into ids values ('shampoo', public.create_product_category(pg_temp.id('t1'),
       jsonb_build_object('name', 'Shampoo', 'parent_id', pg_temp.id('hair')))) $$,
  '... and a subcategory');
select lives_ok(
  $$ insert into ids values ('oils', public.create_product_category(pg_temp.id('t1'),
       jsonb_build_object('name', 'Oils', 'parent_id', pg_temp.id('hair')))) $$,
  '... and another');
select results_eq(
  $$ select name, sort, parent_id is not null from public.product_categories
     where tenant_id = pg_temp.id('t1') order by parent_id nulls first, sort $$,
  $$ values ('Hair care', 0, false), ('Shampoo', 0, true), ('Oils', 1, true) $$,
  'trimmed, and each goes last among its siblings');
select throws_ok(
  $$ select public.create_product_category(pg_temp.id('t1'),
       jsonb_build_object('name', 'Dry', 'parent_id', pg_temp.id('shampoo'))) $$,
  '22023', 'a subcategory can''t have subcategories', 'one level of subcategories');
select throws_ok(
  $$ select public.create_product_category(pg_temp.id('t1'),
       jsonb_build_object('name', 'SHAMPOO', 'parent_id', pg_temp.id('hair'))) $$,
  '23505', null, 'names are unique among siblings, ignoring case');
select lives_ok(
  $$ insert into ids values ('shampoo2', public.create_product_category(pg_temp.id('t1'), '{"name": "Shampoo"}')) $$,
  '... but a top-level category can share a subcategory''s name');
select throws_ok(
  $$ select public.create_product_category(pg_temp.id('t1'), jsonb_build_object('name', 'X', 'parent_id', pg_temp.id('t2cat'))) $$,
  '22023', 'choose a category of this business', 'only categories of this business as parents');
select throws_ok(
  $$ select public.update_product_category(pg_temp.id('hair'), jsonb_build_object('parent_id', pg_temp.id('shampoo2'))) $$,
  '22023', 'a category with subcategories can''t be a subcategory', 'a category with subcategories stays top-level');
select lives_ok(
  $$ select public.update_product_category(pg_temp.id('shampoo2'), jsonb_build_object('parent_id', pg_temp.id('hair'), 'name', 'Conditioner')) $$,
  'a top-level category becomes a subcategory');

-- ── Products ───────────────────────────────────────────────────────────────
select lives_ok(
  $$ insert into ids values ('argan', public.create_product(pg_temp.id('t1'), jsonb_build_object(
       'name', 'Argan shampoo', 'brand', 'Lumiere', 'category_id', pg_temp.id('shampoo'), 'unit', ' btl ',
       'hsn_code', '3305', 'tax_rate_id', pg_temp.id('r18'), 'price_includes_tax', true,
       'variants', jsonb_build_array(jsonb_build_object(
         'selling_price', '450', 'mrp', 500, 'purchase_price', '300.5', 'barcode', '8901234567890',
         'min_stock', '5', 'reorder_qty', 12))))) $$,
  'the owner adds a product with one variant');
select ok(
  (select p.unit = 'BTL' and p.hsn_code = '3305' and p.price_includes_tax
          and v.sku = 'SKU-00001' and v.attributes = '{}' and v.selling_price = 450.00 and v.mrp = 500
          and v.purchase_price = 300.50 and v.min_stock = 5 and v.reorder_qty = 12
   from public.products p join public.product_variants v on v.product_id = p.id
   where p.id = pg_temp.id('argan')),
  'the unit in capitals, the next free SKU, and prices as numbers');
reset role;
select is((app_private.current_usage(pg_temp.id('t1')) ->> 'products')::int, 1, 'it counts towards the plan');
select ok(
  exists (select 1 from audit.logs where tenant_id = pg_temp.id('t1') and action = 'product.created'
            and entity_id = pg_temp.id('argan')::text),
  'and is audited');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010201'); end $$;

select throws_ok($$ select public.create_product(pg_temp.id('t1'), '{"name": "Nothing"}') $$,
  '22023', 'a product needs at least one variant', 'a product has a variant');
select throws_ok($$ select pg_temp.simple('Dear', '{"selling_price": 600, "mrp": 500}') $$,
  '23514', null, 'never priced above the MRP');
select throws_ok($$ select pg_temp.simple('Free', '{"mrp": 500}') $$,
  '22023', 'enter the selling price', 'a variant has a selling price');
select throws_ok($$ select pg_temp.simple('Cheap', '{"selling_price": -1}') $$,
  '23514', null, 'prices are not negative');
select throws_ok($$ select pg_temp.simple('Odd', '{"selling_price": 1}', '{"unit": "bucket"}') $$,
  '23514', null, 'units are GST unit codes');
select throws_ok($$ select pg_temp.simple('Odd', '{"selling_price": 1}', '{"hsn_code": "33-05"}') $$,
  '23514', null, 'HSN codes are 4 to 8 digits');
select throws_ok(
  $$ select pg_temp.simple('Odd', '{"selling_price": 1}', jsonb_build_object('tax_rate_id', pg_temp.id('t2rate'))) $$,
  '22023', 'choose an active tax rate of this business', 'only tax rates of this business');
select throws_ok(
  $$ select pg_temp.simple('Odd', '{"selling_price": 1}', jsonb_build_object('category_id', pg_temp.id('t2cat'))) $$,
  '22023', 'choose a category of this business', 'only categories of this business');
select throws_ok($$ select pg_temp.simple('argan SHAMPOO', '{"selling_price": 1}', '{"brand": "lumiere"}') $$,
  '23505', null, 'one product per name and brand, ignoring case');
select lives_ok($$ insert into ids values ('argan2', pg_temp.simple('Argan shampoo', '{"selling_price": 1}', '{"brand": "Other"}')) $$,
  '... but another brand can use the name');

-- Variants
select throws_ok(
  $$ select public.create_product(pg_temp.id('t1'), '{"name": "Twins", "variants": [{"selling_price": 1}, {"selling_price": 2}]}') $$,
  '22023', 'give each variant its options, e.g. Size: M', 'several variants each need options');
select lives_ok(
  $$ insert into ids values ('oil', public.create_product(pg_temp.id('t1'), '{"name": "Hair oil", "variants": [
       {"attributes": {" Size ": " 100 ml "}, "sku": "OIL-100", "selling_price": 199},
       {"attributes": {"Size": "200 ml"}, "sku": "OIL-200", "barcode": "8901234567891", "selling_price": 349}]}')) $$,
  'a product with two sizes');
select results_eq(
  $$ select attributes, sku, sort from public.product_variants where product_id = pg_temp.id('oil') order by sort $$,
  $$ values ('{"Size": "100 ml"}'::jsonb, 'OIL-100', 0), ('{"Size": "200 ml"}'::jsonb, 'OIL-200', 1) $$,
  'options trimmed, in the order given');
select throws_ok(
  $$ select pg_temp.simple('Clash', '{"sku": "oil-100", "selling_price": 1}') $$,
  '23505', null, 'SKUs are unique in the business, ignoring case');
select throws_ok(
  $$ select pg_temp.simple('Clash', '{"barcode": "8901234567890", "selling_price": 1}') $$,
  '23505', null, 'barcodes are unique in the business');
select lives_ok(
  $$ select pg_temp.simple('Their barcode', '{"sku": "SOAP-1", "barcode": "8900000000001", "selling_price": 1}') $$,
  '... but another business''s SKU and barcode are fine');
select throws_ok(
  $$ select public.create_product_variant(pg_temp.id('oil'), '{"attributes": {"Size": "100 ml"}, "selling_price": 1}') $$,
  '23505', null, 'two variants never have the same options');
select throws_ok(
  $$ select public.create_product_variant(pg_temp.id('oil'), '{"attributes": {"Colour": "Gold"}, "selling_price": 1}') $$,
  '22023', 'give every variant the same option names, e.g. Size and Colour', 'every variant has the same option names');
select throws_ok(
  $$ select public.create_product_variant(pg_temp.id('oil'),
       '{"attributes": {"Size": "1 l", "A": "1", "B": "2", "C": "3"}, "selling_price": 1}') $$,
  '22023', 'use up to 3 options per variant', 'up to 3 options');
select lives_ok(
  $$ insert into ids values ('oil500', public.create_product_variant(pg_temp.id('oil'),
       '{"attributes": {"Size": "500 ml"}, "selling_price": 799}')) $$,
  'a variant is added');
select is((select sort from public.product_variants where id = pg_temp.id('oil500')), 2, '... last');

-- A simple product becomes one with sizes: options on its variant first.
select throws_ok(
  $$ select public.create_product_variant(pg_temp.id('argan'), '{"attributes": {"Size": "1 l"}, "selling_price": 900}') $$,
  '22023', 'give each variant its options, e.g. Size: M', 'the only variant needs options before another is added');
select lives_ok(
  $$ select public.update_product_variant(
       (select id from public.product_variants where product_id = pg_temp.id('argan')),
       '{"attributes": {"Size": "250 ml"}}') $$,
  'the variant gets its option');
select lives_ok(
  $$ select public.create_product_variant(pg_temp.id('argan'), '{"attributes": {"Size": "1 l"}, "selling_price": 900}') $$,
  '... then the second size is added');
select throws_ok(
  $$ select public.update_product_variant(pg_temp.id('oil500'), '{"selling_price": null}') $$,
  '22023', 'enter the selling price', 'the selling price can''t be cleared');
select throws_ok(
  $$ select public.update_product(pg_temp.id('oil'), '{"variants": []}') $$,
  '22023', 'unknown field: variants', 'variants change through their own functions');
select lives_ok(
  $$ select public.update_product(pg_temp.id('oil'), jsonb_build_object('category_id', pg_temp.id('oils'), 'brand', 'Kesh')) $$,
  'a product moves to a subcategory');
select lives_ok($$ select public.delete_product_variant(pg_temp.id('oil500')) $$, 'a variant is removed');
select throws_ok(
  $$ select public.delete_product_variant((select id from public.product_variants where product_id = pg_temp.id('argan2'))) $$,
  '22023', 'a product needs at least one variant; remove the product instead', 'the last variant stays');
select throws_ok(
  $$ insert into public.products (tenant_id, name) values (pg_temp.id('t1'), 'Direct') $$,
  '42501', null, 'products are not inserted directly');

-- Tax rates used by products stay active.
select throws_ok(
  $$ select public.update_tax_rate(pg_temp.id('r18'), '{"is_active": false}') $$,
  'MZ018', '0 services and 1 products use this tax rate', 'a tax rate used by a product stays active');
reset role;

-- ── Other people ───────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010204'); end $$;
select ok(
  (select count(*) from public.products) = 4 and (select count(*) from public.product_variants) = 6
  and (select count(*) from public.product_categories) = 4,
  'staff see the live catalogue of their business (no removed variants)');
select throws_ok($$ select pg_temp.simple('Staff pick') $$, '42501', null, 'staff can''t add products');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010203'); end $$;
select throws_ok($$ select public.update_product(pg_temp.id('oil'), '{"name": "Mine"}') $$,
  '42501', 'this needs access to all branches', 'changing the catalogue needs all branches');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010202'); end $$;
select ok(
  (select count(*) from public.products where tenant_id = pg_temp.id('t1')) = 0
  and (select count(*) from public.product_variants where tenant_id = pg_temp.id('t1')) = 0
  and (select count(*) from public.product_categories where tenant_id = pg_temp.id('t1')) = 0,
  'another business sees none of it');
select throws_ok($$ select public.delete_product(pg_temp.id('oil')) $$, '42501', null, '... and can''t remove it');
reset role;

-- ── Removing ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010201'); end $$;
select lives_ok($$ select public.delete_product_category(pg_temp.id('hair')) $$, 'a category is removed');
reset role;
select ok(
  (select count(*) from public.product_categories where tenant_id = pg_temp.id('t1') and deleted_at is null) = 0
  and (select count(*) from public.products where tenant_id = pg_temp.id('t1') and category_id is not null) = 0,
  'with its subcategories; their products are uncategorised');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010201'); end $$;
select lives_ok($$ select public.delete_product(pg_temp.id('oil')) $$, 'a product is removed');
reset role;
select ok(
  (select count(*) from public.product_variants where product_id = pg_temp.id('oil') and deleted_at is null) = 0
  and (app_private.current_usage(pg_temp.id('t1')) ->> 'products')::int = 3,
  'with its variants, and no longer counts');

-- ── Plan limit and images ──────────────────────────────────────────────────
insert into public.tenant_limit_overrides (tenant_id, metric_key, hard_limit, reason)
values (pg_temp.id('t1'), 'products', 3, 'test');
do $$ begin perform app_private.recompute_entitlements(pg_temp.id('t1')); end $$;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010201'); end $$;
select throws_ok($$ select pg_temp.simple('One too many') $$, 'MZ016', null, 'the plan''s products limit is enforced');
select ok(
  (public.prepare_file_upload(pg_temp.id('t1'), jsonb_build_object(
     'purpose', 'product_image', 'entity_id', pg_temp.id('argan'), 'mime', 'image/webp', 'size', 2048)) ->> 'path')
    like pg_temp.id('t1')::text || '/core/products/' || pg_temp.id('argan')::text || '/%.webp',
  'product images go under the product''s folder');
reset role;

select * from finish();
rollback;
