-- Task 6.2: staff profiles and branches (migration 20261202100000_staff).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(27);

-- A owns T1 (branches Main + North) · M manages North only · S has the Staff role
-- in T1 · B owns T2
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000003801', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000003802', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000003803', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000003804', 's@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003801'); end $$;
insert into ids values ('t1', public.provision_tenant('st-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003802'); end $$;
insert into ids values ('t2', public.provision_tenant('st-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches
  where tenant_id = (select id from ids where name = 't1') and is_default;
insert into ids select 't2main', id from public.tenant_branches
  where tenant_id = (select id from ids where name = 't2') and is_default;
-- Captured here: RLS hides T2's members from T1's owner later on.
insert into ids select 't2member', id from public.tenant_users
  where tenant_id = (select id from ids where name = 't2') limit 1;
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code)
select (select id from ids where name = 'north'), id, 'North', 'NORTH' from ids where name = 't1';

-- M: branch manager of North only. S: staff (all branches).
insert into ids values ('m_member', '00000000-0000-0000-0000-00000000a803'), ('s_member', '00000000-0000-0000-0000-00000000a804');
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at)
select '00000000-0000-0000-0000-00000000a803'::uuid, id, '00000000-0000-0000-0000-000000003803'::uuid, false, now()
from ids where name = 't1';
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
select (select id from ids where name = 't1'), '00000000-0000-0000-0000-00000000a803'::uuid, id
from ids where name = 'north';
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at)
select '00000000-0000-0000-0000-00000000a804'::uuid, id, '00000000-0000-0000-0000-000000003804'::uuid, true, now()
from ids where name = 't1';
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000a803'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000a804'::uuid, 'staff')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = (select id from ids where name = 't1');

