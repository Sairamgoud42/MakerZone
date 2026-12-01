-- Task 5.5: users page (migration 20261201140000_member_management).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(24);

-- T1 (Starter: 3 users): A owner · D business admin · M branch manager · S staff
-- T2: B owner
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000003301', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000003302', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000003303', 'd@example.com', now()),
  ('00000000-0000-0000-0000-000000003304', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000003305', 's@example.com', now());
insert into public.profiles (user_id, full_name) values
  ('00000000-0000-0000-0000-000000003303', 'Deepa Admin')
on conflict (user_id) do update set full_name = excluded.full_name;

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003301'); end $$;
insert into ids values ('t1', public.provision_tenant('mm-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003302'); end $$;
insert into ids values ('t2', public.provision_tenant('mm-two', 'Two', 'Two', 'clinic'));
reset role;

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at)
select m.id, (select id from ids where name = 't1'), m.user_id, true, now()
from (values
  ('00000000-0000-0000-0000-00000000e303'::uuid, '00000000-0000-0000-0000-000000003303'::uuid),
  ('00000000-0000-0000-0000-00000000e304'::uuid, '00000000-0000-0000-0000-000000003304'::uuid)) m (id, user_id);
-- S joins suspended, so T1 has 3 active users (the Starter limit).
insert into public.tenant_users (id, tenant_id, user_id, all_branches, status, joined_at)
select '00000000-0000-0000-0000-00000000e305'::uuid, id, '00000000-0000-0000-0000-000000003305'::uuid,
       true, 'suspended', now()
from ids where name = 't1';
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.member, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000e303'::uuid, 'business_admin'),
             ('00000000-0000-0000-0000-00000000e304'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000e305'::uuid, 'staff')) m (member, role_key)
  on r.key = m.role_key
where r.tenant_id = (select id from ids where name = 't1');

select function_privs_are('public', 'list_members', array['uuid', 'boolean'], 'anon', array[]::text[],
  'anon cannot list members');
select function_privs_are('public', 'set_member_status', array['uuid', 'text'], 'anon', array[]::text[],
  'anon cannot change members');

-- ── list_members ───────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003301'); end $$;
select is(
  jsonb_array_length(public.list_members((select id from ids where name = 't1'))), 4,
  'the owner sees every member, suspended ones included');
select ok(
  (select m -> 0 ->> 'email' = 'a@example.com' and (m -> 0 ->> 'is_owner')::boolean and (m -> 0 ->> 'is_self')::boolean
   from (select public.list_members((select id from ids where name = 't1')) m) x),
  'the owner comes first and is marked as the caller');
select ok(
  exists (select 1 from jsonb_array_elements(public.list_members((select id from ids where name = 't1'))) e
          where e ->> 'full_name' = 'Deepa Admin' and e -> 'roles' -> 0 ->> 'key' = 'business_admin'
            and (e ->> 'all_branches')::boolean),
  'members come with name, roles and branch scope');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003304'); end $$;
select is(
  jsonb_array_length(public.list_members((select id from ids where name = 't1'))), 4,
  'a branch manager (user.view) sees the members too');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003302'); end $$;
select throws_ok(
  $$ select public.list_members((select id from ids where name = 't1')) $$,
  '42501', null, 'another business''s owner cannot list the members');
reset role;

-- ── set_member_status ──────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003301'); end $$;
select throws_ok(
  $$ select public.set_member_status('00000000-0000-0000-0000-00000000e305', 'active') $$,
  'MZ016', null, 'reactivating past the plan''s user limit is refused');
select lives_ok(
  $$ select public.set_member_status('00000000-0000-0000-0000-00000000e304', 'suspended') $$,
  'the owner deactivates the branch manager');
select is(
  (select status from public.tenant_users where id = '00000000-0000-0000-0000-00000000e304'), 'suspended',
  'the member is suspended');
select lives_ok(
  $$ select public.set_member_status('00000000-0000-0000-0000-00000000e305', 'active') $$,
  'with a place free, a member can be reactivated');
select ok(
  (select status = 'active' and status_changed_at is not null
   from public.tenant_users where id = '00000000-0000-0000-0000-00000000e305'),
  'the member is active again');
select lives_ok(
  $$ select public.set_member_status('00000000-0000-0000-0000-00000000e305', 'active') $$,
  'setting the same status again is a no-op');
select throws_ok(
  $$ select public.set_member_status((select id from public.tenant_users
       where user_id = '00000000-0000-0000-0000-000000003301' and tenant_id = (select id from ids where name = 't1')), 'suspended') $$,
  'MZ015', null, 'nobody deactivates themselves (or the owner)');
select throws_ok(
  $$ select public.set_member_status('00000000-0000-0000-0000-00000000e305', 'removed') $$,
  '22023', null, 'only active and suspended are allowed here');
reset role;

select is(
  (select count(*)::int from audit.logs
   where tenant_id = (select id from ids where name = 't1')
     and action in ('member.suspended', 'member.reactivated')),
  2, 'deactivation and reactivation are audited (the no-op is not)');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003303'); end $$;
select throws_ok(
  $$ select public.set_member_status((select id from public.tenant_users
       where user_id = '00000000-0000-0000-0000-000000003301' and tenant_id = (select id from ids where name = 't1')), 'suspended') $$,
  'MZ015', null, 'a business admin cannot deactivate the owner');
select throws_ok(
  $$ select public.set_member_status('00000000-0000-0000-0000-00000000e303', 'suspended') $$,
  'MZ015', null, 'a business admin cannot deactivate themselves');
select lives_ok(
  $$ select public.set_member_status('00000000-0000-0000-0000-00000000e305', 'suspended') $$,
  'a business admin deactivates staff');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003305'); end $$;
select throws_ok(
  $$ select public.list_members((select id from ids where name = 't1')) $$,
  '42501', null, 'a suspended member has no access');
reset role;

-- M is suspended; reactivate M as owner, then test M's rights.
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003301'); end $$;
select lives_ok(
  $$ select public.set_member_status('00000000-0000-0000-0000-00000000e304', 'active') $$,
  'the owner reactivates the branch manager');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003304'); end $$;
select throws_ok(
  $$ select public.set_member_status('00000000-0000-0000-0000-00000000e303', 'suspended') $$,
  '42501', null, 'a branch manager (no user.delete) cannot deactivate members');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003302'); end $$;
select throws_ok(
  $$ select public.set_member_status('00000000-0000-0000-0000-00000000e303', 'suspended') $$,
  'P0002', null, 'members of another business are not found');
reset role;

update public.tenants set status = 'suspended' where id = (select id from ids where name = 't1');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003301'); end $$;
select throws_ok(
  $$ select public.set_member_status('00000000-0000-0000-0000-00000000e304', 'suspended') $$,
  'MZ005', null, 'members of a suspended business cannot be changed');
reset role;

select * from finish();
rollback;
