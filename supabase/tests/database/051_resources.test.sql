-- Task 7.3: rooms, chairs and machines (migration 20261207090000_resources).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(36);

-- A owns T1 (Main, North, closed Old) · D is a Business Admin for Main only ·
-- M manages Main (booking settings: view only) · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000005101', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000005102', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000005103', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000005104', 'd@example.com', now());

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

-- A resource as create_resource takes it.
create function pg_temp.res(p_branch text, p_name text, p_type text, p_services text[] default '{}')
returns jsonb language sql stable as $$
  select jsonb_build_object('branch_id', pg_temp.id(p_branch), 'name', p_name, 'resource_type', p_type,
    'service_ids', (select coalesce(jsonb_agg(pg_temp.id(s)), '[]') from unnest(p_services) s))
$$;
grant execute on function pg_temp.res(text, text, text, text[]) to authenticated;

-- The services linked to a resource, sorted.
create function pg_temp.links(p_resource text) returns uuid[] language sql stable as $$
  select coalesce(array_agg(service_id order by service_id), '{}') from public.service_resources
  where resource_id = pg_temp.id(p_resource)
$$;
grant execute on function pg_temp.links(text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005101'); end $$;
insert into ids values ('t1', public.provision_tenant('res-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005102'); end $$;
insert into ids values ('t2', public.provision_tenant('res-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('north', gen_random_uuid()), ('old', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code, is_active) values
  (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH', true),
  (pg_temp.id('old'), pg_temp.id('t1'), 'Old', 'OLD', false);

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f513', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005103', false, now()),
  ('00000000-0000-0000-0000-00000000f514', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005104', false, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f513', pg_temp.id('main')),
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f514', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f513'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000f514'::uuid, 'business_admin')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

insert into ids values ('massage', gen_random_uuid()), ('facial', gen_random_uuid()), ('cut', gen_random_uuid()),
  ('theirs', gen_random_uuid());
insert into public.services (id, tenant_id, name, duration_min, price) values
  (pg_temp.id('massage'), pg_temp.id('t1'), 'Massage', 60, 1500),
  (pg_temp.id('facial'), pg_temp.id('t1'), 'Facial', 45, 900),
  (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 400),
  (pg_temp.id('theirs'), pg_temp.id('t2'), 'Theirs', 30, 100);

select function_privs_are('public', 'create_resource', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot add resources');
select function_privs_are('public', 'update_resource', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot change resources');
select function_privs_are('public', 'delete_resource', array['uuid'], 'anon', array[]::text[],
  'anon cannot remove resources');

-- ── The owner ──────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005101'); end $$;
insert into ids select 'room1', public.create_resource(pg_temp.id('t1'),
  pg_temp.res('main', ' Room 1 ', 'room', array['massage', 'facial']));
select results_eq(
  $$ select branch_id, name, resource_type, is_active from public.resources where id = pg_temp.id('room1') $$,
  $$ values (pg_temp.id('main'), 'Room 1', 'room', true) $$,
  'the owner adds a room at Main');
select is(pg_temp.links('room1'),
  (select array_agg(x order by x) from unnest(array[pg_temp.id('massage'), pg_temp.id('facial')]) x),
  'for massages and facials');
select throws_ok(
  $$ select public.create_resource(pg_temp.id('t1'), pg_temp.res('main', 'ROOM 1', 'room')) $$,
  '23505', null, 'one name per branch, whatever the case');
insert into ids select 'north1', public.create_resource(pg_temp.id('t1'),
  pg_temp.res('north', 'Room 1', 'room', array['facial']));
select isnt(pg_temp.id('north1'), null, 'but another branch may use the same name');
select throws_ok(
  $$ select public.create_resource(pg_temp.id('t1'), pg_temp.res('main', 'Bed 1', 'bed')) $$,
  '22023', 'choose room, chair, machine or other', 'known types only');
select throws_ok(
  $$ select public.create_resource(pg_temp.id('t1'), pg_temp.res('main', '  ', 'room')) $$,
  '22023', 'give it a name', 'a name is needed');
select throws_ok(
  $$ select public.create_resource(pg_temp.id('t1'), pg_temp.res('main', 'Room 2', 'room', array['theirs'])) $$,
  '22023', 'service 1: choose a service of this business', 'only this business''s services');
select throws_ok(
  $$ select public.create_resource(pg_temp.id('t1'), pg_temp.res('main', 'Room 2', 'room', array['massage', 'massage'])) $$,
  '22023', 'list each service once', 'each service once');
select throws_ok(
  $$ select public.create_resource(pg_temp.id('t1'), pg_temp.res('old', 'Room 2', 'room')) $$,
  '22023', 'choose an active branch of this business', 'only at an open branch');
select throws_ok(
  $$ select public.create_resource(pg_temp.id('t1'), pg_temp.res('main', 'Room 2', 'room') || '{"capacity": 2}') $$,
  '22023', 'unknown field: capacity', 'unknown fields are refused');

select lives_ok(
  $$ select public.update_resource(pg_temp.id('room1'),
       jsonb_build_object('name', 'Room A', 'is_active', false, 'service_ids', jsonb_build_array(pg_temp.id('massage')))) $$,
  'the owner renames it, takes it out of use and keeps it for massages only');
select results_eq(
  $$ select name, is_active, pg_temp.links('room1') from public.resources where id = pg_temp.id('room1') $$,
  $$ values ('Room A', false, array[pg_temp.id('massage')]) $$,
  'all three changed');
select lives_ok(
  $$ select public.update_resource(pg_temp.id('room1'), '{"name": "Room 1", "is_active": true}') $$,
  'changing other fields');
select is(pg_temp.links('room1'), array[pg_temp.id('massage')], 'keeps the services');
select lives_ok($$ select public.update_resource(pg_temp.id('room1'), '{"name": "Room 1"}') $$,
  'saving without a change is fine');
select throws_ok(
  $$ select public.update_resource(pg_temp.id('room1'), jsonb_build_object('branch_id', pg_temp.id('north'))) $$,
  '22023', 'unknown field: branch_id', 'a resource stays at its branch');
reset role;

-- ── A Business Admin for Main only ─────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005104'); end $$;
insert into ids select 'chair1', public.create_resource(pg_temp.id('t1'),
  pg_temp.res('main', 'Chair 1', 'chair', array['cut']));
select isnt(pg_temp.id('chair1'), null, 'adds a chair at Main');
select throws_ok(
  $$ select public.create_resource(pg_temp.id('t1'), pg_temp.res('north', 'Chair 2', 'chair')) $$,
  '42501', null, 'but nothing at North');
select throws_ok(
  $$ select public.update_resource(pg_temp.id('north1'), '{"is_active": false}') $$,
  '42501', null, 'nor changes North''s rooms');
reset role;

-- ── The branch manager ─────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005103'); end $$;
select throws_ok(
  $$ select public.create_resource(pg_temp.id('t1'), pg_temp.res('main', 'Chair 2', 'chair')) $$,
  '42501', null, 'branch managers only view booking settings');
select is((select count(*)::int from public.resources where tenant_id = pg_temp.id('t1')), 3,
  'every member reads the resources');
select is((select count(*)::int from public.service_resources where tenant_id = pg_temp.id('t1')), 3,
  'and which services use them');
reset role;

-- ── Another business ───────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005102'); end $$;
select throws_ok(
  $$ select public.create_resource(pg_temp.id('t1'), pg_temp.res('main', 'Mine', 'room')) $$,
  '42501', null, 'another business cannot add T1 resources');
select throws_ok(
  $$ select public.update_resource(pg_temp.id('room1'), '{"name": "Mine"}') $$,
  'P0002', null, 'nor change them (not found)');
select is((select count(*)::int from public.resources where tenant_id = pg_temp.id('t1')), 0, 'nor read them');
reset role;

-- ── Removing ───────────────────────────────────────────────────────────────
-- A removed service needs no chair any more.
update public.services set deleted_at = now() where id = pg_temp.id('cut');
select is(pg_temp.links('chair1'), '{}'::uuid[], 'removing a service unlinks it');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005101'); end $$;
select throws_ok(
  $$ select public.update_resource(pg_temp.id('chair1'), jsonb_build_object('service_ids', jsonb_build_array(pg_temp.id('cut')))) $$,
  '22023', 'service 1: choose a service of this business', 'and it can''t be linked again');
select lives_ok($$ select public.delete_resource(pg_temp.id('north1')) $$, 'the owner removes North''s room');
select results_eq(
  $$ select deleted_at is not null, pg_temp.links('north1') from public.resources where id = pg_temp.id('north1') $$,
  $$ values (true, '{}'::uuid[]) $$,
  'it stays, removed, and no service uses it');
select throws_ok($$ select public.delete_resource(pg_temp.id('north1')) $$, 'P0002', null, 'once');
select lives_ok(
  $$ select public.create_resource(pg_temp.id('t1'), pg_temp.res('north', 'Room 1', 'room')) $$,
  'its name is free again');
reset role;

select is(
  (select count(*)::int from audit.logs where tenant_id = pg_temp.id('t1') and action like 'resource.%'),
  7, 'every change is audited, saves without a change are not');

-- A business that is not active cannot change resources.
update public.tenants set status = 'suspended' where id = pg_temp.id('t1');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005101'); end $$;
select throws_ok(
  $$ select public.update_resource(pg_temp.id('room1'), '{"name": "Room 9"}') $$,
  'MZ005', null, 'a suspended business cannot change resources');
reset role;

select * from finish();
rollback;
