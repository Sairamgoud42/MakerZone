-- Task 4.7: entitlement & usage viewer, limit overrides (migration 20261201083013_admin_usage).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(16);

-- P Super Admin · S Support Admin · O owns a Starter business (1 branch allowed, 1 used)
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000002601', 'p@example.com', now()),
  ('00000000-0000-0000-0000-000000002602', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000002603', 'o@example.com', now());
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000002601', 'super_admin'),
  ('00000000-0000-0000-0000-000000002602', 'support_admin');

create function pg_temp.login(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002603', 'aal1'); end $$;
insert into ids values ('t', public.provision_tenant('usage-one', 'O', 'Usage One', 'salon'));
reset role;

create temp table snap (n int, j jsonb);
grant select, insert on snap to authenticated;
create function pg_temp.branches(p_n int) returns jsonb language sql as $$
  select l from snap, jsonb_array_elements(j -> 'limits') l where n = p_n and l ->> 'metric' = 'branches'
$$;
grant execute on function pg_temp.branches(int) to authenticated;

-- ── Viewing (Support Admin) ────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002602'); end $$;
insert into snap select 1, public.admin_get_entitlements((select id from ids where name = 't'));
select results_eq(
  $$ select m ->> 'key', m ->> 'source' from snap, jsonb_array_elements(j -> 'modules') m
     where n = 1 and m ->> 'key' in ('appointments', 'business_admin') order by 1 $$,
  $$ values ('appointments', 'plan'), ('business_admin', 'core') $$,
  'modules show why the business has them');
select ok(
  (select (b ->> 'used')::int = 1 and (b -> 'plan' ->> 'hard')::int = 1 and (b -> 'effective' ->> 'hard')::int = 1
          and b -> 'override' = 'null'::jsonb
   from (select pg_temp.branches(1) as b) x),
  'a limit shows usage, the plan value and what is enforced');
select ok(
  exists (select 1 from jsonb_array_elements(public.admin_usage_alerts()) a
          where a ->> 'slug' = 'usage-one' and a ->> 'metric' = 'branches' and a ->> 'level' = 'at_limit'),
  'a business at its branch limit is in the alerts');
select throws_ok(
  $$ select public.admin_set_limit_override((select id from ids where name = 't'), 'branches', 2, 3, 'Pilot') $$,
  '42501', null, 'support admins cannot override limits');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002603'); end $$;
select throws_ok($$ select public.admin_usage_alerts() $$, '42501', null, 'business owners cannot see alerts');
reset role;

-- ── Overrides (Super Admin) ────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002601'); end $$;
select throws_ok(
  $$ select public.admin_set_limit_override((select id from ids where name = 't'), 'branches', 2, 3, '') $$,
  'MZ011', null, 'a reason is required');
select throws_ok(
  $$ select public.admin_set_limit_override((select id from ids where name = 't'), 'branches', 5, 3, 'Pilot') $$,
  '23514', null, 'the warning level cannot be above the hard limit');
select throws_ok(
  $$ select public.admin_set_limit_override((select id from ids where name = 't'), 'branches', 2, 3, 'Pilot', now() - interval '1 day') $$,
  'MZ011', null, 'an override cannot expire in the past');
select throws_ok(
  $$ select public.admin_set_limit_override((select id from ids where name = 't'), 'nope', 2, 3, 'Pilot') $$,
  'P0002', null, 'unknown metrics are rejected');
select lives_ok(
  $$ select public.admin_set_limit_override((select id from ids where name = 't'), 'branches', 2, 3,
       'Second location pilot', now() + interval '30 days') $$,
  'a Super Admin raises the branch limit for 30 days');
insert into snap select 2, public.admin_get_entitlements((select id from ids where name = 't'));
select ok(
  not exists (select 1 from jsonb_array_elements(public.admin_usage_alerts()) a
              where a ->> 'slug' = 'usage-one' and a ->> 'metric' = 'branches'),
  'the business is no longer at its limit');
reset role;

select ok(
  (select (b -> 'effective' ->> 'hard')::int = 3 and (b -> 'override' ->> 'active')::boolean
          and b -> 'override' ->> 'reason' = 'Second location pilot'
          and b -> 'override' ->> 'created_by_email' = 'p@example.com'
   from (select pg_temp.branches(2) as b) x),
  'the override is enforced at once and shown with its reason and admin');
select ok(exists (select 1 from audit.logs where action = 'limit_override.set' and entity_id = 'branches'
                  and changes ->> 'reason' = 'Second location pilot'), 'setting an override is audited');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002601'); end $$;
select lives_ok($$ select public.admin_remove_limit_override((select id from ids where name = 't'), 'branches', 'Pilot over') $$,
  'and removes it');
select throws_ok($$ select public.admin_remove_limit_override((select id from ids where name = 't'), 'branches', 'Again') $$,
  'P0002', null, 'removing a missing override is an error');
insert into snap select 3, public.admin_get_entitlements((select id from ids where name = 't'));
reset role;
select is((select (pg_temp.branches(3) -> 'effective' ->> 'hard')::int), 1, 'the plan limit applies again');

select * from finish();
rollback;
