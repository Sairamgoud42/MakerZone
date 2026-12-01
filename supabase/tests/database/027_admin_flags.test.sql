-- Task 4.8: feature flag manager (migration 20261201095122_admin_flags).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(21);

-- P Super Admin · S Support Admin · A owns a Starter business
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000002701', 'p@example.com', now()),
  ('00000000-0000-0000-0000-000000002702', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000002703', 'a@example.com', now());
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000002701', 'super_admin'),
  ('00000000-0000-0000-0000-000000002702', 'support_admin');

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
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002703', 'aal1'); end $$;
insert into ids values ('a', public.provision_tenant('flags-one', 'A', 'Flags One', 'salon'));
reset role;

-- ── Flags (Super Admin) ────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002701'); end $$;
select lives_ok($$ select public.admin_save_flag('appointments.waitlist', '{"description": "Waitlist for full slots", "module_key": "appointments"}') $$,
  'a Super Admin creates a release flag');
select lives_ok($$ select public.admin_save_flag('ops.new_payments', '{"description": "New payments path", "type": "kill_switch"}') $$,
  'and a kill switch');
select throws_ok($$ select public.admin_save_flag('Bad', '{"description": "x"}') $$, '23514', null,
  'flag keys look like area.name');
select throws_ok($$ select public.admin_save_flag('ops.x', '{"description": "x", "type": "maybe"}') $$, '23514', null,
  'unknown types are rejected');
select throws_ok($$ select public.admin_save_flag('ops.y', '{"type": "ops"}') $$, '23502', null,
  'a new flag needs a description');
reset role;
select results_eq(
  $$ select key, default_enabled from platform.feature_flags where key in ('appointments.waitlist', 'ops.new_payments') order by key $$,
  $$ values ('appointments.waitlist', false), ('ops.new_payments', true) $$,
  'release flags start off, kill switches start on');

-- ── Support Admin: view only ───────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002702'); end $$;
select ok(exists (select 1 from jsonb_array_elements(public.admin_list_flags()) f where f ->> 'key' = 'appointments.waitlist'),
  'support admins see the flags');
select is(public.admin_explain_flag('appointments.waitlist', 'flags-one') ->> 'decided_by', 'default',
  'with no rules, the default decides');
select throws_ok($$ select public.admin_set_flag_rule('appointments.waitlist', 'global', null, true) $$, '42501', null,
  'support admins cannot change flags');
reset role;

-- ── Rules: global rollout → plan → business ────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002701'); end $$;
select lives_ok($$ select public.admin_set_flag_rule('appointments.waitlist', 'global', null, true, 100::smallint, 'Full launch') $$,
  'a global rule with a 100% rollout');
select results_eq(
  $$ select x ->> 'decided_by', (x ->> 'enabled')::boolean from (select public.admin_explain_flag('appointments.waitlist', 'flags-one') x) e $$,
  $$ values ('rollout', true) $$, 'the business is in the rollout');
select lives_ok($$ select public.admin_set_flag_rule('appointments.waitlist', 'global', null, true, 0::smallint) $$,
  'rolled back to 0%');
select results_eq(
  $$ select x ->> 'decided_by', (x ->> 'enabled')::boolean from (select public.admin_explain_flag('appointments.waitlist', 'flags-one') x) e $$,
  $$ values ('outside_rollout', false) $$, 'outside the rollout the default applies');
select throws_ok($$ select public.admin_set_flag_rule('appointments.waitlist', 'plan', 'starter', true, 50::smallint) $$,
  'MZ011', null, 'percentages are for the global rule only');
select lives_ok($$ select public.admin_set_flag_rule('appointments.waitlist', 'plan', 'starter', true) $$,
  'on for the Starter plan');
select lives_ok($$ select public.admin_set_flag_rule('appointments.waitlist', 'tenant', 'FLAGS-ONE', false, null, 'Asked to opt out') $$,
  'off for one business, found by its address');
select throws_ok($$ select public.admin_set_flag_rule('appointments.waitlist', 'tenant', 'nobody', true) $$,
  'P0002', null, 'unknown businesses are rejected');
select results_eq(
  $$ select x ->> 'decided_by', (x ->> 'enabled')::boolean from (select public.admin_explain_flag('appointments.waitlist', 'flags-one') x) e $$,
  $$ values ('tenant', false) $$, 'the business rule wins over the plan');
select lives_ok($$ select public.admin_set_flag_rule('appointments.waitlist', 'tenant', 'flags-one', null) $$,
  'removing the business rule');
reset role;
select ok(app_private.feature_flag_enabled('appointments.waitlist', (select id from ids where name = 'a')),
  'the plan rule applies again, and the guard sees it');

-- ── Delete ─────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002701'); end $$;
select lives_ok($$ select public.admin_delete_flag('appointments.waitlist', 'Feature shipped to everyone') $$,
  'a Super Admin deletes a flag');
reset role;

select * from finish();
rollback;
