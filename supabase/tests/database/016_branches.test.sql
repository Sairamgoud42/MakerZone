-- Task 3.6: branch management (migration 20261130123626_branch_management).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(26);

-- A owns T1 · B owns T2 · M is a branch manager in T1 (NORTH only) · S is staff in T1
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000001601', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000001602', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000001603', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000001604', 's@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001601'); end $$;
insert into ids values ('t1', public.provision_tenant('br-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001602'); end $$;
insert into ids values ('t2', public.provision_tenant('br-two', 'Two', 'Two', 'clinic'));
reset role;
insert into ids select 'main', id from public.tenant_branches
  where tenant_id = (select id from ids where name = 't1') and is_default;

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'create_branch', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot create branches');
select function_privs_are('public', 'update_branch', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot change branches');

-- ── Plan limit (Starter: one branch) ───────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001601'); end $$;
select throws_ok(
  $$ select public.create_branch((select id from ids where name = 't1'), '{"name": "North", "code": "NORTH"}') $$,
  'MZ012', null, 'the plan limit stops a second branch on Starter');
reset role;

-- Super Admin override: three branches.
insert into public.tenant_limit_overrides (tenant_id, metric_key, hard_limit, reason)
select id, 'branches', 3, 'test' from ids where name = 't1';
do $$ begin perform app_private.recompute_entitlements((select id from ids where name = 't1')); end $$;

-- ── Create (as the owner) ──────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001601'); end $$;
insert into ids values ('north', public.create_branch((select id from ids where name = 't1'),
  '{"name": " North ", "code": "north", "phone": "", "working_hours": {"mon": [{"open": "09:00", "close": "18:00"}]}}'));
select ok(
  (select name = 'North' and code = 'NORTH' and phone is null and not is_default and is_active
          and working_hours -> 'mon' -> 0 ->> 'open' = '09:00'
   from public.tenant_branches where id = (select id from ids where name = 'north')),
  'the owner creates a branch (trimmed, code upper-cased, empty fields cleared)'
);
select throws_ok(
  $$ select public.create_branch((select id from ids where name = 't1'), '{"name": "Copy", "code": "NORTH"}') $$,
  '23505', null, 'branch codes are unique per business');
select throws_ok(
  $$ select public.create_branch((select id from ids where name = 't1'), '{"name": "X", "code": "X", "is_default": true}') $$,
  '22023', null, 'unknown fields are rejected');
select throws_ok(
  $$ select public.create_branch((select id from ids where name = 't1'), '{"name": "X", "code": "X", "gstin": "nope"}') $$,
  '23514', null, 'invalid values are rejected by the table checks');
select throws_ok(
  $$ select public.create_branch((select id from ids where name = 't2'), '{"name": "X", "code": "X"}') $$,
  '42501', null, 'nobody can add a branch to another business');
select throws_ok(
  $$ update public.tenant_branches set name = 'Direct' where id = (select id from ids where name = 'north') $$,
  '42501', null, 'branches cannot be updated directly');
reset role;

select ok(
  exists (select 1 from audit.logs where action = 'branch.created'
          and entity_id = (select id::text from ids where name = 'north')),
  'creating a branch is audited');

-- M: branch manager scoped to NORTH · S: staff (all branches).
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at)
select '00000000-0000-0000-0000-00000000c603'::uuid, id, '00000000-0000-0000-0000-000000001603'::uuid, false, now()
from ids where name = 't1'
union all
select '00000000-0000-0000-0000-00000000c604'::uuid, id, '00000000-0000-0000-0000-000000001604'::uuid, true, now()
from ids where name = 't1';
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
select (select id from ids where name = 't1'), '00000000-0000-0000-0000-00000000c603'::uuid, id
from ids where name = 'north';
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.member, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000c603'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000c604'::uuid, 'staff')) m (member, role_key)
  on r.key = m.role_key
where r.tenant_id = (select id from ids where name = 't1');

-- ── Branch manager: own branches only, no create / (de)activate ────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001603'); end $$;
select lives_ok(
  $$ select public.update_branch((select id from ids where name = 'north'), '{"name": "North Wing"}') $$,
  'a branch manager edits their own branch');
select throws_ok(
  $$ select public.update_branch((select id from ids where name = 'main'), '{"name": "Mine"}') $$,
  '42501', null, 'a branch manager cannot edit other branches');
select throws_ok(
  $$ select public.update_branch((select id from ids where name = 'north'), '{"is_active": false}') $$,
  '42501', null, 'a branch manager cannot deactivate branches');
select throws_ok(
  $$ select public.create_branch((select id from ids where name = 't1'), '{"name": "X", "code": "X"}') $$,
  '42501', null, 'a branch manager cannot create branches');
reset role;

-- ── Staff: view only · other business: not found ───────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001604'); end $$;
select throws_ok(
  $$ select public.update_branch((select id from ids where name = 'north'), '{"name": "Staff"}') $$,
  '42501', null, 'staff cannot edit branches');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001602'); end $$;
select throws_ok(
  $$ select public.update_branch((select id from ids where name = 'north'), '{"name": "Other"}') $$,
  'P0002', null, 'another business''s branch is not found');
reset role;

-- ── Default branch and activation (as the owner) ───────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001601'); end $$;
select throws_ok(
  $$ select public.update_branch((select id from ids where name = 'main'), '{"is_active": false}') $$,
  'MZ013', null, 'the default branch cannot be deactivated');
select lives_ok(
  $$ select public.update_branch((select id from ids where name = 'north'), '{"is_default": true}') $$,
  'the owner makes another branch the default');
select results_eq(
  $$ select code from public.tenant_branches
     where tenant_id = (select id from ids where name = 't1') and is_default $$,
  $$ values ('NORTH') $$,
  'there is still exactly one default branch');
select throws_ok(
  $$ select public.update_branch((select id from ids where name = 'north'), '{"is_default": false}') $$,
  'MZ011', null, 'the default is changed by choosing another branch, not by unsetting it');
select lives_ok(
  $$ select public.update_branch((select id from ids where name = 'main'), '{"is_active": false}') $$,
  'the old default branch can now be deactivated');
select throws_ok(
  $$ select public.update_branch((select id from ids where name = 'main'), '{"is_default": true}') $$,
  'MZ013', null, 'an inactive branch cannot be the default');

-- Limit 3: NORTH + SOUTH + EAST active, so MAIN cannot come back.
insert into ids values ('south', public.create_branch((select id from ids where name = 't1'), '{"name": "South", "code": "SOUTH"}'));
insert into ids values ('east', public.create_branch((select id from ids where name = 't1'), '{"name": "East", "code": "EAST"}'));
select throws_ok(
  $$ select public.update_branch((select id from ids where name = 'main'), '{"is_active": true}') $$,
  'MZ012', null, 'reactivating a branch counts against the plan limit');
select lives_ok(
  $$ select public.update_branch((select id from ids where name = 'east'), '{"is_active": false}') $$,
  'deactivating frees a place');
select lives_ok(
  $$ select public.update_branch((select id from ids where name = 'main'), '{"is_active": true}') $$,
  'a deactivated branch can be reactivated within the limit');
reset role;

select ok(
  exists (select 1 from audit.logs where action = 'branch.deactivated'
          and entity_id = (select id::text from ids where name = 'main'))
  and exists (select 1 from audit.logs where action = 'branch.made_default'
          and entity_id = (select id::text from ids where name = 'north')),
  'activation and default changes are audited');

select * from finish();
rollback;
