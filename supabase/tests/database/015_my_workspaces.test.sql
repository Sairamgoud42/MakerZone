-- Task 3.5: my_workspaces() (migration 20261130120821_my_workspaces).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(12);

-- A owns T1 and T3 · B owns T2 · A is staff in T2, scoped to branch NORTH
-- S is a suspended member of T1 · C owns T4, which is closed
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000001501', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000001502', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000001503', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000001504', 'c@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001501'); end $$;
insert into ids values ('t1', public.provision_tenant('ws-one', 'One', 'Alpha One', 'salon'));
insert into ids values ('t3', public.provision_tenant('ws-three', 'Three', 'Gamma Three', 'spa'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001502'); end $$;
insert into ids values ('t2', public.provision_tenant('ws-two', 'Two', 'Beta Two', 'clinic'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001504'); end $$;
insert into ids values ('t4', public.provision_tenant('ws-four', 'Four', 'Delta Four', 'retail'));
reset role;

-- Fixtures (as postgres): two more branches in T2, one of them inactive.
insert into public.tenant_branches (id, tenant_id, name, code)
select '00000000-0000-0000-0000-00000000b501'::uuid, id, 'North', 'NORTH' from ids where name = 't2'
union all
select '00000000-0000-0000-0000-00000000b502'::uuid, id, 'Old', 'OLD' from ids where name = 't2';
update public.tenant_branches set is_active = false where id = '00000000-0000-0000-0000-00000000b502';

-- A: staff in T2, assigned to NORTH and the inactive OLD branch.
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at)
select '00000000-0000-0000-0000-00000000c501'::uuid, id, '00000000-0000-0000-0000-000000001501'::uuid, false, now()
from ids where name = 't2';
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
select id, '00000000-0000-0000-0000-00000000c501'::uuid, b.branch
from ids, (values ('00000000-0000-0000-0000-00000000b501'::uuid), ('00000000-0000-0000-0000-00000000b502'::uuid)) b (branch)
where name = 't2';
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select ids.id, '00000000-0000-0000-0000-00000000c501'::uuid, r.id
from ids join public.roles r on r.tenant_id = ids.id and r.key = 'staff'
where ids.name = 't2';

-- S: suspended member of T1 (all branches).
insert into public.tenant_users (tenant_id, user_id, all_branches, status, joined_at)
select id, '00000000-0000-0000-0000-000000001503'::uuid, true, 'suspended', now() from ids where name = 't1';

-- T3 suspended, T4 closed.
update public.tenants set status = 'suspended' where id = (select id from ids where name = 't3');
update public.tenants set status = 'closed' where id = (select id from ids where name = 't4');

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'my_workspaces', array[]::text[], 'anon', array[]::text[],
  'anon cannot list workspaces');
select function_privs_are('public', 'my_workspaces', array[]::text[], 'authenticated', array['EXECUTE'],
  'signed-in users list their own workspaces');

-- ── A: owner of T1 and T3 (suspended), staff in T2 ─────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001501'); end $$;
create temp table a_ws as
select w.ordinality as pos, w.value as ws
from jsonb_array_elements(public.my_workspaces()) with ordinality w;
reset role;

select results_eq(
  $$ select ws ->> 'display_name' from a_ws order by pos $$,
  $$ values ('Alpha One'), ('Gamma Three'), ('Beta Two') $$,
  'owned businesses come first, then memberships; the closed business is not listed'
);
select results_eq(
  $$ select ws ->> 'tenant_status' from a_ws order by pos $$,
  $$ values ('active'), ('suspended'), ('active') $$,
  'a suspended business is listed with its status'
);
select ok(
  (select (ws ->> 'is_owner')::boolean and (ws ->> 'all_branches')::boolean
          and ws -> 'roles' = '["owner"]'::jsonb
   from a_ws where ws ->> 'slug' = 'ws-one'),
  'the owner has every branch and the owner role'
);
select results_eq(
  $$ select b ->> 'name', (b ->> 'is_default')::boolean
     from a_ws, jsonb_array_elements(ws -> 'branches') b where ws ->> 'slug' = 'ws-one' $$,
  $$ values ('Main', true) $$,
  'the owner sees the default branch'
);
select ok(
  (select not (ws ->> 'is_owner')::boolean and not (ws ->> 'all_branches')::boolean
          and ws -> 'roles' = '["staff"]'::jsonb
          and ws ->> 'membership_id' = '00000000-0000-0000-0000-00000000c501'
   from a_ws where ws ->> 'slug' = 'ws-two'),
  'a branch-scoped member: their roles and membership id'
);
select results_eq(
  $$ select b ->> 'code' from a_ws, jsonb_array_elements(ws -> 'branches') b where ws ->> 'slug' = 'ws-two' $$,
  $$ values ('NORTH') $$,
  'a scoped member sees only assigned, active branches (not MAIN, not the inactive OLD)'
);

-- ── B: owner of T2 sees every active branch, default first ─────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001502'); end $$;
select results_eq(
  $$ select b ->> 'code' from jsonb_array_elements(public.my_workspaces()) w,
       jsonb_array_elements(w -> 'branches') b $$,
  $$ values ('MAIN'), ('NORTH') $$,
  'all-branches members see every active branch, default first'
);
reset role;

-- ── S: suspended membership · C: only a closed business ────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001503'); end $$;
select is(public.my_workspaces(), '[]'::jsonb, 'a suspended membership is not a workspace');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001504'); end $$;
select is(public.my_workspaces(), '[]'::jsonb, 'a closed business is not a workspace');
reset role;

-- ── No session ─────────────────────────────────────────────────────────────
do $$ begin perform set_config('request.jwt.claims', '', true); end $$;
select is(public.my_workspaces(), '[]'::jsonb, 'without a user there are no workspaces');

select * from finish();
rollback;
