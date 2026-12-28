-- Task 11.1: packages (migration 20270102090000_packages).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(41);

-- A owns T1 (Main, North; Professional plan, so Salon) · M manages Main ·
-- B owns T2 (Starter plan: no Salon).
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000008301', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000008302', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000008303', 'm@example.com', now());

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

-- A package as create_package takes it; p_items: "service" or "service*2".
create function pg_temp.pkg(p_name text, p_price numeric, p_items text[]) returns jsonb language sql stable as $$
  select jsonb_build_object('name', p_name, 'price', p_price, 'items', (
    select jsonb_agg(jsonb_build_object('service_id', pg_temp.id(split_part(i, '*', 1)),
                                        'qty', coalesce(nullif(split_part(i, '*', 2), ''), '1')::integer) order by o)
    from unnest(p_items) with ordinality as t (i, o)))
$$;
grant execute on function pg_temp.pkg(text, numeric, text[]) to authenticated;

-- Bills the lines at a branch; keeps the invoice's id under p_name.
create function pg_temp.bill(p_name text, p_branch text, p_lines jsonb, p_more jsonb default '{}')
returns void language plpgsql as $$
begin
  insert into ids values (p_name, public.create_invoice(pg_temp.id('t1'),
    jsonb_build_object('branch_id', pg_temp.id(p_branch), 'lines', p_lines) || p_more));
