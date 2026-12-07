-- Task 7.6: appointments, create_appointment and double-booking prevention
-- (migration 20261207120000_appointments).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(43);

-- A owns T1 (Main and North, on Asia/Kolkata; closed Old) · M manages Main ·
-- S is Staff at Main · C is the Accountant · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000005401', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000005402', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000005403', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000005404', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000005405', 'c@example.com', now());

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

-- The day booked: a Monday one to two weeks ahead (bookings can't be in the
-- past, nor more than two years on), so the test never goes stale.
create function pg_temp.day() returns date language sql stable as $$
  select date_trunc('week', (now() at time zone 'Asia/Kolkata') + interval '14 days')::date
$$;
grant execute on function pg_temp.day() to authenticated;
-- A time that day at Main, as an instant.
create function pg_temp.ts(p_time text) returns timestamptz language sql stable as $$
  select (pg_temp.day() + p_time::time) at time zone 'Asia/Kolkata'
$$;
grant execute on function pg_temp.ts(text) to authenticated;

-- A booking for Priya at p_start ("HH:MI" that day, or a full timestamp as
-- sent): services in order, each with the staff member at the same place in
-- p_staff (null: anyone).
create function pg_temp.booking(p_branch text, p_start text, p_services text[], p_staff text[] default null,
                                p_key text default null)
returns jsonb language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'branch_id', pg_temp.id(p_branch),
    'customer_id', pg_temp.id('priya'),
    'start_at', case when p_start ~ '^\d{2}:\d{2}$'
                     then to_char(pg_temp.day(), 'YYYY-MM-DD') || 'T' || p_start || ':00+05:30'
                     else p_start end,
    'services', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                          'service_id', pg_temp.id(s.name), 'staff_id', pg_temp.id(p_staff[s.n::int])))
                        order by s.n)
                 from unnest(p_services) with ordinality as s (name, n)),
    'idempotency_key', p_key))
$$;
grant execute on function pg_temp.booking(text, text, text[], text[], text) to authenticated;

create function pg_temp.book(p_booking jsonb) returns uuid language sql as $$
  select public.create_appointment(pg_temp.id('t1'), p_booking)
$$;
grant execute on function pg_temp.book(jsonb) to authenticated;

-- An appointment's lines as "HH:MI-HH:MI Name" at Main.
create function pg_temp.lines(p_appointment uuid) returns text[] language sql stable as $$
  select array_agg(to_char(l.start_at at time zone 'Asia/Kolkata', 'HH24:MI') || '-'
                   || to_char(l.end_at at time zone 'Asia/Kolkata', 'HH24:MI') || ' ' || s.display_name
                   order by l.position)
  from public.appointment_services l
  join public.staff s on s.id = l.staff_id
  where l.appointment_id = p_appointment
