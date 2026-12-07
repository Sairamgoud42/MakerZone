-- Task 7.7: moving appointments (migration 20261207130000_reschedule_appointment).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(38);

-- A owns T1 (Main, on Asia/Kolkata) · S is Staff at Main · C is the
-- Accountant · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000005501', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000005502', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000005504', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000005505', 'c@example.com', now());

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

-- The day booked: a Monday one to two weeks ahead, so the test never goes stale.
create function pg_temp.day() returns date language sql stable as $$
  select date_trunc('week', (now() at time zone 'Asia/Kolkata') + interval '14 days')::date
$$;
grant execute on function pg_temp.day() to authenticated;
-- "HH:MI" that day at Main as sent (with its offset); anything else as is.
create function pg_temp.start(p_start text) returns text language sql stable as $$
  select case when p_start ~ '^\d{2}:\d{2}$'
              then to_char(pg_temp.day(), 'YYYY-MM-DD') || 'T' || p_start || ':00+05:30'
              else p_start end
$$;
grant execute on function pg_temp.start(text) to authenticated;

-- Books Priya at Main: services in order, each with the staff member at the same place.
create function pg_temp.book(p_start text, p_services text[], p_staff text[]) returns uuid language sql as $$
  select public.create_appointment(pg_temp.id('t1'), jsonb_build_object(
    'branch_id', pg_temp.id('main'),
    'customer_id', pg_temp.id('priya'),
    'start_at', pg_temp.start(p_start),
    'services', (select jsonb_agg(jsonb_build_object('service_id', pg_temp.id(s.name),
                                                     'staff_id', pg_temp.id(p_staff[s.n::int])) order by s.n)
                 from unnest(p_services) with ordinality as s (name, n))))
$$;
grant execute on function pg_temp.book(text, text[], text[]) to authenticated;

-- An appointment's service at a position.
create function pg_temp.line(p_appointment text, p_position int) returns uuid language sql stable as $$
  select id from public.appointment_services where appointment_id = pg_temp.id(p_appointment) and position = p_position
$$;
grant execute on function pg_temp.line(text, int) to authenticated;

-- Moves an appointment (and maybe one service to another staff member).
create function pg_temp.move(p_appointment text, p_start text, p_version int, p_line uuid default null,
                             p_staff text default null)
returns void language sql as $$
  select public.reschedule_appointment(pg_temp.id(p_appointment), jsonb_strip_nulls(jsonb_build_object(
    'start_at', pg_temp.start(p_start), 'version', p_version, 'line_id', p_line, 'staff_id', pg_temp.id(p_staff))))
$$;
grant execute on function pg_temp.move(text, text, int, uuid, text) to authenticated;

-- An appointment's services as "HH:MI-HH:MI Name" at Main.
create function pg_temp.lines(p_appointment text) returns text[] language sql stable as $$
  select array_agg(to_char(l.start_at at time zone 'Asia/Kolkata', 'HH24:MI') || '-'
                   || to_char(l.end_at at time zone 'Asia/Kolkata', 'HH24:MI') || ' ' || s.display_name
                   order by l.position)
  from public.appointment_services l
  join public.staff s on s.id = l.staff_id
  where l.appointment_id = pg_temp.id(p_appointment)
$$;
grant execute on function pg_temp.lines(text) to authenticated;

-- "v2 moved 1 12:00-13:45 Asha": version, times moved, span and who leads.
create function pg_temp.state(p_appointment text) returns text language sql stable as $$
  select format('v%s moved %s %s-%s %s', a.version, a.reschedule_count,
                to_char(a.start_at at time zone 'Asia/Kolkata', 'HH24:MI'),
                to_char(a.end_at at time zone 'Asia/Kolkata', 'HH24:MI'), s.display_name)
  from public.appointments a
  join public.staff s on s.id = a.primary_staff_id
  where a.id = pg_temp.id(p_appointment)
