-- Task 5.6: roles and member access (migration 20261201150000_roles_access).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(26);

-- T1 (Growth, two branches): A owner · D business admin · S staff (Main only)
-- T2: B owner
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000003401', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000003402', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000003403', 'd@example.com', now()),
  ('00000000-0000-0000-0000-000000003404', 's@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003401'); end $$;
insert into ids values ('t1', public.provision_tenant('ra-one', 'One', 'One', 'salon', 'growth'));
insert into ids values ('north', public.create_branch((select id from ids where name = 't1'),
  '{"name": "North", "code": "NORTH"}'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003402'); end $$;
insert into ids values ('t2', public.provision_tenant('ra-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches
  where tenant_id = (select id from ids where name = 't1') and is_default;
insert into ids select 'r_' || key, id from public.roles where tenant_id = (select id from ids where name = 't1');
insert into ids select 't2_staff', id from public.roles
  where tenant_id = (select id from ids where name = 't2') and key = 'staff';
insert into ids select 't2_main', id from public.tenant_branches
  where tenant_id = (select id from ids where name = 't2') and is_default;

-- A custom role with an owner-only permission (Business Admins lack it).
insert into public.roles (id, tenant_id, key, name)
select '00000000-0000-0000-0000-00000000f4b1'::uuid, id, 'billing', 'Billing' from ids where name = 't1';
insert into public.role_permissions (tenant_id, role_id, permission_key)
select id, '00000000-0000-0000-0000-00000000f4b1'::uuid, 'business_admin.subscription.update' from ids where name = 't1';

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at)
select m.id, (select id from ids where name = 't1'), m.user_id, m.all_branches, now()
from (values
  ('00000000-0000-0000-0000-00000000f403'::uuid, '00000000-0000-0000-0000-000000003403'::uuid, true),
  ('00000000-0000-0000-0000-00000000f404'::uuid, '00000000-0000-0000-0000-000000003404'::uuid, false)) m (id, user_id, all_branches);
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
select (select id from ids where name = 't1'), '00000000-0000-0000-0000-00000000f404'::uuid, id
from ids where name = 'main';
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select (select id from ids where name = 't1'), m.member, (select id from ids where name = m.role_name)
from (values ('00000000-0000-0000-0000-00000000f403'::uuid, 'r_business_admin'),
             ('00000000-0000-0000-0000-00000000f404'::uuid, 'r_staff')) m (member, role_name);

select function_privs_are('public', 'list_roles', array['uuid'], 'anon', array[]::text[],
  'anon cannot list roles');
select function_privs_are('public', 'update_member_access', array['uuid', 'uuid[]', 'boolean', 'uuid[]'],
  'anon', array[]::text[], 'anon cannot change access');

-- ── list_roles ─────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003401'); end $$;
select is(
  (select r -> 0 ->> 'key' from (select public.list_roles((select id from ids where name = 't1')) r) x),
  'owner', 'system roles come in template order, Owner first');
select is(
  (select jsonb_array_length(public.list_roles((select id from ids where name = 't1')))),
  (select count(*)::int + 1 from platform.role_templates),
  'every system role and the custom role are listed');
select ok(
  exists (select 1 from jsonb_array_elements(public.list_roles((select id from ids where name = 't1'))) e
          where e ->> 'key' = 'owner' and (e ->> 'is_locked')::boolean and (e ->> 'member_count')::int = 1
            and jsonb_array_length(e -> 'permissions') > 10),
  'roles come with their lock, member count and permissions');
select ok(
  exists (select 1 from jsonb_array_elements(public.list_roles((select id from ids where name = 't1'))) e
          where e ->> 'key' = 'billing' and not (e ->> 'is_system')::boolean
            and e -> 'permissions' = '[{"key": "business_admin.subscription.update", "scope": "all"}]'::jsonb),
  'custom roles are marked as such');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003404'); end $$;
select throws_ok(
  $$ select public.list_roles((select id from ids where name = 't1')) $$,
  '42501', null, 'staff (no role.view) cannot list roles');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003402'); end $$;
select throws_ok(
  $$ select public.list_roles((select id from ids where name = 't1')) $$,
  '42501', null, 'another business cannot list the roles');
reset role;

-- ── update_member_access (as the owner) ────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003401'); end $$;
select lives_ok(
  $$ select public.update_member_access('00000000-0000-0000-0000-00000000f404',
       array[(select id from ids where name = 'r_staff'), (select id from ids where name = 'r_accountant')],
       false, array[(select id from ids where name = 'main'), (select id from ids where name = 'north')]) $$,
  'the owner gives S two roles and two branches');
select results_eq(
  $$ select r.key from public.user_roles ur join public.roles r on r.id = ur.role_id
     where ur.tenant_user_id = '00000000-0000-0000-0000-00000000f404' order by 1 $$,
  $$ values ('accountant'), ('staff') $$,
  'the roles are replaced');
select is(
  (select count(*)::int from public.tenant_user_branches where tenant_user_id = '00000000-0000-0000-0000-00000000f404'),
  2, 'the branches are replaced');
select lives_ok(
  $$ select public.update_member_access('00000000-0000-0000-0000-00000000f404',
       array[(select id from ids where name = 'r_staff')], true) $$,
  'and then all branches with one role');
select ok(
  (select tu.all_branches
          and not exists (select 1 from public.tenant_user_branches where tenant_user_id = tu.id)
          and (select count(*) from public.user_roles where tenant_user_id = tu.id) = 1
   from public.tenant_users tu where tu.id = '00000000-0000-0000-0000-00000000f404'),
  'all branches clears the branch list');
select lives_ok(
  $$ select public.update_member_access('00000000-0000-0000-0000-00000000f404',
       array[(select id from ids where name = 'r_staff')], true) $$,
  'saving the same access again is fine');

select throws_ok(
  $$ select public.update_member_access('00000000-0000-0000-0000-00000000f404', array[]::uuid[], true) $$,
  'MZ011', null, 'at least one role');
select throws_ok(
  $$ select public.update_member_access('00000000-0000-0000-0000-00000000f404',
       array[(select id from ids where name = 'r_staff')], false, array[]::uuid[]) $$,
  'MZ011', null, 'all branches or at least one');
select throws_ok(
  $$ select public.update_member_access('00000000-0000-0000-0000-00000000f404',
       array[(select id from ids where name = 'r_owner')], true) $$,
  'MZ007', null, 'the owner role is never given');
select throws_ok(
  $$ select public.update_member_access('00000000-0000-0000-0000-00000000f404',
       array[(select id from ids where name = 't2_staff')], true) $$,
  '23503', null, 'roles of another business are unknown');
select throws_ok(
  $$ select public.update_member_access('00000000-0000-0000-0000-00000000f404',
       array[(select id from ids where name = 'r_staff')], false, array[(select id from ids where name = 't2_main')]) $$,
  '23503', null, 'branches of another business are unknown');
select throws_ok(
  $$ select public.update_member_access((select id from public.tenant_users
       where user_id = '00000000-0000-0000-0000-000000003401' and tenant_id = (select id from ids where name = 't1')),
       array[(select id from ids where name = 'r_staff')], true) $$,
  'MZ015', null, 'the owner''s access is fixed');
reset role;

select is(
  (select count(*)::int from audit.logs
   where tenant_id = (select id from ids where name = 't1') and action = 'member.access_changed'),
  2, 'access changes are audited (the unchanged save is not)');

-- ── As a Business Admin ────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003403'); end $$;
select throws_ok(
  $$ select public.update_member_access('00000000-0000-0000-0000-00000000f404',
       array['00000000-0000-0000-0000-00000000f4b1'::uuid], true) $$,
  '42501', null, 'nobody grants permissions they do not hold');
select throws_ok(
  $$ select public.update_member_access('00000000-0000-0000-0000-00000000f403',
       array[(select id from ids where name = 'r_staff')], true) $$,
  'MZ015', null, 'nobody changes their own access');
select lives_ok(
  $$ select public.update_member_access('00000000-0000-0000-0000-00000000f404',
       array[(select id from ids where name = 'r_sales_executive')], true) $$,
  'a Business Admin changes a member''s roles');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003404'); end $$;
select throws_ok(
  $$ select public.update_member_access('00000000-0000-0000-0000-00000000f403',
       array[(select id from ids where name = 'r_staff')], true) $$,
  '42501', null, 'staff (no user.update) cannot change access');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003402'); end $$;
select throws_ok(
  $$ select public.update_member_access('00000000-0000-0000-0000-00000000f404',
       array[(select id from ids where name = 't2_staff')], true) $$,
  'P0002', null, 'members of another business are not found');
reset role;

select * from finish();
rollback;
