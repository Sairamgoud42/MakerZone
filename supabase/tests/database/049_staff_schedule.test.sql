-- Task 7.2: working hours, breaks and holidays (migration 20261205100000_staff_availability).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(43);

-- A owns T1 (Main, North) · M manages Main only · S is staff · B owns T2.
-- Staff profiles: Meera (Main), Nikhil (North), Gita (former, Main).
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000004901', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000004902', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000004903', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000004904', 's@example.com', now());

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

-- A shift / a recurring break as the functions take them.
create function pg_temp.shift(p_weekday int, p_branch text, p_start text, p_end text)
returns jsonb language sql stable as $$
  select jsonb_build_object('weekday', p_weekday, 'branch_id', pg_temp.id(p_branch),
    'start_time', p_start, 'end_time', p_end)
$$;
grant execute on function pg_temp.shift(int, text, text, text) to authenticated;
create function pg_temp.brk(p_weekday int, p_start text, p_end text)
returns jsonb language sql stable as $$
  select jsonb_build_object('weekday', p_weekday, 'start_time', p_start, 'end_time', p_end)
$$;
grant execute on function pg_temp.brk(int, text, text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004901'); end $$;
insert into ids values ('t1', public.provision_tenant('sch-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004902'); end $$;
insert into ids values ('t2', public.provision_tenant('sch-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code)
values (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f903', pg_temp.id('t1'), '00000000-0000-0000-0000-000000004903', false, now()),
  ('00000000-0000-0000-0000-00000000f904', pg_temp.id('t1'), '00000000-0000-0000-0000-000000004904', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f903', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f903'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000f904'::uuid, 'staff')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

insert into ids values ('meera', gen_random_uuid()), ('nikhil', gen_random_uuid()), ('gita', gen_random_uuid());
insert into public.staff (id, tenant_id, display_name, is_active) values
  (pg_temp.id('meera'), pg_temp.id('t1'), 'Meera', true),
  (pg_temp.id('nikhil'), pg_temp.id('t1'), 'Nikhil', true),
  (pg_temp.id('gita'), pg_temp.id('t1'), 'Gita', false);
insert into public.staff_branches (tenant_id, staff_id, branch_id) values
  (pg_temp.id('t1'), pg_temp.id('meera'), pg_temp.id('main')),
  (pg_temp.id('t1'), pg_temp.id('nikhil'), pg_temp.id('north')),
  (pg_temp.id('t1'), pg_temp.id('nikhil'), pg_temp.id('main')),
  (pg_temp.id('t1'), pg_temp.id('gita'), pg_temp.id('main'));

select function_privs_are('public', 'set_staff_schedule', array['uuid', 'jsonb', 'jsonb'], 'anon', array[]::text[],
  'anon cannot set working hours');
select function_privs_are('public', 'create_holiday', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot add holidays');

-- ── Working hours ──────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004901'); end $$;
select lives_ok(
  $$ select public.set_staff_schedule(pg_temp.id('meera'),
       jsonb_build_array(pg_temp.shift(1, 'main', '09:00', '13:00'), pg_temp.shift(1, 'main', '14:00', '18:00'),
                         pg_temp.shift(2, 'main', '10:00', '19:00')),
       jsonb_build_array(pg_temp.brk(2, '13:00', '14:00'))) $$,
  'the owner sets Meera''s week: a split Monday, Tuesday with lunch');
select results_eq(
  $$ select weekday::int, start_time, end_time from public.staff_availability
     where staff_id = pg_temp.id('meera') order by weekday, start_time $$,
  $$ values (1, '09:00'::time, '13:00'::time), (1, '14:00'::time, '18:00'::time), (2, '10:00'::time, '19:00'::time) $$,
  'the shifts are stored');
select results_eq(
  $$ select weekday::int, start_time, break_type from public.staff_breaks where staff_id = pg_temp.id('meera') $$,
  $$ values (2, '13:00'::time, 'recurring') $$,
  'and the recurring break');
select throws_ok(
  $$ select public.set_staff_schedule(pg_temp.id('meera'),
       jsonb_build_array(pg_temp.shift(1, 'main', '09:00', '13:00'), pg_temp.shift(1, 'main', '12:00', '18:00')), '[]') $$,
  '22023', 'shift 2: overlaps another shift that day', 'shifts on a day do not overlap');
select throws_ok(
  $$ select public.set_staff_schedule(pg_temp.id('nikhil'),
       jsonb_build_array(pg_temp.shift(3, 'main', '09:00', '13:00'), pg_temp.shift(3, 'north', '12:00', '18:00')), '[]') $$,
  '22023', 'shift 2: overlaps another shift that day', 'not even at two branches');
select throws_ok(
  $$ select public.set_staff_schedule(pg_temp.id('meera'), jsonb_build_array(pg_temp.shift(1, 'north', '09:00', '13:00')), '[]') $$,
  '22023', 'shift 1: choose a branch they work at', 'only at branches they work at');
select throws_ok(
  $$ select public.set_staff_schedule(pg_temp.id('meera'), jsonb_build_array(pg_temp.shift(1, 'main', '9:00', '13:00')), '[]') $$,
  '22023', 'shift 1 start: use 24-hour time, e.g. 09:30', 'times are HH:MM');
select throws_ok(
  $$ select public.set_staff_schedule(pg_temp.id('meera'), jsonb_build_array(pg_temp.shift(1, 'main', '18:00', '09:00')), '[]') $$,
  '22023', 'shift 1: end after it starts', 'a shift ends after it starts');
select throws_ok(
  $$ select public.set_staff_schedule(pg_temp.id('meera'), jsonb_build_array(pg_temp.shift(7, 'main', '09:00', '13:00')), '[]') $$,
  '22023', 'shift 1: choose a weekday', 'weekdays are 0–6');
select throws_ok(
  $$ select public.set_staff_schedule(pg_temp.id('meera'),
       jsonb_build_array(pg_temp.shift(1, 'main', '08:00', '09:00'), pg_temp.shift(1, 'main', '09:00', '10:00'),
                         pg_temp.shift(1, 'main', '10:00', '11:00'), pg_temp.shift(1, 'main', '11:00', '12:00'),
                         pg_temp.shift(1, 'main', '12:00', '13:00')), '[]') $$,
  '22023', 'at most 4 shifts a day', 'at most 4 shifts a day');
select throws_ok(
  $$ select public.set_staff_schedule(pg_temp.id('meera'), '[]',
       jsonb_build_array(pg_temp.brk(2, '13:00', '14:00'), pg_temp.brk(2, '13:30', '14:30'))) $$,
  '22023', 'break 2: overlaps another break that day', 'breaks on a day do not overlap');
select throws_ok(
  $$ select public.set_staff_schedule(pg_temp.id('meera'), jsonb_build_array(pg_temp.shift(1, 'main', '09:00', '13:00') || '{"note": 1}'), '[]') $$,
  '22023', null, 'unknown keys are refused');
select throws_ok(
  $$ select public.set_staff_schedule(pg_temp.id('gita'), jsonb_build_array(pg_temp.shift(1, 'main', '09:00', '13:00')), '[]') $$,
  '22023', 'former staff can''t be given working hours', 'former staff get no hours');
select lives_ok(
  $$ select public.set_staff_schedule(pg_temp.id('nikhil'),
       jsonb_build_array(pg_temp.shift(3, 'north', '09:00', '13:00'), pg_temp.shift(3, 'main', '14:00', '18:00')), '[]') $$,
  'Nikhil works mornings at North and afternoons at Main');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004903'); end $$;
select lives_ok(
  $$ select public.set_staff_schedule(pg_temp.id('meera'),
       jsonb_build_array(pg_temp.shift(1, 'main', '09:00', '13:00'), pg_temp.shift(1, 'main', '14:00', '18:00'),
                         pg_temp.shift(2, 'main', '10:00', '19:00')),
       jsonb_build_array(pg_temp.brk(2, '13:00', '14:00'))) $$,
  'the Main branch manager changes Main staff');
select throws_ok(
  $$ select public.set_staff_schedule(pg_temp.id('nikhil'), '[]', '[]') $$,
  '42501', null, 'but not someone who also works at North');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004904'); end $$;
select throws_ok(
  $$ select public.set_staff_schedule(pg_temp.id('meera'), '[]', '[]') $$,
  '42501', null, 'staff cannot change working hours');
select ok((select count(*) from public.staff_availability where tenant_id = pg_temp.id('t1')) > 0,
  'but every member can read them (booking needs them)');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004902'); end $$;
select throws_ok(
  $$ select public.set_staff_schedule(pg_temp.id('meera'), '[]', '[]') $$,
  'P0002', null, 'another business cannot (not found)');
select is((select count(*)::int from public.staff_availability where tenant_id = pg_temp.id('t1')), 0,
  'nor read T1''s hours');
reset role;

-- Leaving a branch drops the hours there (FK to staff_branches).
do $$ begin perform app_private.set_staff_branches(pg_temp.id('t1'), pg_temp.id('nikhil'), array[pg_temp.id('main')]); end $$;
select results_eq(
  $$ select branch_id from public.staff_availability where staff_id = pg_temp.id('nikhil') $$,
  $$ values (pg_temp.id('main')) $$,
  'leaving North drops the North shift, keeps Main');

-- ── One-off breaks ─────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004903'); end $$;
insert into ids select 'training', public.create_staff_break(pg_temp.id('meera'),
  '{"break_date": "2026-12-24", "start_time": "15:00", "end_time": "16:00", "reason": " Training "}');
select results_eq(
  $$ select break_type, break_date, start_time, reason from public.staff_breaks where id = pg_temp.id('training') $$,
  $$ values ('one_off', '2026-12-24'::date, '15:00'::time, 'Training') $$,
  'the manager blocks an hour on one day');
select throws_ok(
  $$ select public.create_staff_break(pg_temp.id('meera'),
       '{"break_date": "2026-12-24", "start_time": "15:30", "end_time": "17:00"}') $$,
  '22023', 'this overlaps another break that day', 'one-off breaks on a day do not overlap');
select throws_ok(
  $$ select public.create_staff_break(pg_temp.id('meera'), '{"break_date": "24/12/2026", "start_time": "15:30", "end_time": "17:00"}') $$,
  '22023', 'date: use a date like 2026-12-24', 'dates are YYYY-MM-DD');
select throws_ok(
  $$ select public.delete_staff_break((select id from public.staff_breaks
       where staff_id = pg_temp.id('meera') and break_type = 'recurring')) $$,
  'P0002', null, 'recurring breaks are changed with the working hours, not deleted one by one');
select lives_ok($$ select public.delete_staff_break(pg_temp.id('training')) $$, 'and removes it');
select is((select count(*)::int from public.staff_breaks where id = pg_temp.id('training')), 0, 'it is gone');
reset role;

-- ── Holidays ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004901'); end $$;
insert into ids select 'republic', public.create_holiday(pg_temp.id('t1'),
  '{"holiday_date": "2027-01-26", "name": " Republic Day "}');
select results_eq(
  $$ select branch_id, name, is_full_day, start_time from public.holidays where id = pg_temp.id('republic') $$,
  $$ values (null::uuid, 'Republic Day', true, null::time) $$,
  'the owner adds a business-wide holiday');
select throws_ok(
  $$ select public.create_holiday(pg_temp.id('t1'), '{"holiday_date": "2027-01-26", "name": "Again"}') $$,
  '23505', null, 'one business-wide holiday a date');
select lives_ok(
  $$ select public.create_holiday(pg_temp.id('t1'), jsonb_build_object('holiday_date', '2027-01-26',
       'name', 'Main stock-take', 'branch_id', pg_temp.id('main'))) $$,
  'but a branch may have its own on the same date');
select throws_ok(
  $$ select public.create_holiday(pg_temp.id('t1'), '{"holiday_date": "2026-11-07", "name": "Eve", "is_full_day": false}') $$,
  '22023', 'give the hours it is closed', 'part of a day needs the closed hours');
select throws_ok(
  $$ select public.create_holiday(pg_temp.id('t1'),
       '{"holiday_date": "2026-11-07", "name": "Eve", "start_time": "15:00", "end_time": "20:00"}') $$,
  '22023', 'a full-day holiday has no times', 'a full day has no hours');
select lives_ok(
  $$ select public.update_holiday(pg_temp.id('republic'), '{"is_full_day": false, "start_time": "13:00", "end_time": "23:00"}') $$,
  'the owner makes it half a day');
select lives_ok(
  $$ select public.update_holiday(pg_temp.id('republic'), '{"is_full_day": true}') $$,
  'and a full day again');
select results_eq(
  $$ select is_full_day, start_time, end_time from public.holidays where id = pg_temp.id('republic') $$,
  $$ values (true, null::time, null::time) $$,
  'which clears the hours');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004903'); end $$;
select throws_ok(
  $$ select public.create_holiday(pg_temp.id('t1'), jsonb_build_object('holiday_date', '2027-03-01',
       'name', 'Main closed', 'branch_id', pg_temp.id('main'))) $$,
  '42501', null, 'branch managers only view booking settings');
select ok((select count(*) from public.holidays where tenant_id = pg_temp.id('t1')) = 2,
  'every member can read holidays');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004902'); end $$;
select throws_ok(
  $$ select public.create_holiday(pg_temp.id('t1'), '{"holiday_date": "2027-03-01", "name": "Not mine"}') $$,
  '42501', null, 'another business cannot add T1 holidays');
select throws_ok(
  $$ select public.delete_holiday(pg_temp.id('republic')) $$,
  'P0002', null, 'nor delete them (not found)');
reset role;

select is(
  (select count(*)::int from audit.logs where tenant_id = pg_temp.id('t1')
     and action in ('staff.schedule_changed', 'staff.break_added', 'staff.break_removed',
                    'holiday.created', 'holiday.updated', 'holiday.deleted')),
  8, 'changes are audited (an unchanged save is not)');

-- A business that is not active cannot change them.
update public.tenants set status = 'suspended' where id = pg_temp.id('t1');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004901'); end $$;
select throws_ok($$ select public.set_staff_schedule(pg_temp.id('meera'), '[]', '[]') $$, 'MZ005', null,
  'a suspended business cannot change working hours');
reset role;

select * from finish();
rollback;