$$;
grant execute on function pg_temp.lines(uuid) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005401'); end $$;
insert into ids values ('t1', public.provision_tenant('apt-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005402'); end $$;
insert into ids values ('t2', public.provision_tenant('apt-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('north', gen_random_uuid()), ('old', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code, is_active) values
  (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH', true),
  (pg_temp.id('old'), pg_temp.id('t1'), 'Old', 'OLD', false);
update public.tenant_branches set timezone = null where tenant_id = pg_temp.id('t1');
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f543', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005403', false, now()),
  ('00000000-0000-0000-0000-00000000f544', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005404', false, now()),
  ('00000000-0000-0000-0000-00000000f545', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005405', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f543', pg_temp.id('main')),
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f544', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f543'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000f544'::uuid, 'staff'),
             ('00000000-0000-0000-0000-00000000f545'::uuid, 'accountant')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

insert into ids values ('priya', gen_random_uuid()), ('theirs', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name) values
  (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya'),
  (pg_temp.id('theirs'), pg_temp.id('t2'), 'Theirs');

-- Cut: 30 minutes and 10 kept free after (400; Asha charges 500) · Colour: an
-- hour, 5 minutes before · Spa: an hour in a room (Room A; Room B is out of
-- use) · Peel: not offered at Main.
insert into ids values ('cut', gen_random_uuid()), ('colour', gen_random_uuid()), ('spa', gen_random_uuid()),
  ('peel', gen_random_uuid());
insert into public.services (id, tenant_id, name, duration_min, buffer_before_min, buffer_after_min, price) values
  (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 0, 10, 400),
  (pg_temp.id('colour'), pg_temp.id('t1'), 'Colour', 60, 5, 0, 1500),
  (pg_temp.id('spa'), pg_temp.id('t1'), 'Spa', 60, 0, 0, 2000),
  (pg_temp.id('peel'), pg_temp.id('t1'), 'Peel', 60, 0, 0, 900);
insert into public.service_branches (tenant_id, service_id, branch_id, is_offered) values
  (pg_temp.id('t1'), pg_temp.id('peel'), pg_temp.id('main'), false);
insert into ids values ('room_a', gen_random_uuid()), ('room_b', gen_random_uuid());
insert into public.resources (id, tenant_id, branch_id, name, resource_type, is_active) values
  (pg_temp.id('room_a'), pg_temp.id('t1'), pg_temp.id('main'), 'Room A', 'room', true),
  (pg_temp.id('room_b'), pg_temp.id('t1'), pg_temp.id('main'), 'Room B', 'room', false);
insert into public.service_resources (tenant_id, service_id, resource_id) values
  (pg_temp.id('t1'), pg_temp.id('spa'), pg_temp.id('room_a')),
  (pg_temp.id('t1'), pg_temp.id('spa'), pg_temp.id('room_b'));

-- Asha and Ravi at Main, Nina at North; all work Mondays 09:00–18:00.
insert into ids values ('asha', gen_random_uuid()), ('ravi', gen_random_uuid()), ('nina', gen_random_uuid());
insert into public.staff (id, tenant_id, display_name) values
  (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha'),
  (pg_temp.id('ravi'), pg_temp.id('t1'), 'Ravi'),
  (pg_temp.id('nina'), pg_temp.id('t1'), 'Nina');
insert into public.staff_branches (tenant_id, staff_id, branch_id)
select pg_temp.id('t1'), pg_temp.id(v.staff), pg_temp.id(v.branch)
from (values ('asha', 'main'), ('ravi', 'main'), ('nina', 'north')) as v (staff, branch);
insert into public.staff_services (tenant_id, staff_id, service_id, price_override)
select pg_temp.id('t1'), pg_temp.id(v.staff), pg_temp.id(v.service), v.price
from (values ('asha', 'cut', 500::numeric), ('asha', 'colour', null), ('asha', 'spa', null), ('asha', 'peel', null),
             ('ravi', 'cut', null), ('ravi', 'spa', null), ('nina', 'cut', null)) as v (staff, service, price);
insert into public.staff_availability (tenant_id, staff_id, branch_id, weekday, start_time, end_time)
select pg_temp.id('t1'), pg_temp.id(v.staff), pg_temp.id(v.branch), 1, '09:00', '18:00'
from (values ('asha', 'main'), ('ravi', 'main'), ('nina', 'north')) as v (staff, branch);

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'create_appointment', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot book');
select table_privs_are('public', 'appointments', 'authenticated', array['SELECT'],
  'members read appointments; only the functions write them');
select table_privs_are('public', 'appointment_services', 'authenticated', array['SELECT'],
  'and their lines');

-- ── Booking ──────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005401'); end $$;
insert into ids select 'a1', pg_temp.book(pg_temp.booking('main', '10:00', array['cut'],
  array['asha']));
select results_eq(
  $$ select status, source, primary_staff_id, start_at, end_at, booking_policy_id
     from public.appointments where id = pg_temp.id('a1') $$,
  $$ values ('booked', 'staff', pg_temp.id('asha'), pg_temp.ts('10:00'),
             pg_temp.ts('10:30'), null::uuid) $$,
  'the owner books a cut with Asha at 10:00: booked, at the desk, under the built-in rules');
select results_eq(
  $$ select blocked_start, blocked_end, price, resource_id, is_active
     from public.appointment_services where appointment_id = pg_temp.id('a1') $$,
  $$ values (pg_temp.ts('10:00'), pg_temp.ts('10:40'), 500::numeric, null::uuid,
             true) $$,
  'its line blocks the 10 minutes after and takes Asha''s price');
select is(
  (select count(*)::int from audit.logs where tenant_id = pg_temp.id('t1') and action = 'appointment.created'
     and entity_id = pg_temp.id('a1')::text),
  1, 'and is audited');

insert into ids select 'a2', pg_temp.book(pg_temp.booking('main', '11:00', array['cut'],
  array['asha'], 'retry-1'));
select is(pg_temp.book(pg_temp.booking('main', '11:00', array['cut'], array['asha'],
  'retry-1')), pg_temp.id('a2'), 'the same idempotency key returns the first appointment');
select is((select count(*)::int from public.appointments where idempotency_key = 'retry-1'), 1,
  'and books nothing more');

select throws_ok(
  $$ select pg_temp.book(pg_temp.booking('main', '10:15', array['cut'], array['asha'])) $$,
  'MZ022', 'service 1: Asha is not free then', 'Asha is booked then');
select throws_ok(
  $$ select pg_temp.book(pg_temp.booking('main', '09:30', array['cut'], array['asha'])) $$,
  'MZ022', null, 'nor when the 10 minutes after would run into her next booking');
select lives_ok(
  $$ insert into ids select 'a3', pg_temp.book(pg_temp.booking('main', '09:20',
       array['cut'], array['asha'])) $$,
  'back to back is fine');
insert into ids select 'a4', pg_temp.book(pg_temp.booking('main', '10:00', array['cut']));
select is((select primary_staff_id from public.appointments where id = pg_temp.id('a4')), pg_temp.id('ravi'),
  'anyone: the first one free, by name (Ravi, as Asha is busy)');
select throws_ok(
  $$ select pg_temp.book(pg_temp.booking('main', '10:00', array['cut'])) $$,
  'MZ022', 'service 1: nobody is free for Cut then', 'until nobody is');

-- Two services, one after another.
insert into ids select 'a5', pg_temp.book(pg_temp.booking('main', '14:00',
  array['cut', 'colour'], array['asha', 'asha']));
select is(pg_temp.lines(pg_temp.id('a5')), array['14:00-14:30 Asha', '14:45-15:45 Asha'],
  'the next service starts after the buffers between them');
select results_eq(
  $$ select start_at, end_at from public.appointments where id = pg_temp.id('a5') $$,
  $$ values (pg_temp.ts('14:00'), pg_temp.ts('15:45')) $$,
  'the appointment spans both');

-- Rooms.
insert into ids select 'a6', pg_temp.book(pg_temp.booking('main', '16:00', array['spa'],
  array['asha']));
select is((select resource_id from public.appointment_services where appointment_id = pg_temp.id('a6')),
  pg_temp.id('room_a'), 'a service that needs a room takes one that is free');
select throws_ok(
  $$ select pg_temp.book(pg_temp.booking('main', '16:00', array['spa'], array['ravi'])) $$,
  'MZ022', 'service 1: no room or equipment for Spa is free then', 'and waits when none is');

-- ── What is refused ────────────────────────────────────────────────────────
select throws_ok(
  $$ select public.create_appointment(pg_temp.id('t1'),
       pg_temp.booking('main', '12:00', array['cut']) || '{"status": "confirmed"}') $$,
  '22023', 'unknown field: status', 'known fields only');
select throws_ok(
  $$ select public.create_appointment(pg_temp.id('t1'),
       pg_temp.booking('main', '12:00', array['cut']) || '{"services": []}') $$,
  '22023', 'add a service', 'at least one service');
select throws_ok(
  $$ select pg_temp.book(pg_temp.booking('main', '12:00', array_fill('cut'::text, array[11]))) $$,
  '22023', 'at most 10 services in one appointment', 'at most ten');
select throws_ok(
  $$ select pg_temp.book(pg_temp.booking('main', '2020-01-06T12:00:00+05:30', array['cut'])) $$,
  '22023', 'that time has passed', 'not in the past');
select throws_ok(
  $$ select pg_temp.book(pg_temp.booking('main',
       to_char(now() + interval '3 years', 'YYYY-MM-DD"T"HH24:MI:SS"+00:00"'), array['cut'])) $$,
  '22023', 'book at most two years ahead', 'nor more than two years ahead');
select throws_ok(
  $$ select pg_temp.book(pg_temp.booking('main', to_char(pg_temp.day(), 'YYYY-MM-DD') || 'T12:00:00',
       array['cut'])) $$,
  '22023', 'start: give a date and time with its offset, e.g. 2027-01-04T10:00:00+05:30',
  'a start with its offset, never a guess');
select throws_ok(
  $$ select public.create_appointment(pg_temp.id('t1'),
       pg_temp.booking('main', '12:00', array['cut'])
       || jsonb_build_object('customer_id', pg_temp.id('theirs'))) $$,
  '22023', 'choose a customer of this business', 'a customer of the business');
select throws_ok(
  $$ select pg_temp.book(pg_temp.booking('main', '12:00', array['peel'], array['asha'])) $$,
  '22023', 'service 1: Peel is not offered at this branch', 'a service the branch offers');
select throws_ok(
  $$ select pg_temp.book(pg_temp.booking('main', '12:00', array['colour'], array['ravi'])) $$,
  '22023', 'service 1: that staff member does not take Colour at this branch', 'someone who performs it there');
select throws_ok(
  $$ select pg_temp.book(pg_temp.booking('old', '12:00', array['cut'])) $$,
  'P0002', 'branch not found', 'at an open branch');
insert into ids select 'n1', pg_temp.book(pg_temp.booking('north', '10:00', array['cut']));
reset role;

-- Asha: 09:20 (a3), 10:00 (a1), 11:00 (a2), each with 10 minutes after.
select is(
  array(select to_char(s.local_start, 'HH24:MI')
        from app_private.find_slots(pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('cut'), pg_temp.day(),
                                    pg_temp.id('asha'), false, now()) s
        where s.local_start < pg_temp.day() + time '12:00'),
  array['11:45'],
  'the slot engine leaves out booked time, buffers included');

-- ── The database itself refuses double booking ─────────────────────────────
select throws_ok(
  $$ insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id,
                                              start_at, end_at, price)
     values (pg_temp.id('t1'), pg_temp.id('a1'), 2, pg_temp.id('cut'), pg_temp.id('asha'),
             pg_temp.ts('10:15'), pg_temp.ts('10:45'), 0) $$,
  '23P01', null, 'overlapping time for a staff member, whoever writes it');
select throws_ok(
  $$ insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id,
                                              resource_id, start_at, end_at, price)
     values (pg_temp.id('t1'), pg_temp.id('a4'), 2, pg_temp.id('spa'), pg_temp.id('ravi'), pg_temp.id('room_a'),
             pg_temp.ts('16:15'), pg_temp.ts('16:45'), 0) $$,
  '23P01', null, 'and for a room');
update public.appointments set status = 'cancelled' where id = pg_temp.id('a1');
select is((select bool_or(is_active) from public.appointment_services where appointment_id = pg_temp.id('a1')),
  false, 'cancelling frees its time');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005401'); end $$;
select isnt(pg_temp.book(pg_temp.booking('main', '10:00', array['cut'], array['asha'])),
  null, 'so it can be booked again');
reset role;

-- ── Who books and who sees ─────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005403'); end $$;
select lives_ok(
  $$ select pg_temp.book(pg_temp.booking('main', '12:30', array['cut'], array['ravi'])) $$,
  'a branch manager books at their branch');
select throws_ok(
  $$ select pg_temp.book(pg_temp.booking('north', '12:30', array['cut'])) $$,
  '42501', null, 'not at another');
select is((select count(*)::int from public.appointments where branch_id = pg_temp.id('north')), 0,
  'nor see its appointments');
select is((select count(*)::int from public.appointment_services where staff_id = pg_temp.id('nina')), 0,
  'or their lines');
select ok((select count(*) from public.appointments where branch_id = pg_temp.id('main')) > 0,
  'they see their own branch''s');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005404'); end $$;
select lives_ok(
  $$ select pg_temp.book(pg_temp.booking('main', '13:30', array['cut'], array['ravi'])) $$,
  'staff book too (after Ravi''s 12:30 and its 10 minutes)');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005405'); end $$;
select throws_ok(
  $$ select pg_temp.book(pg_temp.booking('main', '15:00', array['cut'], array['ravi'])) $$,
  '42501', null, 'the accountant cannot book');
select ok((select count(*) from public.appointments where branch_id = pg_temp.id('north')) > 0,
  'but reads every branch''s appointments');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005402'); end $$;
select throws_ok(
  $$ select pg_temp.book(pg_temp.booking('main', '15:00', array['cut'])) $$,
  '42501', null, 'another business cannot book');
select is((select count(*)::int from public.appointments where tenant_id = pg_temp.id('t1')), 0,
  'nor see any');
select is((select count(*)::int from public.appointment_services where tenant_id = pg_temp.id('t1')), 0,
  'or their lines');
reset role;

select * from finish();
rollback;
