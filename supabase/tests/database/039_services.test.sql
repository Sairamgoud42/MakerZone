-- Task 6.3: service categories and services (migration 20261202110000_services).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(28);

-- A owns T1 (branches Main + North) · M manages North only · S has the Staff
-- role in T1 · B owns T2
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000003901', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000003902', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000003903', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000003904', 's@example.com', now());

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

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003901'); end $$;
insert into ids values ('t1', public.provision_tenant('sv-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003902'); end $$;
insert into ids values ('t2', public.provision_tenant('sv-two', 'Two', 'Two', 'clinic'));
insert into ids values ('t2cat', public.create_service_category(pg_temp.id('t2'), 'Theirs'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code) values (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000a903', pg_temp.id('t1'), '00000000-0000-0000-0000-000000003903', false, now()),
  ('00000000-0000-0000-0000-00000000a904', pg_temp.id('t1'), '00000000-0000-0000-0000-000000003904', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
values (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000a903', pg_temp.id('north'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000a903'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000a904'::uuid, 'staff')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

select function_privs_are('public', 'create_service', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot create services');

-- ── The owner: categories and services ─────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003901'); end $$;
select lives_ok(
  $$ insert into ids values ('hair', public.create_service_category(pg_temp.id('t1'), '  Hair ')) $$,
  'the owner adds a category');
select lives_ok(
  $$ insert into ids values ('skin', public.create_service_category(pg_temp.id('t1'), 'Skin')) $$,
  '... and another');
select results_eq(
  $$ select name, sort from public.service_categories where tenant_id = pg_temp.id('t1') order by sort $$,
  $$ values ('Hair', 0), ('Skin', 1) $$,
  'trimmed, and each new category goes last');
select throws_ok(
  $$ select public.create_service_category(pg_temp.id('t1'), 'HAIR') $$,
  '23505', null, 'category names are unique, ignoring case');

select lives_ok(
  $$ insert into ids values ('cut', public.create_service(pg_temp.id('t1'),
       jsonb_build_object('name', 'Haircut', 'category_id', pg_temp.id('hair'), 'duration_min', 45,
                          'price', '450', 'sac_code', '999721'))) $$,
  'the owner adds a service');
select ok(
  (select price = 450.00 and buffer_before_min = 0 and buffer_after_min = 0 and is_online_bookable
          and category_id = pg_temp.id('hair')
   from public.services where id = pg_temp.id('cut')),
  'price as numeric, buffers 0 and online booking by default');
select lives_ok(
  $$ insert into ids values ('colour', public.create_service(pg_temp.id('t1'),
       jsonb_build_object('name', 'Colour', 'duration_min', 90, 'price', 2000,
         'branches', jsonb_build_array(
           jsonb_build_object('branch_id', pg_temp.id('main'), 'is_offered', true, 'price', 2200),
           jsonb_build_object('branch_id', pg_temp.id('north'), 'is_offered', false))))) $$,
  'a service with a Main price and not offered at North');
select results_eq(
  $$ select is_offered, price_override from public.service_branches
     where service_id = pg_temp.id('colour') order by is_offered $$,
  $$ values (false, null::numeric), (true, 2200.00) $$,
  'both exceptions are stored');
select lives_ok(
  $$ select public.update_service(pg_temp.id('colour'),
       jsonb_build_object('branches', jsonb_build_array(
         jsonb_build_object('branch_id', pg_temp.id('main'), 'is_offered', true, 'price', null)))) $$,
  'back to the standard price at Main');
select is((select count(*)::int from public.service_branches where service_id = pg_temp.id('colour')),
  1, 'an exception that changes nothing is removed');

select throws_ok(
  $$ select public.create_service(pg_temp.id('t1'),
       jsonb_build_object('name', 'Theirs', 'category_id', pg_temp.id('t2cat'), 'duration_min', 30, 'price', 1)) $$,
  '22023', null, 'only categories of this business');
select throws_ok(
  $$ select public.create_service(pg_temp.id('t1'), '{"name": "Free money", "duration_min": 30, "price": -1}') $$,
  '23514', null, 'prices are not negative');
select throws_ok(
  $$ select public.create_service(pg_temp.id('t1'),
       jsonb_build_object('name', 'haircut', 'category_id', pg_temp.id('hair'), 'duration_min', 30, 'price', 1)) $$,
  '23505', null, 'one name per category');
select lives_ok(
  $$ select public.create_service(pg_temp.id('t1'),
       jsonb_build_object('name', 'Haircut', 'category_id', pg_temp.id('skin'), 'duration_min', 30, 'price', 1)) $$,
  '... but the same name can be used in another category');
select throws_ok(
  $$ insert into public.services (tenant_id, name, duration_min, price) values (pg_temp.id('t1'), 'Direct', 30, 1) $$,
  '42501', null, 'services are not inserted directly');
reset role;

-- ── The North branch manager ───────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003903'); end $$;
select throws_ok(
  $$ select public.update_service(pg_temp.id('cut'), '{"price": 400}') $$,
  '42501', null, 'the catalogue itself needs all branches');
select lives_ok(
  $$ select public.update_service(pg_temp.id('cut'), jsonb_build_object('branches', jsonb_build_array(
       jsonb_build_object('branch_id', pg_temp.id('north'), 'is_offered', true, 'price', 399)))) $$,
  'the North manager sets the price at North');
select throws_ok(
  $$ select public.update_service(pg_temp.id('cut'), jsonb_build_object('branches', jsonb_build_array(
       jsonb_build_object('branch_id', pg_temp.id('main'), 'is_offered', false)))) $$,
  '42501', null, '... but not at Main');
reset role;

-- ── S (view only) and another business ─────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003904'); end $$;
select is((select count(*)::int from public.services where tenant_id = pg_temp.id('t1')),
  3, 'Staff see the catalogue');
select throws_ok(
  $$ select public.update_service(pg_temp.id('cut'), jsonb_build_object('branches', jsonb_build_array(
       jsonb_build_object('branch_id', pg_temp.id('main'), 'is_offered', false)))) $$,
  '42501', null, '... but cannot change it');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003902'); end $$;
select is(
  (select count(*)::int from public.services where tenant_id = pg_temp.id('t1'))
  + (select count(*)::int from public.service_categories where tenant_id = pg_temp.id('t1'))
  + (select count(*)::int from public.service_branches where tenant_id = pg_temp.id('t1')),
  0, 'another business sees nothing of the catalogue');
select throws_ok(
  $$ select public.update_service(pg_temp.id('cut'), '{"name": "Spy"}') $$,
  '42501', null, 'another business cannot change it');
reset role;

-- ── Removing ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003901'); end $$;
select lives_ok($$ select public.delete_service_category(pg_temp.id('hair')) $$, 'the owner deletes Hair');
select ok(
  (select category_id is null from public.services where id = pg_temp.id('cut')),
  'its services become uncategorised');
select lives_ok($$ select public.delete_service(pg_temp.id('colour')) $$, 'the owner removes Colour');
select is((select count(*)::int from public.services where id = pg_temp.id('colour')),
  0, 'a removed service is hidden');
reset role;

select results_eq(
  $$ select action from audit.logs where entity_type = 'service' and entity_id = pg_temp.id('colour')::text
     order by action $$,
  array['service.created', 'service.deleted', 'service.updated'],
  'service changes are audited');

select * from finish();
rollback;