end;
$$;
grant execute on function pg_temp.bill(text, text, jsonb, jsonb) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008301'); end $$;
insert into ids values ('t1', public.provision_tenant('pack-one', 'One', 'One', 'salon', p_plan_key => 'professional'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008302'); end $$;
insert into ids values ('t2', public.provision_tenant('pack-two', 'Two', 'Two', 'salon'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code) values
  (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH');
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f833', pg_temp.id('t1'), '00000000-0000-0000-0000-000000008303', false, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f833', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000f833', r.id
from public.roles r where r.tenant_id = pg_temp.id('t1') and r.key = 'branch_manager';

insert into ids values ('facial', gen_random_uuid()), ('cut', gen_random_uuid()), ('nails', gen_random_uuid()),
  ('gift', gen_random_uuid()), ('sample', gen_random_uuid()), ('theirs', gen_random_uuid()), ('asha', gen_random_uuid());
insert into public.services (id, tenant_id, name, duration_min, price, sac_code) values
  (pg_temp.id('facial'), pg_temp.id('t1'), 'Facial', 60, 1200, '999721'),
  (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 500, null),
  (pg_temp.id('nails'), pg_temp.id('t1'), 'Nails', 30, 400, null),
  (pg_temp.id('gift'), pg_temp.id('t1'), 'Gift', 5, 0, null),
  (pg_temp.id('sample'), pg_temp.id('t1'), 'Sample', 5, 0, null),
  (pg_temp.id('theirs'), pg_temp.id('t2'), 'Theirs', 30, 100, null);
insert into public.service_branches (tenant_id, service_id, branch_id, is_offered, price_override) values
  (pg_temp.id('t1'), pg_temp.id('facial'), pg_temp.id('north'), false, null),
  (pg_temp.id('t1'), pg_temp.id('cut'), pg_temp.id('north'), true, 1200);
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha');

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'create_package', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot add packages');
select function_privs_are('public', 'update_package', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot change packages');
select function_privs_are('public', 'delete_package', array['uuid'], 'anon', array[]::text[],
  'anon cannot remove packages');
select table_privs_are('public', 'packages', 'authenticated', array['SELECT'], 'members only read packages');
select table_privs_are('public', 'package_items', 'authenticated', array['SELECT'], 'and what is in them');

-- ── Who, and the module ────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008302'); end $$;
select throws_ok($$ select public.create_package(pg_temp.id('t2'), pg_temp.pkg('Duo', 100, '{theirs*2}')) $$,
  '22023', 'packages need the Salon Management module', 'packages come with the Salon module');
select throws_ok($$ select public.create_package(pg_temp.id('t1'), pg_temp.pkg('Duo', 100, '{cut*2}')) $$,
  '42501', null, 'not in someone else''s business');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008303'); end $$;
select throws_ok($$ select public.create_package(pg_temp.id('t1'), pg_temp.pkg('Duo', 100, '{cut*2}')) $$,
  '42501', null, 'a branch manager can''t add one');
reset role;

-- ── Adding ─────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008301'); end $$;
insert into ids select 'glow', public.create_package(pg_temp.id('t1'),
  pg_temp.pkg(' Bridal glow ', 2000, '{facial,cut,nails*2}'));
select results_eq(
  $$ select p.name, p.price, p.is_active, p.price_includes_tax, s.name, i.qty::int
     from public.packages p
     join public.package_items i on i.package_id = p.id
     join public.services s on s.id = i.service_id
     where p.id = pg_temp.id('glow') order by i.position $$,
  $$ values ('Bridal glow', 2000.00::numeric, true, null::boolean, 'Facial', 1),
            ('Bridal glow', 2000.00::numeric, true, null::boolean, 'Cut', 1),
            ('Bridal glow', 2000.00::numeric, true, null::boolean, 'Nails', 2) $$,
  'the owner adds a package, its services in order');
select throws_ok($$ select public.create_package(pg_temp.id('t1'), pg_temp.pkg('bridal GLOW', 1, '{cut*2}')) $$,
  '23505', null, 'names are unique, in any case');
select throws_ok($$ select public.create_package(pg_temp.id('t1'), pg_temp.pkg('One', 1, '{cut}')) $$,
  '22023', 'items: a package has 2 to 20 services in all', 'one service is not a package');
select throws_ok($$ select public.create_package(pg_temp.id('t1'), pg_temp.pkg('Many', 1, '{cut*11,nails*10}')) $$,
  '22023', 'items: a package has 2 to 20 services in all', 'nor are 21');
select throws_ok($$ select public.create_package(pg_temp.id('t1'), pg_temp.pkg('Twice', 1, '{cut,cut}')) $$,
  '22023', 'items: list each service once, with how many times', 'each service is listed once');
select throws_ok($$ select public.create_package(pg_temp.id('t1'), pg_temp.pkg('Theirs', 1, '{cut,theirs}')) $$,
  '22023', 'items: choose a service of this business (service 2)', 'only the business''s services');
select throws_ok($$ select public.create_package(pg_temp.id('t1'), pg_temp.pkg('', 1, '{cut*2}')) $$,
  '22023', 'name: give the package a name of up to 60 characters', 'it needs a name');
select throws_ok($$ select public.create_package(pg_temp.id('t1'), pg_temp.pkg('Low', -1, '{cut*2}')) $$,
  '22023', 'price: enter a price from 0 to 1,00,00,000', 'and a price');

-- ── Billing ────────────────────────────────────────────────────────────────
select lives_ok($$ select pg_temp.bill('inv1', 'main', jsonb_build_array(
    jsonb_build_object('service_id', pg_temp.id('cut')),
    jsonb_build_object('package_id', pg_temp.id('glow'),
      'staff_ids', jsonb_build_array(pg_temp.id('asha'), null, null, pg_temp.id('asha'))))) $$,
  'a bill with a service and a package');
select results_eq(
  $$ select description, item_type, item_id, package_id, unit_price, qty::int, hsn_sac, staff_id
     from public.invoice_items where invoice_id = pg_temp.id('inv1') order by position $$,
  $$ values
     ('Cut', 'service', pg_temp.id('cut'), null::uuid, 500.00::numeric, 1, null::text, null::uuid),
     ('Bridal glow: Facial', 'service', pg_temp.id('facial'), pg_temp.id('glow'), 960.00::numeric, 1, '999721',
      pg_temp.id('asha')),
     ('Bridal glow: Cut', 'service', pg_temp.id('cut'), pg_temp.id('glow'), 400.00::numeric, 1, null, null),
     ('Bridal glow: Nails', 'service', pg_temp.id('nails'), pg_temp.id('glow'), 320.00::numeric, 1, null, null),
     ('Bridal glow: Nails', 'service', pg_temp.id('nails'), pg_temp.id('glow'), 320.00::numeric, 1, null,
      pg_temp.id('asha')) $$,
  'one line per service, sharing the price in proportion, each with its staff');
select results_eq(
  $$ select grand_total, discount_total, discount_percent from public.invoices where id = pg_temp.id('inv1') $$,
  $$ values (2500.00::numeric, 0.00::numeric, 0.00::numeric) $$,
  'the package adds its price; selling it is no discount');

insert into ids select 'thirds', public.create_package(pg_temp.id('t1'), pg_temp.pkg('Thirds', 100, '{nails*3}'));
do $$ begin perform pg_temp.bill('inv2', 'main', jsonb_build_array(
  jsonb_build_object('package_id', pg_temp.id('thirds'), 'qty', 2))); end $$;
select results_eq(
  $$ select unit_price, qty::int, gross from public.invoice_items where invoice_id = pg_temp.id('inv2') order by position $$,
  $$ values (33.34::numeric, 2, 66.68::numeric), (33.33::numeric, 2, 66.66::numeric),
            (33.33::numeric, 2, 66.66::numeric) $$,
  'the odd paisa goes to the first; sold twice');
select is((select grand_total from public.invoices where id = pg_temp.id('inv2')), 200.00, 'two of them are ₹200');

insert into ids select 'free', public.create_package(pg_temp.id('t1'), pg_temp.pkg('Free', 50, '{gift,sample}'));
do $$ begin perform pg_temp.bill('inv3', 'main', jsonb_build_array(
  jsonb_build_object('package_id', pg_temp.id('free')))); end $$;
select results_eq(
  $$ select unit_price from public.invoice_items where invoice_id = pg_temp.id('inv3') order by position $$,
  $$ values (25.00::numeric), (25.00::numeric) $$, 'services without a price share it equally');

insert into ids select 'hands', public.create_package(pg_temp.id('t1'), pg_temp.pkg('Hands', 800, '{cut,nails}'));
do $$ begin perform pg_temp.bill('inv4', 'north', jsonb_build_array(
  jsonb_build_object('package_id', pg_temp.id('hands'))), '{"discount": {"percent": 10}}'); end $$;
select results_eq(
  $$ select unit_price, discount from public.invoice_items where invoice_id = pg_temp.id('inv4') order by position $$,
  $$ values (600.00::numeric, 60.00::numeric), (200.00::numeric, 20.00::numeric) $$,
  'shared by the branch''s prices; a bill discount applies');

select throws_ok($$ select pg_temp.bill('x', 'north', jsonb_build_array(
    jsonb_build_object('package_id', pg_temp.id('glow')))) $$,
  '22023', 'line 1: Bridal glow can''t be sold: Facial is not offered at this branch',
  'not at a branch without one of its services');
select throws_ok($$ select pg_temp.bill('x', 'main', jsonb_build_array(
    jsonb_build_object('package_id', pg_temp.id('glow'), 'discount', 10))) $$,
  '22023', 'line 1: a package has its own price; discount the bill instead', 'no discount on the package itself');
select throws_ok($$ select pg_temp.bill('x', 'main', jsonb_build_array(
    jsonb_build_object('package_id', pg_temp.id('glow'), 'service_id', pg_temp.id('cut')))) $$,
  '22023', 'unknown field: service_id', 'a line is a package or a service');
select throws_ok($$ select pg_temp.bill('x', 'main', jsonb_build_array(
    jsonb_build_object('package_id', pg_temp.id('glow'), 'qty', 1.5))) $$,
  '22023', 'line 1: sell a package 1 to 100 times', 'whole packages only');
select throws_ok($$ select pg_temp.bill('x', 'main', jsonb_build_array(
    jsonb_build_object('package_id', pg_temp.id('glow'), 'staff_ids', jsonb_build_array(null)))) $$,
  '22023', 'line 1: staff_ids: say who did each of the 4 services', 'staff for each service, or none');
select throws_ok($$ select pg_temp.bill('x', 'main', jsonb_build_array(
    jsonb_build_object('package_id', gen_random_uuid()))) $$,
  '22023', 'line 1: choose a package of this business that is on sale', 'only the business''s packages');

-- ── Changing ───────────────────────────────────────────────────────────────
select lives_ok($$ select public.update_package(pg_temp.id('glow'),
    jsonb_build_object('price', 1500, 'price_includes_tax', true,
                       'items', pg_temp.pkg('', 0, '{nails,cut}') -> 'items')) $$, 'the owner changes it');
select results_eq(
  $$ select p.name, p.price, p.price_includes_tax, s.name from public.packages p
     join public.package_items i on i.package_id = p.id join public.services s on s.id = i.service_id
     where p.id = pg_temp.id('glow') order by i.position $$,
  $$ values ('Bridal glow', 1500.00::numeric, true, 'Nails'), ('Bridal glow', 1500.00::numeric, true, 'Cut') $$,
  'what was sent changes; the name stays');
select is((select grand_total from public.invoices where id = pg_temp.id('inv1')), 2500.00, 'bills already made don''t');
do $$ begin perform public.update_package(pg_temp.id('glow'), '{"is_active": false}'); end $$;
select throws_ok($$ select pg_temp.bill('x', 'main', jsonb_build_array(
    jsonb_build_object('package_id', pg_temp.id('glow')))) $$,
  '22023', 'line 1: choose a package of this business that is on sale', 'one taken off sale can''t be billed');
do $$ begin perform public.update_package(pg_temp.id('glow'), '{"is_active": true}'); end $$;
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008303'); end $$;
select throws_ok($$ select public.update_package(pg_temp.id('glow'), '{"price": 1}') $$,
  '42501', 'this needs access to all branches', 'a branch manager can''t change it');
select is((select count(*)::int from public.packages), 4, 'but sees them');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008302'); end $$;
select throws_ok($$ select public.update_package(pg_temp.id('glow'), '{"price": 1}') $$,
  'P0002', 'package not found', 'another business can''t find it');
reset role;

-- ── A removed service, removing a package ──────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008301'); end $$;
do $$ begin perform public.delete_service(pg_temp.id('nails')); end $$;
select throws_ok($$ select pg_temp.bill('x', 'main', jsonb_build_array(
    jsonb_build_object('package_id', pg_temp.id('hands')))) $$,
  '22023', 'line 1: Hands can''t be sold: Nails is no longer in the catalogue',
  'a package with a removed service can''t be sold');
do $$ begin perform public.delete_package(pg_temp.id('glow')); end $$;
select is((select count(*)::int from public.packages where id = pg_temp.id('glow')), 0, 'a removed package is gone');
select is((select count(*)::int from public.invoice_items where package_id = pg_temp.id('glow')), 4,
  'its bills still say what was sold');
select lives_ok($$ select public.create_package(pg_temp.id('t1'), pg_temp.pkg('Bridal glow', 900, '{cut*2}')) $$,
  'and its name is free again');
reset role;
select results_eq(
  $$ select action, count(*)::int from audit.logs
     where tenant_id = pg_temp.id('t1') and entity_id = pg_temp.id('glow')::text group by action order by action $$,
  $$ values ('package.created', 1), ('package.deleted', 1), ('package.updated', 3) $$,
  'every change is in the audit log');

select * from finish();
rollback;
