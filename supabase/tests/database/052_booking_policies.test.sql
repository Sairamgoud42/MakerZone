-- Task 7.4: booking policies (migration 20261207100000_booking_policies).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(37);

-- A owns T1 (Main, North, closed Old) · D is a Business Admin for Main only ·
-- M manages Main (booking settings: view only) · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000005201', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000005202', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000005203', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000005204', 'd@example.com', now());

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

-- The rules in force at a branch (null: the business's), as a row to compare.
create function pg_temp.rules(p_branch text)
returns table (branch_id uuid, version integer, min_advance_min integer, max_advance_days integer,
               cancel_cutoff_hours integer, reschedule_cutoff_hours integer, max_reschedules integer,
               slot_interval_min integer)
language sql stable as $$
  select p.branch_id, p.version, p.min_advance_min, p.max_advance_days, p.cancel_cutoff_hours,
         p.reschedule_cutoff_hours, p.max_reschedules, p.slot_interval_min
  from app_private.effective_booking_policy(pg_temp.id('t1'), pg_temp.id(p_branch)) p
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005201'); end $$;
insert into ids values ('t1', public.provision_tenant('pol-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005202'); end $$;
insert into ids values ('t2', public.provision_tenant('pol-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('north', gen_random_uuid()), ('old', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code, is_active) values
  (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH', true),
  (pg_temp.id('old'), pg_temp.id('t1'), 'Old', 'OLD', false);

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f523', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005203', false, now()),
  ('00000000-0000-0000-0000-00000000f524', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005204', false, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f523', pg_temp.id('main')),
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f524', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f523'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000f524'::uuid, 'business_admin')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

select function_privs_are('public', 'set_booking_policy', array['uuid', 'jsonb', 'uuid'], 'anon', array[]::text[],
  'anon cannot set booking rules');
select function_privs_are('public', 'clear_booking_policy', array['uuid', 'uuid'], 'anon', array[]::text[],
  'anon cannot clear booking rules');
select results_eq(
  $$ select * from pg_temp.rules('main') $$,
  $$ values (null::uuid, 0, 60, 60, 24, 24, 2, 15) $$,
  'a new business follows the built-in rules (BOOKING_POLICY_DEFAULTS)');

-- ── The owner ──────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005201'); end $$;
insert into ids select 'v1', public.set_booking_policy(pg_temp.id('t1'), '{"max_reschedules": 3}');
select results_eq(
  $$ select branch_id, version, min_advance_min, max_reschedules, superseded_at from public.booking_policies
     where id = pg_temp.id('v1') $$,
  $$ values (null::uuid, 1, 60, 3, null::timestamptz) $$,
  'the owner sets the business''s rules; the rest come from the built-in ones');
insert into ids select 'v2', public.set_booking_policy(pg_temp.id('t1'), '{"cancel_cutoff_hours": 48}');
select results_eq(
  $$ select version, cancel_cutoff_hours, max_reschedules from public.booking_policies where id = pg_temp.id('v2') $$,
  $$ values (2, 48, 3) $$,
  'a change is a new version that keeps the other rules');
select results_eq(
  $$ select superseded_at is not null, superseded_by, cancel_cutoff_hours from public.booking_policies
     where id = pg_temp.id('v1') $$,
  $$ values (true, '00000000-0000-0000-0000-000000005201'::uuid, 24) $$,
  'the old version stays as it was, superseded');
select is(public.set_booking_policy(pg_temp.id('t1'), '{"cancel_cutoff_hours": 48, "max_reschedules": 3}'),
  pg_temp.id('v2'), 'saving the same rules keeps the current version');
select is((select count(*)::int from public.booking_policies where tenant_id = pg_temp.id('t1')), 2,
  'without adding one');

insert into ids select 'main1', public.set_booking_policy(pg_temp.id('t1'), '{"slot_interval_min": 30}',
  pg_temp.id('main'));
select results_eq(
  $$ select branch_id, version, cancel_cutoff_hours, max_reschedules, slot_interval_min from public.booking_policies
     where id = pg_temp.id('main1') $$,
  $$ values (pg_temp.id('main'), 1, 48, 3, 30) $$,
  'Main gets its own rules, starting from the business''s');

select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"slot_interval_min": 25}') $$,
  '22023', 'slot_interval_min: use 5, 10, 15, 20, 30 or 60 minutes', 'start times on a sensible grid');
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"max_advance_days": 0}') $$,
  '22023', 'max_advance_days: use a whole number from 1 to 365', 'at least a day ahead');
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"min_advance_min": "10"}') $$,
  '22023', 'min_advance_min: use a whole number from 0 to 43200', 'numbers, not text');
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"max_reschedules": 2.5}') $$,
  '22023', 'max_reschedules: use a whole number from 0 to 20', 'whole numbers');
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"min_advance_min": 2880, "max_advance_days": 2}') $$,
  '22023', 'the earliest booking must come before the latest', 'the window is not empty');
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"deposit_type": "fixed"}') $$,
  '22023', 'deposit_value: enter an amount from 1 to 10,00,000', 'a fixed deposit needs its amount (FR-APT-16)');
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"max_reschedules": 1}', pg_temp.id('old')) $$,
  '22023', 'choose an active branch of this business', 'only for an open branch');
