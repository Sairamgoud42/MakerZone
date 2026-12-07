-- Task 7.2: staff leave (migration 20261205100000_staff_availability).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(36);

-- A owns T1 (Main, North) · M manages Main only and is Mohan · S is staff and
-- is Sita · B owns T2. Other profiles: Meera (Main), Nikhil (North), Gita (former).
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000005001', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000005002', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000005003', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000005004', 's@example.com', now());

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

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005001'); end $$;
insert into ids values ('t1', public.provision_tenant('lv-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005002'); end $$;
insert into ids values ('t2', public.provision_tenant('lv-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code)
values (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f503', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005003', false, now()),
  ('00000000-0000-0000-0000-00000000f504', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005004', false, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f503', pg_temp.id('main')),
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f504', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f503'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000f504'::uuid, 'staff')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

insert into ids values ('sita', gen_random_uuid()), ('mohan', gen_random_uuid()), ('meera', gen_random_uuid()),
  ('nikhil', gen_random_uuid()), ('gita', gen_random_uuid());
insert into public.staff (id, tenant_id, display_name, is_active, tenant_user_id) values
  (pg_temp.id('sita'), pg_temp.id('t1'), 'Sita', true, '00000000-0000-0000-0000-00000000f504'),
  (pg_temp.id('mohan'), pg_temp.id('t1'), 'Mohan', true, '00000000-0000-0000-0000-00000000f503'),
  (pg_temp.id('meera'), pg_temp.id('t1'), 'Meera', true, null),
  (pg_temp.id('nikhil'), pg_temp.id('t1'), 'Nikhil', true, null),
  (pg_temp.id('gita'), pg_temp.id('t1'), 'Gita', false, null);
insert into public.staff_branches (tenant_id, staff_id, branch_id)
select pg_temp.id('t1'), pg_temp.id(s), pg_temp.id(b)
from (values ('sita', 'main'), ('mohan', 'main'), ('meera', 'main'), ('nikhil', 'north'), ('gita', 'main')) as x (s, b);

select function_privs_are('public', 'request_staff_leave', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot request leave');
select function_privs_are('public', 'set_staff_leave_status', array['uuid', 'text', 'text'], 'anon', array[]::text[],
  'anon cannot decide leave');

-- ── Staff ask for their own leave ──────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005004'); end $$;
insert into ids select 'sita_dec', public.request_staff_leave(pg_temp.id('sita'),
  '{"start_date": "2026-12-24", "end_date": "2026-12-26", "leave_type": "casual", "note": " Family "}');
select results_eq(
  $$ select status, start_at, end_at, note from public.staff_leaves where id = pg_temp.id('sita_dec') $$,
  $$ values ('requested', '2026-12-24 00:00'::timestamp, '2026-12-27 00:00'::timestamp, 'Family') $$,
  'staff request their own leave: whole days, awaiting approval');
select throws_ok(
  $$ select public.request_staff_leave(pg_temp.id('meera'), '{"start_date": "2027-01-04", "leave_type": "casual"}') $$,
  '42501', null, 'but not someone else''s');
select throws_ok(
  $$ select public.request_staff_leave(pg_temp.id('sita'), '{"start_date": "2026-12-26", "leave_type": "sick"}') $$,
  '23P01', 'this overlaps leave they already have', 'leave does not overlap');
select throws_ok(
  $$ select public.set_staff_leave_status(pg_temp.id('sita_dec'), 'approved') $$,
  '42501', null, 'and they cannot approve it');
reset role;

-- ── The branch manager ─────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005003'); end $$;
select lives_ok(
  $$ select public.set_staff_leave_status(pg_temp.id('sita_dec'), 'approved', ' Enjoy ') $$,
  'the Main manager approves Sita''s request');
select results_eq(
  $$ select status, decision_note, decided_by from public.staff_leaves where id = pg_temp.id('sita_dec') $$,
  $$ values ('approved', 'Enjoy', '00000000-0000-0000-0000-000000005003'::uuid) $$,
  'with the note and who decided');
insert into ids select 'mohan_jan', public.request_staff_leave(pg_temp.id('mohan'),
  '{"start_date": "2027-01-05", "leave_type": "earned"}');
select is((select status from public.staff_leaves where id = pg_temp.id('mohan_jan')), 'requested',
  'the manager''s own leave waits for someone else');
select throws_ok(
  $$ select public.set_staff_leave_status(pg_temp.id('mohan_jan'), 'approved') $$,
  '42501', 'you can''t approve your own leave', 'managers cannot approve their own leave');
insert into ids select 'meera_jan', public.request_staff_leave(pg_temp.id('meera'),
  '{"start_date": "2027-01-10", "start_time": "14:00", "end_time": "18:00", "leave_type": "other"}');
select results_eq(
  $$ select status, start_at, end_at from public.staff_leaves where id = pg_temp.id('meera_jan') $$,
  $$ values ('approved', '2027-01-10 14:00'::timestamp, '2027-01-10 18:00'::timestamp) $$,
  'leave the manager records for their staff is approved at once');
select throws_ok(
  $$ select public.request_staff_leave(pg_temp.id('nikhil'), '{"start_date": "2027-01-10", "leave_type": "casual"}') $$,
  '42501', null, 'but not for North''s staff');
select is((select count(*)::int from public.staff_leaves where tenant_id = pg_temp.id('t1')), 3,
  'managers see everyone''s leave');
reset role;

-- ── The owner ──────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005001'); end $$;
select lives_ok(
  $$ select public.set_staff_leave_status(pg_temp.id('mohan_jan'), 'approved') $$,
  'the owner approves the manager''s leave');
insert into ids select 'nikhil_dec', public.request_staff_leave(pg_temp.id('nikhil'),
  '{"start_date": "2026-12-24", "start_time": "14:00", "leave_type": "sick"}');
select results_eq(
  $$ select status, start_at, end_at from public.staff_leaves where id = pg_temp.id('nikhil_dec') $$,
  $$ values ('approved', '2026-12-24 14:00'::timestamp, '2026-12-25 00:00'::timestamp) $$,
  'from 14:00 to the end of the day');
select throws_ok(
  $$ select public.request_staff_leave(pg_temp.id('meera'),
       '{"start_date": "2027-02-10", "end_date": "2027-02-09", "leave_type": "casual"}') $$,
  '22023', 'the leave must end after it starts', 'leave ends after it starts');
select throws_ok(
  $$ select public.request_staff_leave(pg_temp.id('meera'),
       '{"start_date": "2027-02-10", "start_time": "18:00", "end_time": "10:00", "leave_type": "casual"}') $$,
  '22023', 'the leave must end after it starts', 'also within a day');
select throws_ok(
  $$ select public.request_staff_leave(pg_temp.id('meera'), '{"start_date": "2027-02-10", "leave_type": "holiday"}') $$,
  '22023', 'choose a leave type', 'known leave types only');
select throws_ok(
  $$ select public.request_staff_leave(pg_temp.id('meera'),
       '{"start_date": "2027-02-10", "end_date": "2028-03-01", "leave_type": "unpaid"}') $$,
  '22023', 'record at most a year of leave at a time', 'at most a year at a time');
select throws_ok(
  $$ select public.request_staff_leave(pg_temp.id('gita'), '{"start_date": "2027-02-10", "leave_type": "casual"}') $$,
  '22023', 'former staff can''t take leave', 'former staff take no leave');
select throws_ok(
  $$ select public.request_staff_leave(pg_temp.id('meera'),
       '{"start_date": "2027-02-10", "leave_type": "casual", "status": "approved"}') $$,
  '22023', null, 'unknown keys are refused');
reset role;

-- ── Withdraw, reject, cancel ───────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005004'); end $$;
insert into ids select 'sita_feb', public.request_staff_leave(pg_temp.id('sita'),
  '{"start_date": "2027-02-01", "leave_type": "casual"}');
insert into ids select 'sita_mar', public.request_staff_leave(pg_temp.id('sita'),
  '{"start_date": "2027-03-01", "leave_type": "casual"}');
select lives_ok(
  $$ select public.set_staff_leave_status(pg_temp.id('sita_mar'), 'cancelled') $$,
  'staff withdraw their own request');
select throws_ok(
  $$ select public.set_staff_leave_status(pg_temp.id('sita_dec'), 'cancelled') $$,
  '42501', null, 'but cannot cancel approved leave');
select is((select count(*)::int from public.staff_leaves where staff_id <> pg_temp.id('sita')), 0,
  'staff see only their own leave');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005003'); end $$;
select lives_ok(
  $$ select public.set_staff_leave_status(pg_temp.id('sita_feb'), 'rejected', 'Busy week') $$,
  'the manager rejects a request');
select throws_ok(
  $$ select public.set_staff_leave_status(pg_temp.id('sita_feb'), 'approved') $$,
  '22023', 'this leave is already rejected', 'a decided request stays decided');
select throws_ok(
  $$ select public.set_staff_leave_status(pg_temp.id('sita_feb'), 'requested') $$,
  '22023', 'choose approved, rejected or cancelled', 'only approved, rejected or cancelled');
select lives_ok(
  $$ select public.set_staff_leave_status(pg_temp.id('sita_dec'), 'cancelled') $$,
  'the manager cancels approved leave');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005004'); end $$;
select lives_ok(
  $$ select public.request_staff_leave(pg_temp.id('sita'), '{"start_date": "2026-12-24", "leave_type": "casual"}') $$,
  'cancelled leave frees the dates again');
reset role;

-- ── Another business ───────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005002'); end $$;
select throws_ok(
  $$ select public.request_staff_leave(pg_temp.id('sita'), '{"start_date": "2027-04-01", "leave_type": "casual"}') $$,
  'P0002', null, 'another business cannot record T1 leave');
select throws_ok(
  $$ select public.set_staff_leave_status(pg_temp.id('mohan_jan'), 'cancelled') $$,
  'P0002', null, 'nor change it');
select is((select count(*)::int from public.staff_leaves where tenant_id = pg_temp.id('t1')), 0, 'nor read it');
reset role;

-- The table refuses overlapping open leave too.
select throws_ok(
  $$ insert into public.staff_leaves (tenant_id, staff_id, start_at, end_at, leave_type, status)
     values (pg_temp.id('t1'), pg_temp.id('meera'), '2027-01-10 15:00', '2027-01-10 16:00', 'casual', 'approved') $$,
  '23P01', null, 'the exclusion constraint backs the check up');
select lives_ok(
  $$ insert into public.staff_leaves (tenant_id, staff_id, start_at, end_at, leave_type, status)
     values (pg_temp.id('t1'), pg_temp.id('meera'), '2027-01-10 15:00', '2027-01-10 16:00', 'casual', 'rejected') $$,
  'rejected leave does not count');

select is(
  (select count(*)::int from audit.logs where tenant_id = pg_temp.id('t1') and action like 'staff_leave.%'),
  12, 'every request and decision is audited');

-- A business that is not active cannot change leave.
update public.tenants set status = 'suspended' where id = pg_temp.id('t1');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005001'); end $$;
select throws_ok(
  $$ select public.request_staff_leave(pg_temp.id('meera'), '{"start_date": "2027-05-01", "leave_type": "casual"}') $$,
  'MZ005', null, 'a suspended business cannot record leave');
reset role;

select * from finish();
rollback;