$$;
grant execute on function pg_temp.state(text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005501'); end $$;
insert into ids values ('t1', public.provision_tenant('move-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005502'); end $$;
insert into ids values ('t2', public.provision_tenant('move-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
update public.tenant_branches set timezone = null where tenant_id = pg_temp.id('t1');
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f554', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005504', false, now()),
  ('00000000-0000-0000-0000-00000000f555', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005505', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f554', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f554'::uuid, 'staff'),
             ('00000000-0000-0000-0000-00000000f555'::uuid, 'accountant')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

insert into ids values ('priya', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name) values (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya');

-- Cut: 30 minutes and 10 kept free after (Asha charges 500) · Colour: an
-- hour, 5 minutes before · Spa: an hour in Room A, the only room.
insert into ids values ('cut', gen_random_uuid()), ('colour', gen_random_uuid()), ('spa', gen_random_uuid()),
  ('room_a', gen_random_uuid());
insert into public.services (id, tenant_id, name, duration_min, buffer_before_min, buffer_after_min, price) values
  (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 0, 10, 400),
  (pg_temp.id('colour'), pg_temp.id('t1'), 'Colour', 60, 5, 0, 1500),
  (pg_temp.id('spa'), pg_temp.id('t1'), 'Spa', 60, 0, 0, 2000);
insert into public.resources (id, tenant_id, branch_id, name, resource_type, is_active) values
  (pg_temp.id('room_a'), pg_temp.id('t1'), pg_temp.id('main'), 'Room A', 'room', true);
insert into public.service_resources (tenant_id, service_id, resource_id) values
  (pg_temp.id('t1'), pg_temp.id('spa'), pg_temp.id('room_a'));

-- Asha and Ravi at Main, Mondays 09:00–18:00. Ravi doesn't do colour.
insert into ids values ('asha', gen_random_uuid()), ('ravi', gen_random_uuid());
insert into public.staff (id, tenant_id, display_name) values
  (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha'),
  (pg_temp.id('ravi'), pg_temp.id('t1'), 'Ravi');
insert into public.staff_branches (tenant_id, staff_id, branch_id)
select pg_temp.id('t1'), pg_temp.id(v.staff), pg_temp.id('main') from (values ('asha'), ('ravi')) as v (staff);
insert into public.staff_services (tenant_id, staff_id, service_id, price_override)
select pg_temp.id('t1'), pg_temp.id(v.staff), pg_temp.id(v.service), v.price
from (values ('asha', 'cut', 500::numeric), ('asha', 'colour', null), ('asha', 'spa', null),
             ('ravi', 'cut', null), ('ravi', 'spa', null)) as v (staff, service, price);
insert into public.staff_availability (tenant_id, staff_id, branch_id, weekday, start_time, end_time)
select pg_temp.id('t1'), pg_temp.id(v.staff), pg_temp.id('main'), 1, '09:00', '18:00'
from (values ('asha'), ('ravi')) as v (staff);

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'reschedule_appointment', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot move appointments');
select function_privs_are('public', 'reschedule_appointment', array['uuid', 'jsonb'], 'authenticated',
  array['EXECUTE'], 'members call it; it checks their permission');

-- ── Moving ─────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005501'); end $$;
insert into ids select 'a1', pg_temp.book('10:00', array['cut', 'colour'], array['asha', 'asha']);
insert into ids select 'a2', pg_temp.book('14:00', array['cut'], array['ravi']);
insert into ids select 'a3', pg_temp.book('15:00', array['cut'], array['asha']);

select is(pg_temp.lines('a1'), array['10:00-10:30 Asha', '10:45-11:45 Asha'],
  'Priya is booked for a cut then colour with Asha');
select lives_ok($$ select pg_temp.move('a1', '12:00', 1) $$, 'the owner moves it to 12:00');
select is(pg_temp.lines('a1'), array['12:00-12:30 Asha', '12:45-13:45 Asha'],
  'its services move together, still one after another with their buffers');
select is(pg_temp.state('a1'), 'v2 moved 1 12:00-13:45 Asha', 'it has a new version and counts as moved');
select throws_ok($$ select pg_temp.move('a1', '12:30', 1) $$,
  'MZ023', 'this appointment was changed meanwhile; reload it', 'a move from a stale version is refused');

select lives_ok($$ select pg_temp.move('a1', '12:15', 2) $$,
  'its own time doesn''t block a move of a few minutes');
select is(pg_temp.lines('a1'), array['12:15-12:45 Asha', '13:00-14:00 Asha'], 'now from 12:15');
select throws_ok($$ select pg_temp.move('a1', '14:45', 3) $$,
  'MZ022', 'service 1: Asha is not free then', 'not into Asha''s 15:00 (the cut keeps 10 minutes after)');
select is(pg_temp.state('a1'), 'v3 moved 2 12:15-14:00 Asha', 'a refused move changes nothing');
select throws_ok($$ select pg_temp.move('a1', '16:45', 3) $$,
  'MZ022', 'service 2: Asha is not free then', 'nor past her working hours');

select lives_ok($$ select pg_temp.move('a1', '12:15', 3, pg_temp.line('a1', 1), 'ravi') $$,
  'the cut goes to Ravi at the same time');
select is(pg_temp.lines('a1'), array['12:15-12:45 Ravi', '13:00-14:00 Asha'],
  'Ravi does the cut, Asha still the colour');
select is((select primary_staff_id from public.appointments where id = pg_temp.id('a1')), pg_temp.id('ravi'),
  'who leads follows the first service');
select is((select price from public.appointment_services where id = pg_temp.line('a1', 1)), 500::numeric,
  'the price stays as booked');
select throws_ok($$ select pg_temp.move('a1', '12:15', 4, pg_temp.line('a1', 2), 'ravi') $$,
  '22023', 'service 2: that staff member does not take Colour at this branch',
  'a service goes only to someone who does it');
select throws_ok($$ select pg_temp.move('a1', '13:30', 4) $$,
  'MZ022', 'service 1: Ravi is not free then', 'nor into Ravi''s 14:00');
select lives_ok($$ select pg_temp.move('a1', '12:15', 4, pg_temp.line('a1', 1), 'ravi') $$,
  'landing where it was is fine');
select is(pg_temp.state('a1'), 'v4 moved 3 12:15-14:00 Ravi', 'and changes nothing');

-- ── What is sent ───────────────────────────────────────────────────────────
select throws_ok(
  $$ select public.reschedule_appointment(pg_temp.id('a1'), jsonb_build_object('start_at', pg_temp.start('12:30'))) $$,
  '22023', 'version: send the version you read', 'the version read is required');
select throws_ok(
  $$ select public.reschedule_appointment(pg_temp.id('a1'),
       jsonb_build_object('start_at', pg_temp.start('12:30'), 'version', 4, 'price', 1)) $$,
  '22023', 'unknown field: price', 'nothing else is accepted');
select throws_ok(
  $$ select public.reschedule_appointment(pg_temp.id('a1'),
       jsonb_build_object('start_at', pg_temp.start('12:30'), 'version', 4, 'line_id', pg_temp.line('a1', 1))) $$,
  '22023', 'to change who does a service, send its line_id and the staff_id', 'a service comes with its new staff');
select throws_ok($$ select pg_temp.move('a1', '12:30', 4, pg_temp.line('a2', 1), 'asha') $$,
  '22023', 'that service is not part of this appointment', 'and is one of this appointment''s');
select throws_ok(
  $$ select public.reschedule_appointment(gen_random_uuid(),
       jsonb_build_object('start_at', pg_temp.start('12:30'), 'version', 1)) $$,
  'P0002', 'appointment not found', 'an unknown appointment');
select throws_ok(
  $$ select pg_temp.move('a1', to_char((now() - interval '1 day') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 4) $$,
  '22023', 'that time has passed', 'not into the past');
select throws_ok(
  $$ select pg_temp.move('a1', to_char((now() + interval '3 years') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 4) $$,
  '22023', 'book at most two years ahead', 'nor more than two years ahead');
select throws_ok($$ select pg_temp.move('a1', 'tomorrow', 4) $$,
  '22023', 'start: give a date and time with its offset, e.g. 2027-01-04T10:00:00+05:30',
  'the start is an instant with its offset');
reset role;

update public.appointments set status = 'cancelled' where id = pg_temp.id('a3');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005501'); end $$;
select throws_ok(
  $$ select pg_temp.move('a3', '15:30', (select version from public.appointments where id = pg_temp.id('a3'))) $$,
  '22023', 'only booked or confirmed appointments can be moved', 'a cancelled appointment stays put');

-- ── Rooms ──────────────────────────────────────────────────────────────────
insert into ids select 'a4', pg_temp.book('16:00', array['spa'], array['asha']);
insert into ids select 'a5', pg_temp.book('09:00', array['spa'], array['ravi']);
select throws_ok($$ select pg_temp.move('a5', '16:30', 1) $$,
  'MZ022', 'service 1: no room or equipment for Spa is free then', 'not into the only room while it is taken');
select lives_ok($$ select pg_temp.move('a4', '16:30', 1) $$, 'but its own room time doesn''t block it');
select is((select resource_id from public.appointment_services where appointment_id = pg_temp.id('a4')),
  pg_temp.id('room_a'), 'and it keeps the room');
reset role;

-- ── Audit ──────────────────────────────────────────────────────────────────
select is(
  (select count(*)::int from audit.logs where tenant_id = pg_temp.id('t1') and action = 'appointment.rescheduled'
     and entity_id = pg_temp.id('a1')::text),
  3, 'each move is audited, not the refused ones nor the one that changed nothing');
select ok(exists (
  select 1 from audit.logs
  where action = 'appointment.rescheduled' and entity_id = pg_temp.id('a1')::text
    and changes ->> 'staff_id' = pg_temp.id('ravi')::text and changes ->> 'line_id' = pg_temp.line('a1', 1)::text
    and changes ? 'from' and changes ? 'to'),
  'with where from and to, and who now does the service');

-- ── Who may move ───────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005504'); end $$;
select lives_ok($$ select pg_temp.move('a2', '14:30', 1) $$, 'staff move appointments too');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005505'); end $$;
select throws_ok($$ select pg_temp.move('a2', '15:00', 2) $$, '42501', null, 'the accountant cannot');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005502'); end $$;
select throws_ok($$ select pg_temp.move('a2', '15:00', 2) $$, '42501', null, 'another business cannot');
reset role;

select is(pg_temp.state('a2'), 'v2 moved 1 14:30-15:00 Ravi', 'only the staff member''s move took');

select * from finish();
rollback;
