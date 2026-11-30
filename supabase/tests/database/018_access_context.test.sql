-- Task 3.8: access_context() and write_audit_log() (migration 20261130130746_access_context).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(19);

-- A owns T1 · M is staff in T1 scoped to branch NORTH · S is a suspended member · X has no membership
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000001801', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000001802', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000001803', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000001804', 'x@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001801'); end $$;
insert into ids values ('t1', public.provision_tenant('ctx-one', 'One', 'One', 'salon'));
reset role;

-- A second (inactive-free) branch for M, and the memberships (as postgres).
insert into public.tenant_branches (id, tenant_id, name, code)
select '00000000-0000-0000-0000-00000000b801'::uuid, id, 'North', 'NORTH' from ids where name = 't1';
insert into public.tenant_users (id, tenant_id, user_id, all_branches, status, joined_at)
select '00000000-0000-0000-0000-00000000c802'::uuid, id, '00000000-0000-0000-0000-000000001802'::uuid, false, 'active', now()
from ids where name = 't1'
union all
select '00000000-0000-0000-0000-00000000c803'::uuid, id, '00000000-0000-0000-0000-000000001803'::uuid, true, 'suspended', now()
from ids where name = 't1';
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
select id, '00000000-0000-0000-0000-00000000c802'::uuid, '00000000-0000-0000-0000-00000000b801'::uuid
from ids where name = 't1';
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000c802'::uuid, r.id
from public.roles r where r.tenant_id = (select id from ids where name = 't1') and r.key = 'staff';

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'access_context', array['uuid'], 'anon', array[]::text[],
  'anon has no access context');
select function_privs_are('public', 'write_audit_log',
  array['uuid', 'text', 'text', 'text', 'jsonb', 'inet', 'text', 'text'], 'anon', array[]::text[],
  'anon cannot write audit logs');

-- ── Owner ──────────────────────────────────────────────────────────────────
create temp table owner_ctx (c jsonb);
grant select, insert on owner_ctx to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001801'); end $$;
insert into owner_ctx select public.access_context((select id from ids where name = 't1'));
reset role;

select is((select c -> 'tenant' ->> 'slug' from owner_ctx), 'ctx-one', 'the context names the business');
select ok((select (c -> 'membership' ->> 'is_owner')::boolean and (c -> 'membership' ->> 'all_branches')::boolean from owner_ctx),
  'the owner has every branch');
select is((select jsonb_array_length(c -> 'membership' -> 'branch_ids') from owner_ctx), 2,
  'all-branches members get every active branch');
select ok((select c -> 'permissions' ? 'business_admin.branch.create' from owner_ctx),
  'effective permissions are included');
select results_eq(
  $$ select c -> 'subscription' ->> 'status', c -> 'subscription' ->> 'plan_key' from owner_ctx $$,
  $$ values ('trialing', 'starter') $$,
  'the live subscription is included');
select is((select (c -> 'entitlements' -> 'business_admin' -> 'limits' -> 'branches' ->> 'hard')::int from owner_ctx), 1,
  'entitlements carry the plan limits');
select ok((select c -> 'enabled_modules' ? 'business_admin' from owner_ctx), 'enabled modules are included');
select is((select jsonb_typeof(c -> 'flags') from owner_ctx), 'object', 'feature flags are evaluated for the business');
select results_eq(
  $$ select (c -> 'usage' ->> 'users')::int, (c -> 'usage' ->> 'branches')::int from owner_ctx $$,
  $$ values (2, 2) $$,
  'usage counts active members and active branches');

-- ── Branch-scoped member ───────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001802'); end $$;
select is(
  (public.access_context((select id from ids where name = 't1')) -> 'membership' -> 'branch_ids'),
  '["00000000-0000-0000-0000-00000000b801"]'::jsonb,
  'a scoped member gets only their assigned branches');
select ok(
  not (public.access_context((select id from ids where name = 't1')) -> 'permissions' ? 'business_admin.branch.create'),
  'staff do not get admin permissions');
reset role;

-- ── Not members ────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001803'); end $$;
select is(public.access_context((select id from ids where name = 't1')), null, 'a suspended member has no context');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001804'); end $$;
select is(public.access_context((select id from ids where name = 't1')), null, 'a non-member has no context');
select throws_ok(
  $$ select public.write_audit_log((select id from ids where name = 't1'), 'customer.exported', 'customer') $$,
  '42501', null, 'a non-member cannot write audit rows');
reset role;

-- ── Audit writes ───────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001802'); end $$;
select lives_ok(
  $$ select public.write_audit_log((select id from ids where name = 't1'), 'customer.exported', 'customer',
       null, '{"rows": 10, "password": "x"}', '203.0.113.7', 'test-agent', 'req-1') $$,
  'a member writes an audit row for their business');
select throws_ok(
  $$ select public.write_audit_log((select id from ids where name = 't1'), 'Exported!', 'customer') $$,
  '22023', null, 'audit actions must look like entity.verb');
reset role;

select ok(
  (select actor_type = 'user' and actor_id = '00000000-0000-0000-0000-000000001802'
          and changes ->> 'password' is distinct from 'x'
   from audit.logs where action = 'customer.exported'),
  'the actor is the signed-in user and sensitive values are redacted');

select * from finish();
rollback;