select function_privs_are('public', 'create_staff', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot create staff');

-- ── The owner ──────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003801'); end $$;
select lives_ok(
  format($$ insert into ids values ('asha', public.create_staff(%L,
       jsonb_build_object('display_name', '  Asha  ', 'colour', '#7C3AED', 'designation', 'Stylist',
                          'branch_ids', jsonb_build_array(%L)))) $$,
    (select id from ids where name = 't1'), (select id from ids where name = 'main')),
  'the owner adds a staff member at Main');
select ok(
  (select display_name = 'Asha' and colour = '#7c3aed' and is_bookable and is_active
   from public.staff where id = (select id from ids where name = 'asha')),
  'name trimmed, colour lower-cased, bookable and active by default');
select results_eq(
  $$ select branch_id from public.staff_branches where staff_id = (select id from ids where name = 'asha') $$,
  $$ select id from ids where name = 'main' $$,
  'works at Main');
select throws_ok(
  format($$ select public.create_staff(%L, '{"display_name": "Nobody", "branch_ids": []}') $$,
    (select id from ids where name = 't1')),
  '22023', null, 'at least one branch');
select throws_ok(
  format($$ select public.create_staff(%L, jsonb_build_object('display_name', 'X', 'branch_ids', jsonb_build_array(%L))) $$,
    (select id from ids where name = 't1'), (select id from ids where name = 't2main')),
  '22023', null, 'only branches of this business');
select throws_ok(
  format($$ select public.create_staff(%L, jsonb_build_object('display_name', 'X', 'colour', 'purple', 'branch_ids', jsonb_build_array(%L))) $$,
    (select id from ids where name = 't1'), (select id from ids where name = 'main')),
  '23514', null, 'colours are #rrggbb');
select throws_ok(
  format($$ insert into public.staff (tenant_id, display_name) values (%L, 'Direct') $$, (select id from ids where name = 't1')),
  '42501', null, 'staff are not inserted directly');

-- Linking a login.
select lives_ok(
  format($$ select public.update_staff(%L, jsonb_build_object('tenant_user_id', %L)) $$,
    (select id from ids where name = 'asha'), (select id from ids where name = 's_member')),
  'the owner links S''s login to Asha''s profile');
select throws_ok(
  format($$ select public.create_staff(%L, jsonb_build_object('display_name', 'Asha 2', 'tenant_user_id', %L, 'branch_ids', jsonb_build_array(%L))) $$,
    (select id from ids where name = 't1'), (select id from ids where name = 's_member'), (select id from ids where name = 'main')),
  '23505', null, 'one profile per login');
select throws_ok(
  format($$ select public.update_staff(%L, jsonb_build_object('tenant_user_id', %L)) $$,
    (select id from ids where name = 'asha'), (select id from ids where name = 't2member')),
  '22023', null, 'only a member of this business can be linked');
reset role;

-- ── The North branch manager ───────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003803'); end $$;
select lives_ok(
  format($$ insert into ids values ('ravi', public.create_staff(%L, jsonb_build_object('display_name', 'Ravi', 'branch_ids', jsonb_build_array(%L)))) $$,
    (select id from ids where name = 't1'), (select id from ids where name = 'north')),
  'the North manager adds staff at North');
select throws_ok(
  format($$ select public.create_staff(%L, jsonb_build_object('display_name', 'Kiran', 'branch_ids', jsonb_build_array(%L))) $$,
    (select id from ids where name = 't1'), (select id from ids where name = 'main')),
  '42501', null, '... but not at Main');
select throws_ok(
  format($$ select public.update_staff(%L, '{"designation": "Senior"}') $$, (select id from ids where name = 'asha')),
  '42501', null, '... nor edit Main''s staff');
select throws_ok(
  format($$ select public.update_staff(%L, jsonb_build_object('branch_ids', jsonb_build_array(%L, %L))) $$,
    (select id from ids where name = 'ravi'), (select id from ids where name = 'north'), (select id from ids where name = 'main')),
  '42501', null, '... nor move their staff into Main');
select lives_ok(
  format($$ select public.update_staff(%L, '{"designation": "Junior stylist", "is_bookable": false}') $$,
    (select id from ids where name = 'ravi')),
  '... and edits North''s staff');
select throws_ok(
  format($$ select public.update_staff(%L, '{"is_active": false}') $$, (select id from ids where name = 'ravi')),
  '42501', null, 'deactivating needs core.staff.delete');
select is((select count(*)::int from public.staff where tenant_id = (select id from ids where name = 't1')),
  2, 'the manager sees all staff (view scope all)');
reset role;

-- ── S: the Staff role (view scope own) ─────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003804'); end $$;
select results_eq(
  $$ select display_name from public.staff $$,
  array['Asha'],
  'Staff see only their own profile');
select is((select count(*)::int from public.staff_branches), 1, '... and only its branches');
select throws_ok(
  format($$ select public.create_staff(%L, jsonb_build_object('display_name', 'Me too', 'branch_ids', jsonb_build_array(%L))) $$,
    (select id from ids where name = 't1'), (select id from ids where name = 'main')),
  '42501', null, 'Staff cannot add staff');
reset role;

-- ── Another business ───────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003802'); end $$;
select is((select count(*)::int from public.staff where tenant_id = (select id from ids where name = 't1')),
  0, 'another business sees none of the staff');
select throws_ok(
  format($$ select public.update_staff(%L, '{"display_name": "Spy"}') $$, (select id from ids where name = 'asha')),
  '42501', null, 'another business cannot edit them');
reset role;

-- ── Deactivating and branches ──────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003801'); end $$;
select lives_ok(
  format($$ select public.update_staff(%L, '{"is_active": false}') $$, (select id from ids where name = 'ravi')),
  'the owner deactivates Ravi');
select lives_ok(
  format($$ select public.update_staff(%L, jsonb_build_object('branch_ids', jsonb_build_array(%L, %L))) $$,
    (select id from ids where name = 'asha'), (select id from ids where name = 'main'), (select id from ids where name = 'north')),
  'the owner moves Asha to both branches');
select is(
  (select count(*)::int from public.staff_branches where staff_id = (select id from ids where name = 'asha')),
  2, 'the branch set is replaced');
reset role;

select results_eq(
  $$ select action from audit.logs where entity_type = 'staff' and entity_id = (select id::text from ids where name = 'ravi')
     order by action $$,
  array['staff.created', 'staff.deactivated', 'staff.updated'],
  'creating, editing and deactivating are audited');

select * from finish();
rollback;