select throws_ok(
  $$ select public.clear_booking_policy(pg_temp.id('t1'), null) $$,
  '22023', 'the business''s own rules can be changed, not removed', 'the business always has rules');
select lives_ok(
  $$ select public.clear_booking_policy(pg_temp.id('t1'), pg_temp.id('north')) $$,
  'clearing a branch without its own rules changes nothing');
reset role;

select results_eq($$ select version, slot_interval_min from pg_temp.rules('main') $$, $$ values (1, 30) $$,
  'Main''s rules are in force at Main');
select results_eq($$ select branch_id, version, slot_interval_min from pg_temp.rules('north') $$,
  $$ values (null::uuid, 2, 15) $$, 'North follows the business');

-- ── A Business Admin for Main only ─────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005204'); end $$;
select lives_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"max_reschedules": 1}', pg_temp.id('main')) $$,
  'changes Main''s rules');
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"max_reschedules": 1}') $$,
  '42501', 'this needs access to all branches', 'but not the business''s');
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"max_reschedules": 1}', pg_temp.id('north')) $$,
  '42501', null, 'nor North''s');
select lives_ok(
  $$ select public.clear_booking_policy(pg_temp.id('t1'), pg_temp.id('main')) $$,
  'and lets Main follow the business again');
reset role;
select results_eq($$ select branch_id, version from pg_temp.rules('main') $$, $$ values (null::uuid, 2) $$,
  'so the business''s rules are in force at Main');

-- ── The branch manager ─────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005203'); end $$;
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"max_reschedules": 5}', pg_temp.id('main')) $$,
  '42501', null, 'branch managers only view booking settings');
select is((select count(*)::int from public.booking_policies where tenant_id = pg_temp.id('t1')), 4,
  'every member reads the rules, old versions too');
reset role;

-- ── Another business ───────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005202'); end $$;
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"max_reschedules": 5}') $$,
  '42501', null, 'another business cannot set T1''s rules');
select throws_ok(
  $$ select public.clear_booking_policy(pg_temp.id('t1'), pg_temp.id('main')) $$,
  '42501', null, 'nor clear them');
select is((select count(*)::int from public.booking_policies where tenant_id = pg_temp.id('t1')), 0, 'nor read them');
reset role;

-- ── Versions go on ─────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005201'); end $$;
insert into ids select 'main3', public.set_booking_policy(pg_temp.id('t1'), '{"min_advance_min": 0}',
  pg_temp.id('main'));
select results_eq(
  $$ select version, min_advance_min, cancel_cutoff_hours from public.booking_policies where id = pg_temp.id('main3') $$,
  $$ values (3, 0, 48) $$,
  'own rules again later continue the branch''s versions, from the business''s rules');
select is(
  (select count(*)::int from public.booking_policies where tenant_id = pg_temp.id('t1') and superseded_at is null),
  2, 'one current version each for the business and Main');
reset role;

select throws_ok(
  $$ insert into public.booking_policies (tenant_id, branch_id, version, min_advance_min, max_advance_days,
       cancel_cutoff_hours, reschedule_cutoff_hours, max_reschedules, slot_interval_min)
     values (pg_temp.id('t1'), null, 9, 0, 10, 0, 0, 0, 15) $$,
  '23505', null, 'the table allows one current version per scope');
select throws_ok(
  $$ insert into public.booking_policies (tenant_id, branch_id, version, min_advance_min, max_advance_days,
       cancel_cutoff_hours, reschedule_cutoff_hours, max_reschedules, slot_interval_min, superseded_at)
     values (pg_temp.id('t1'), null, 9, 0, 10, 0, 0, 0, 25, now()) $$,
  '23514', null, 'and checks the rules too');

select is(
  (select count(*)::int from audit.logs where tenant_id = pg_temp.id('t1') and action like 'booking_policy.%'),
  6, 'every change is audited; saves and clears that change nothing are not');
select is(
  (select count(*)::int from audit.logs where tenant_id = pg_temp.id('t1') and action = 'booking_policy.cleared'),
  1, 'clearing is audited as such');

-- A business that is not active cannot change its rules.
update public.tenants set status = 'suspended' where id = pg_temp.id('t1');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005201'); end $$;
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"max_reschedules": 4}') $$,
  'MZ005', null, 'a suspended business cannot change its rules');
reset role;

select * from finish();
rollback;
