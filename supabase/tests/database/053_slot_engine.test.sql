-- Task 7.5: the slot engine (migration 20261207110000_slot_engine).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(43);

-- A owns T1: Main (on the business's clock, Asia/Kolkata), North (on
-- America/New_York) and closed Old · M manages Main · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000005301', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000005302', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000005303', 'm@example.com', now());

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

-- Free start times in T1 as "HH:MI Name" (local time at the branch), in the
-- engine's order. "Now" is pinned: New Year 2027 at Main, unless given.
create function pg_temp.slots(p_branch text, p_service text, p_date date, p_staff text default null,
                              p_online boolean default false,
                              p_now timestamptz default '2027-01-01 00:00+05:30')
returns text[] language sql stable as $$
  select coalesce(array_agg(to_char(s.local_start, 'HH24:MI') || ' ' || st.display_name order by s.n), '{}')
  from app_private.find_slots(pg_temp.id('t1'), pg_temp.id(p_branch), pg_temp.id(p_service), p_date,
                              pg_temp.id(p_staff), p_online, p_now)
       with ordinality as s (start_at, end_at, local_start, staff_id, resource_id, n)
  join public.staff st on st.id = s.staff_id
$$;

-- The slots starting at a local time.
create function pg_temp.slot(p_branch text, p_service text, p_date date, p_local text, p_staff text default null)
returns table (start_at timestamptz, end_at timestamptz, resource_id uuid)
language sql stable as $$
  select s.start_at, s.end_at, s.resource_id
  from app_private.find_slots(pg_temp.id('t1'), pg_temp.id(p_branch), pg_temp.id(p_service), p_date,
                              pg_temp.id(p_staff), false, '2027-01-01 00:00+05:30') s
  where to_char(s.local_start, 'HH24:MI') = p_local
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005301'); end $$;
insert into ids values ('t1', public.provision_tenant('slot-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005302'); end $$;
insert into ids values ('t2', public.provision_tenant('slot-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('north', gen_random_uuid()), ('old', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code, is_active, timezone) values
  (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH', true, 'America/New_York'),
  (pg_temp.id('old'), pg_temp.id('t1'), 'Old', 'OLD', false, null);
update public.tenant_branches set timezone = null where id = pg_temp.id('main');
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f533', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005303', false, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f533', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000f533', r.id
from public.roles r
where r.tenant_id = pg_temp.id('t1') and r.key = 'branch_manager';

-- Massage: an hour · Cut: 30 minutes, 15 kept free before and after ·
-- Facial: not booked online · Peel: not offered at Main · Spa: needs a room
-- at Main · Wrap: needs a room at North only.
insert into ids values ('massage', gen_random_uuid()), ('cut', gen_random_uuid()), ('facial', gen_random_uuid()),
  ('peel', gen_random_uuid()), ('spa', gen_random_uuid()), ('wrap', gen_random_uuid()),
  ('theirs', gen_random_uuid());
insert into public.services
  (id, tenant_id, name, duration_min, buffer_before_min, buffer_after_min, price, is_online_bookable) values
  (pg_temp.id('massage'), pg_temp.id('t1'), 'Massage', 60, 0, 0, 1500, true),
  (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 15, 15, 400, true),
  (pg_temp.id('facial'), pg_temp.id('t1'), 'Facial', 60, 0, 0, 900, false),
  (pg_temp.id('peel'), pg_temp.id('t1'), 'Peel', 60, 0, 0, 900, true),
  (pg_temp.id('spa'), pg_temp.id('t1'), 'Spa', 60, 0, 0, 2000, true),
  (pg_temp.id('wrap'), pg_temp.id('t1'), 'Wrap', 60, 0, 0, 2000, true),
  (pg_temp.id('theirs'), pg_temp.id('t2'), 'Theirs', 30, 0, 0, 100, true);
insert into public.service_branches (tenant_id, service_id, branch_id, is_offered) values
  (pg_temp.id('t1'), pg_temp.id('peel'), pg_temp.id('main'), false);

-- Asha and Ravi work at Main; Gone has left, Hidden is not bookable and Idle
-- performs nothing. Norah works at North.
insert into ids values ('asha', gen_random_uuid()), ('ravi', gen_random_uuid()), ('gone', gen_random_uuid()),
  ('hidden', gen_random_uuid()), ('idle', gen_random_uuid()), ('norah', gen_random_uuid());
insert into public.staff (id, tenant_id, display_name, is_active, is_bookable) values
  (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha', true, true),
  (pg_temp.id('ravi'), pg_temp.id('t1'), 'Ravi', true, true),
  (pg_temp.id('gone'), pg_temp.id('t1'), 'Gone', false, true),
  (pg_temp.id('hidden'), pg_temp.id('t1'), 'Hidden', true, false),
  (pg_temp.id('idle'), pg_temp.id('t1'), 'Idle', true, true),
  (pg_temp.id('norah'), pg_temp.id('t1'), 'Norah', true, true);
insert into public.staff_branches (tenant_id, staff_id, branch_id)
select pg_temp.id('t1'), pg_temp.id(v.staff), pg_temp.id(v.branch)
from (values ('asha', 'main'), ('ravi', 'main'), ('gone', 'main'), ('hidden', 'main'), ('idle', 'main'),
             ('norah', 'north')) as v (staff, branch);
-- Asha takes 45 minutes for a cut.
insert into public.staff_services (tenant_id, staff_id, service_id, duration_override)
select pg_temp.id('t1'), pg_temp.id(v.staff), pg_temp.id(v.service), v.minutes
from (values ('asha', 'massage', null::integer), ('asha', 'cut', 45), ('asha', 'facial', null),
             ('asha', 'peel', null), ('asha', 'spa', null), ('asha', 'wrap', null), ('ravi', 'massage', null),
             ('gone', 'massage', null), ('hidden', 'massage', null), ('norah', 'massage', null))
  as v (staff, service, minutes);
-- Mondays at Main: Asha 10–13 with a break at 11:00–11:30, Ravi 10–11, the
-- others all day. Sundays at North: Norah 01–04.
insert into public.staff_availability (tenant_id, staff_id, branch_id, weekday, start_time, end_time)
select pg_temp.id('t1'), pg_temp.id(v.staff), pg_temp.id(v.branch), v.weekday, v.start_time::time, v.end_time::time
from (values ('asha', 'main', 1, '10:00', '13:00'), ('ravi', 'main', 1, '10:00', '11:00'),
             ('gone', 'main', 1, '09:00', '17:00'), ('hidden', 'main', 1, '09:00', '17:00'),
             ('idle', 'main', 1, '09:00', '17:00'), ('norah', 'north', 0, '01:00', '04:00'))
  as v (staff, branch, weekday, start_time, end_time);
insert into public.staff_breaks (tenant_id, staff_id, break_type, weekday, break_date, start_time, end_time) values
  (pg_temp.id('t1'), pg_temp.id('asha'), 'recurring', 1, null, '11:00', '11:30'),
  (pg_temp.id('t1'), pg_temp.id('asha'), 'one_off', null, '2027-01-11', '12:15', '12:30');
insert into public.staff_leaves (tenant_id, staff_id, start_at, end_at, leave_type, status) values
  (pg_temp.id('t1'), pg_temp.id('asha'), '2027-01-18 00:00', '2027-01-18 11:30', 'casual', 'approved'),
  (pg_temp.id('t1'), pg_temp.id('asha'), '2027-01-25 00:00', '2027-01-26 00:00', 'sick', 'requested');
insert into public.holidays (tenant_id, branch_id, holiday_date, name, is_full_day, start_time, end_time) values
  (pg_temp.id('t1'), null, '2027-02-01', 'Founders Day', true, null, null),
  (pg_temp.id('t1'), pg_temp.id('main'), '2027-02-08', 'Stocktake', false, '10:00', '11:00'),
  (pg_temp.id('t1'), pg_temp.id('north'), '2027-02-15', 'North only', true, null, null);
-- Spa: Room B, Room A and Room C (out of use) at Main. Wrap: Room N at North.
insert into ids values ('room_b', gen_random_uuid()), ('room_a', gen_random_uuid()), ('room_c', gen_random_uuid()),
  ('room_n', gen_random_uuid());
insert into public.resources (id, tenant_id, branch_id, name, resource_type, is_active) values
  (pg_temp.id('room_b'), pg_temp.id('t1'), pg_temp.id('main'), 'Room B', 'room', true),
  (pg_temp.id('room_a'), pg_temp.id('t1'), pg_temp.id('main'), 'Room A', 'room', true),
  (pg_temp.id('room_c'), pg_temp.id('t1'), pg_temp.id('main'), 'Room C', 'room', false),
  (pg_temp.id('room_n'), pg_temp.id('t1'), pg_temp.id('north'), 'Room N', 'room', true);
insert into public.service_resources (tenant_id, service_id, resource_id) values
  (pg_temp.id('t1'), pg_temp.id('spa'), pg_temp.id('room_b')),
  (pg_temp.id('t1'), pg_temp.id('spa'), pg_temp.id('room_a')),
  (pg_temp.id('t1'), pg_temp.id('spa'), pg_temp.id('room_c')),
  (pg_temp.id('t1'), pg_temp.id('wrap'), pg_temp.id('room_n'));

-- North offers a start every hour.
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005301'); end $$;
do $$ begin
  perform public.set_booking_policy(pg_temp.id('t1'), '{"slot_interval_min": 60}', pg_temp.id('north'));
end $$;
reset role;

-- ── Working hours, breaks, leave, holidays (2027-01-04 is a Monday) ────────
select is(pg_temp.slots('main', 'massage', '2027-01-04', 'asha'),
  array['10:00 Asha', '11:30 Asha', '11:45 Asha', '12:00 Asha'],
  'her hours less her break, every 15 minutes where the hour fits');
select is(pg_temp.slots('main', 'massage', '2027-01-04'),
  array['10:00 Asha', '10:00 Ravi', '11:30 Asha', '11:45 Asha', '12:00 Asha'],
  'anyone: everyone active and bookable who performs it there, by time then name');
select is(pg_temp.slots('main', 'massage', '2027-01-05'), '{}'::text[], 'nobody works Tuesdays');
select is(pg_temp.slots('north', 'massage', '2027-01-04', 'asha'), '{}'::text[], 'only where they work');
select is(pg_temp.slots('main', 'massage', '2027-01-11', 'asha'), array['10:00 Asha'],
  'a one-off break that day too');
select is(pg_temp.slots('main', 'massage', '2027-01-18', 'asha'),
  array['11:30 Asha', '11:45 Asha', '12:00 Asha'], 'approved leave');
select is(cardinality(pg_temp.slots('main', 'massage', '2027-01-25', 'asha')), 4,
  'leave not yet approved blocks nothing');
select is(pg_temp.slots('main', 'massage', '2027-02-01'), '{}'::text[],
  'a business-wide holiday closes every branch');
select is(pg_temp.slots('main', 'massage', '2027-02-08', 'asha'),
  array['11:30 Asha', '11:45 Asha', '12:00 Asha'], 'a part-day holiday at the branch blocks those hours');
select is(cardinality(pg_temp.slots('main', 'massage', '2027-02-15', 'asha')), 4,
  'another branch''s holiday does not');

-- ── Duration and buffers ───────────────────────────────────────────────────
select is(pg_temp.slots('main', 'cut', '2027-01-04', 'asha'), array['11:45 Asha', '12:00 Asha'],
  'her own 45 minutes, with the 15 minutes before and after inside her free time');
select results_eq(
  $$ select end_at - start_at from pg_temp.slot('main', 'cut', '2027-01-04', '11:45', 'asha') $$,
  $$ values (interval '45 minutes') $$,
  'a slot ends when the service does, without the buffer');

-- ── Time zones ─────────────────────────────────────────────────────────────
select results_eq(
  $$ select start_at, end_at from pg_temp.slot('main', 'massage', '2027-01-04', '10:00', 'asha') $$,
  $$ values ('2027-01-04 04:30+00'::timestamptz, '2027-01-04 05:30+00'::timestamptz) $$,
  'Main''s times are on the business''s clock (Asia/Kolkata)');
set local timezone = 'Pacific/Auckland';
select is(pg_temp.slots('main', 'massage', '2027-01-04', 'asha'),
  array['10:00 Asha', '11:30 Asha', '11:45 Asha', '12:00 Asha'], 'whatever the session''s time zone');
reset timezone;
select is(pg_temp.slots('north', 'massage', '2027-03-07'), array['01:00 Norah', '02:00 Norah', '03:00 Norah'],
  'North''s Sunday, on its own clock (America/New_York) and its own hourly grid');
select is(pg_temp.slots('north', 'massage', '2027-03-14'), array['01:00 Norah', '03:00 Norah'],
  'clocks go forward: there is no 02:00, and 01:00–04:00 on the clock is two real hours');
select results_eq(
  $$ select start_at, end_at from pg_temp.slot('north', 'massage', '2027-03-14', '03:00') $$,
  $$ values ('2027-03-14 07:00+00'::timestamptz, '2027-03-14 08:00+00'::timestamptz) $$,
  '03:00 is daylight time and the hour is a real hour');
select is(pg_temp.slots('north', 'massage', '2027-11-07'), array['01:00 Norah', '02:00 Norah', '03:00 Norah'],
  'clocks go back: each start once');
select results_eq(
  $$ select start_at from pg_temp.slot('north', 'massage', '2027-11-07', '01:00') $$,
  $$ values ('2027-11-07 06:00+00'::timestamptz) $$,
  'the repeated 01:00 is the second one (standard time)');

-- ── Now, and online ────────────────────────────────────────────────────────
select is(pg_temp.slots('main', 'massage', '2027-01-04', 'asha', false, '2027-01-04 10:00+05:30'),
  array['10:00 Asha', '11:30 Asha', '11:45 Asha', '12:00 Asha'], 'staff can book from now on');
select is(pg_temp.slots('main', 'massage', '2027-01-04', 'asha', false, '2027-01-04 10:01+05:30'),
  array['11:30 Asha', '11:45 Asha', '12:00 Asha'], 'but not in the past');
select is(pg_temp.slots('main', 'massage', '2027-01-04', 'asha', true, '2027-01-04 10:31+05:30'),
  array['11:45 Asha', '12:00 Asha'], 'online: the booking rules'' lead time (an hour unless set)');
select is(cardinality(pg_temp.slots('main', 'massage', '2027-03-01', 'asha', true)), 4,
  'online: up to the end of the window (60 days unless set)');
select is(pg_temp.slots('main', 'massage', '2027-03-08', 'asha', true), '{}'::text[], 'not beyond it');
select is(cardinality(pg_temp.slots('main', 'massage', '2027-03-08', 'asha')), 4,
  'staff are not held to the window');
select is(pg_temp.slots('main', 'facial', '2027-01-04', 'asha', true), '{}'::text[],
  'online: only services booked online');
select is(cardinality(pg_temp.slots('main', 'facial', '2027-01-04', 'asha')), 4, 'staff can still book them');
select is(pg_temp.slots('main', 'peel', '2027-01-04', 'asha'), '{}'::text[],
  'nothing where the service is not offered');

-- ── Rooms and equipment ────────────────────────────────────────────────────
select results_eq(
  $$ select distinct resource_id from app_private.find_slots(pg_temp.id('t1'), pg_temp.id('main'),
       pg_temp.id('spa'), '2027-01-04', null, false, '2027-01-01 00:00+05:30') $$,
  $$ values (pg_temp.id('room_a')) $$,
  'a service that needs a room takes the first one free (Room A)');
select results_eq(
  $$ select distinct resource_id from app_private.find_slots(pg_temp.id('t1'), pg_temp.id('main'),
       pg_temp.id('wrap'), '2027-01-04', null, false, '2027-01-01 00:00+05:30') $$,
  $$ values (null::uuid) $$,
  'a room at another branch is not needed here');
update public.resources set is_active = false where id in (pg_temp.id('room_a'), pg_temp.id('room_b'));
select is(pg_temp.slots('main', 'spa', '2027-01-04'), '{}'::text[], 'no slots while none of its rooms is in use');
update public.resources set deleted_at = now() where branch_id = pg_temp.id('main');
select is(pg_temp.slots('main', 'spa', '2027-01-04', 'asha'),
  array['10:00 Asha', '11:30 Asha', '11:45 Asha', '12:00 Asha'],
  'once its rooms there are removed, it needs none there');

-- ── The grid ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005301'); end $$;
do $$ begin
  perform public.set_booking_policy(pg_temp.id('t1'), '{"slot_interval_min": 30}', pg_temp.id('main'));
end $$;
reset role;
select is(pg_temp.slots('main', 'massage', '2027-01-04', 'asha'), array['10:00 Asha', '11:30 Asha', '12:00 Asha'],
  'start times on the booking rules'' grid');

-- ── available_slots (2030-01-07 is a Monday, still ahead whenever this runs) ─
select function_privs_are('public', 'available_slots', array['uuid', 'uuid', 'uuid', 'date', 'uuid', 'boolean'],
  'anon', array[]::text[], 'anon cannot read free times');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005301'); end $$;
select is(
  public.available_slots(pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('massage'), '2030-01-07',
    pg_temp.id('asha')) -> 0 ->> 'local_start',
  '2030-01-07T10:00:00', 'the owner reads free times, from now on');
select is(
  (select array_agg(k order by k) from jsonb_object_keys(public.available_slots(pg_temp.id('t1'),
    pg_temp.id('main'), pg_temp.id('massage'), '2030-01-07') -> 0) k),
  array['end_at', 'local_start', 'resource_id', 'staff_id', 'start_at'],
  'each with its instants, the local start, who and which room');
select throws_ok(
  $$ select public.available_slots(pg_temp.id('t1'), pg_temp.id('main'), gen_random_uuid(), '2030-01-07') $$,
  'P0002', 'service not found', 'a service of the business');
select throws_ok(
  $$ select public.available_slots(pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('theirs'), '2030-01-07') $$,
  'P0002', 'service not found', 'not another business''s');
select throws_ok(
  $$ select public.available_slots(pg_temp.id('t1'), pg_temp.id('old'), pg_temp.id('massage'), '2030-01-07') $$,
  'P0002', 'branch not found', 'at an open branch');
select throws_ok(
  $$ select public.available_slots(pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('massage'), null) $$,
  '22023', 'choose a date', 'on a day');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005303'); end $$;
select is(
  jsonb_array_length(public.available_slots(pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('massage'),
    '2030-01-07')),
  4, 'a branch manager reads free times at their branch');
select throws_ok(
  $$ select public.available_slots(pg_temp.id('t1'), pg_temp.id('north'), pg_temp.id('massage'), '2030-01-06') $$,
  '42501', null, 'not at another branch');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005302'); end $$;
select throws_ok(
  $$ select public.available_slots(pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('massage'), '2030-01-07') $$,
  '42501', null, 'nor another business');
reset role;

select * from finish();
rollback;
