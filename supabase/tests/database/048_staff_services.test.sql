-- Task 7.1: staff ↔ services (migration 20261205090000_staff_services).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(30);

-- A owns T1 (Main, North) · M manages Main only · S is staff · B owns T2.
-- Staff profiles: Meera (Main), Nikhil (North), Gita (former, Main).
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000004801', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000004802', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000004803', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000004804', 's@example.com', now());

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

-- { service_id } / { staff_id } items by name, with optional overrides.
create function pg_temp.svc(p_name text, p_duration jsonb default null, p_price jsonb default null)
returns jsonb language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object('service_id', pg_temp.id(p_name),
    'duration_override', p_duration, 'price_override', p_price))
$$;
grant execute on function pg_temp.svc(text, jsonb, jsonb) to authenticated;
create function pg_temp.stf(p_name text, p_duration jsonb default null, p_price jsonb default null)
returns jsonb language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object('staff_id', pg_temp.id(p_name),
    'duration_override', p_duration, 'price_override', p_price))
$$;
grant execute on function pg_temp.stf(text, jsonb, jsonb) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004801'); end $$;
insert into ids values ('t1', public.provision_tenant('ss-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004802'); end $$;
insert into ids values ('t2', public.provision_tenant('ss-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code)
values (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f803', pg_temp.id('t1'), '00000000-0000-0000-0000-000000004803', false, now()),
  ('00000000-0000-0000-0000-00000000f804', pg_temp.id('t1'), '00000000-0000-0000-0000-000000004804', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f803', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f803'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000f804'::uuid, 'staff')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

insert into ids values ('meera', gen_random_uuid()), ('nikhil', gen_random_uuid()), ('gita', gen_random_uuid()),
  ('cut', gen_random_uuid()), ('colour', gen_random_uuid()), ('gone', gen_random_uuid()), ('theirs', gen_random_uuid());
insert into public.staff (id, tenant_id, display_name, is_active) values
  (pg_temp.id('meera'), pg_temp.id('t1'), 'Meera', true),
  (pg_temp.id('nikhil'), pg_temp.id('t1'), 'Nikhil', true),
  (pg_temp.id('gita'), pg_temp.id('t1'), 'Gita', false);
insert into public.staff_branches (tenant_id, staff_id, branch_id) values
  (pg_temp.id('t1'), pg_temp.id('meera'), pg_temp.id('main')),
  (pg_temp.id('t1'), pg_temp.id('nikhil'), pg_temp.id('north')),
  (pg_temp.id('t1'), pg_temp.id('gita'), pg_temp.id('main'));
insert into public.services (id, tenant_id, name, duration_min, price, deleted_at) values
  (pg_temp.id('cut'), pg_temp.id('t1'), 'Haircut', 30, 500, null),
  (pg_temp.id('colour'), pg_temp.id('t1'), 'Colour', 60, 1800, null),
  (pg_temp.id('gone'), pg_temp.id('t1'), 'Old', 30, 100, now()),
  (pg_temp.id('theirs'), pg_temp.id('t2'), 'Theirs', 30, 100, null);

select function_privs_are('public', 'set_staff_services', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot change staff services');
select function_privs_are('public', 'set_service_staff', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot change a service''s staff');

-- ── A staff member's services ──────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004801'); end $$;
select lives_ok(
  $$ select public.set_staff_services(pg_temp.id('meera'),
       jsonb_build_array(pg_temp.svc('cut'), pg_temp.svc('colour', '90', '2500'))) $$,
  'the owner gives Meera haircuts, and colour at her own duration and price');
select results_eq(
  $$ select service_id, duration_override, price_override from public.staff_services
     where staff_id = pg_temp.id('meera') order by duration_override nulls first $$,
  $$ values (pg_temp.id('cut'), null::integer, null::numeric), (pg_temp.id('colour'), 90, 2500.00) $$,
  'the mapping is stored with the overrides');
select lives_ok(
  $$ select public.set_staff_services(pg_temp.id('meera'), jsonb_build_array(pg_temp.svc('cut'))) $$,
  'saving a shorter list');
select is((select count(*)::int from public.staff_services where staff_id = pg_temp.id('meera')), 1,
  'removes the services left out');
select throws_ok(
  $$ select public.set_staff_services(pg_temp.id('meera'), jsonb_build_array(pg_temp.svc('cut'), pg_temp.svc('cut'))) $$,
  '22023', 'list each service once', 'each service once');
select throws_ok(
  $$ select public.set_staff_services(pg_temp.id('meera'), jsonb_build_array(pg_temp.svc('cut'),
       jsonb_build_object('service_id', upper(pg_temp.id('cut')::text)))) $$,
  '22023', 'list each service once', 'each service once, however the id is written');
select throws_ok(
  $$ select public.set_staff_services(pg_temp.id('meera'), jsonb_build_array(pg_temp.svc('theirs'))) $$,
  '22023', null, 'not another business''s service');
select throws_ok(
  $$ select public.set_staff_services(pg_temp.id('meera'), jsonb_build_array(pg_temp.svc('gone'))) $$,
  '22023', null, 'not a removed service');
select throws_ok(
  $$ select public.set_staff_services(pg_temp.id('meera'), jsonb_build_array(pg_temp.svc('cut', '0'))) $$,
  '22023', 'item 1 duration: use whole minutes from 1 to 1440', 'durations are 1–1440 minutes');
select throws_ok(
  $$ select public.set_staff_services(pg_temp.id('meera'), jsonb_build_array(pg_temp.svc('cut', '30.5'))) $$,
  '22023', null, 'whole minutes only');
select throws_ok(
  $$ select public.set_staff_services(pg_temp.id('meera'), jsonb_build_array(pg_temp.svc('cut', null, '-1'))) $$,
  '22023', null, 'no negative prices');
select throws_ok(
  $$ select public.set_staff_services(pg_temp.id('meera'),
       jsonb_build_array(pg_temp.svc('cut') || '{"rank": 1}')) $$,
  '22023', null, 'unknown keys are refused');
select throws_ok(
  $$ select public.set_staff_services(pg_temp.id('gita'), jsonb_build_array(pg_temp.svc('cut'))) $$,
  '22023', 'former staff can''t be given services', 'former staff get no services');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004803'); end $$;
select lives_ok(
  $$ select public.set_staff_services(pg_temp.id('meera'), jsonb_build_array(pg_temp.svc('cut'), pg_temp.svc('colour'))) $$,
  'the Main branch manager changes Main staff');
select throws_ok(
  $$ select public.set_staff_services(pg_temp.id('nikhil'), jsonb_build_array(pg_temp.svc('cut'))) $$,
  '42501', null, 'but not North''s');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004804'); end $$;
select throws_ok(
  $$ select public.set_staff_services(pg_temp.id('meera'), '[]') $$,
  '42501', null, 'staff cannot change the mapping');
select ok((select count(*) from public.staff_services where tenant_id = pg_temp.id('t1')) > 0,
  'but every member can read it (booking needs it)');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004802'); end $$;
select throws_ok(
  $$ select public.set_staff_services(pg_temp.id('meera'), '[]') $$,
  'P0002', null, 'another business cannot (not found)');
select is((select count(*)::int from public.staff_services where tenant_id = pg_temp.id('t1')), 0,
  'nor read T1''s mapping');
reset role;

-- ── A service's staff ──────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004801'); end $$;
select lives_ok(
  $$ select public.set_service_staff(pg_temp.id('colour'),
       jsonb_build_array(pg_temp.stf('meera', '90'), pg_temp.stf('nikhil', null, '2000'))) $$,
  'the owner sets who does colour');
select results_eq(
  $$ select staff_id, duration_override, price_override from public.staff_services
     where service_id = pg_temp.id('colour') order by duration_override nulls last $$,
  $$ values (pg_temp.id('meera'), 90, null::numeric), (pg_temp.id('nikhil'), null::integer, 2000.00) $$,
  'with each one''s overrides');
select throws_ok(
  $$ select public.set_service_staff(pg_temp.id('colour'),
       jsonb_build_array(pg_temp.stf('meera', '90'), pg_temp.stf('nikhil', null, '2000'), pg_temp.stf('gita'))) $$,
  '22023', 'former staff can''t be given services', 'former staff cannot be added');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004803'); end $$;
select lives_ok(
  $$ select public.set_service_staff(pg_temp.id('colour'),
       jsonb_build_array(pg_temp.stf('meera', '75'), pg_temp.stf('nikhil', null, '2000'))) $$,
  'the Main manager changes Meera''s colour (North''s row sent unchanged)');
select throws_ok(
  $$ select public.set_service_staff(pg_temp.id('colour'), jsonb_build_array(pg_temp.stf('meera', '75'))) $$,
  '42501', null, 'but cannot take colour away from North''s Nikhil');
reset role;
select results_eq(
  $$ select staff_id, duration_override from public.staff_services
     where service_id = pg_temp.id('colour') order by 2 nulls last $$,
  $$ values (pg_temp.id('meera'), 75), (pg_temp.id('nikhil'), null::integer) $$,
  'the manager''s change is kept, North''s row untouched');

select is(
  (select count(*)::int from audit.logs
   where tenant_id = pg_temp.id('t1') and action in ('staff.services_changed', 'service.staff_changed')),
  5, 'every change is audited');

-- Removing a service takes it off everyone's list.
update public.services set deleted_at = now() where id = pg_temp.id('colour');
select is((select count(*)::int from public.staff_services where service_id = pg_temp.id('colour')), 0,
  'a removed service is performed by no one');

-- A business that is not active cannot change it.
update public.tenants set status = 'suspended' where id = pg_temp.id('t1');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004801'); end $$;
select throws_ok($$ select public.set_staff_services(pg_temp.id('meera'), '[]') $$, 'MZ005', null,
  'a suspended business cannot change it');
reset role;

select * from finish();
rollback;
