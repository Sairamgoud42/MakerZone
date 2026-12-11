-- Task 7.11: the public booking portal, server side (migration 20261210090000_booking_portal).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(57);

-- A owns T1 (Main, on Asia/Kolkata) · M manages Main · S is Staff at Main ·
-- C is the Accountant (every branch) · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000006501', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000006502', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000006503', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000006504', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000006505', 'c@example.com', now());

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

-- The day booked: a Monday one to two weeks ahead, inside the online window.
create function pg_temp.day() returns date language sql stable as $$
  select date_trunc('week', (now() at time zone 'Asia/Kolkata') + interval '14 days')::date
$$;
-- A booking request for that day at Main ("HH:MI").
create function pg_temp.req(p_time text, p_name text, p_phone text, p_email text default null,
                            p_key text default null, p_service text default 'cut')
returns jsonb language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'branch_id', pg_temp.id('main'), 'service_id', pg_temp.id(p_service),
    'start_at', to_char(pg_temp.day(), 'YYYY-MM-DD') || 'T' || p_time || ':00+05:30',
    'name', p_name, 'phone', p_phone, 'email', p_email, 'idempotency_key', p_key))
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006501'); end $$;
insert into ids values ('t1', public.provision_tenant('portal-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006502'); end $$;
insert into ids values ('t2', public.provision_tenant('portal-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids select 'theirs', id from public.tenant_branches where tenant_id = pg_temp.id('t2') and is_default;
update public.tenant_branches set timezone = null, phone = '+918000000000' where tenant_id = pg_temp.id('t1');
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f653', pg_temp.id('t1'), '00000000-0000-0000-0000-000000006503', false, now()),
  ('00000000-0000-0000-0000-00000000f654', pg_temp.id('t1'), '00000000-0000-0000-0000-000000006504', false, now()),
  ('00000000-0000-0000-0000-00000000f655', pg_temp.id('t1'), '00000000-0000-0000-0000-000000006505', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f653', pg_temp.id('main')),
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f654', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f653'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000f654'::uuid, 'staff'),
             ('00000000-0000-0000-0000-00000000f655'::uuid, 'accountant')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

-- Cut (30 minutes, online) and Consult (desk only); Asha does both, every day 09:00–18:00.
insert into ids values ('cut', gen_random_uuid()), ('consult', gen_random_uuid()), ('asha', gen_random_uuid()),
  ('priya', gen_random_uuid());
insert into public.services (id, tenant_id, name, duration_min, price, is_online_bookable) values
  (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 400, true),
  (pg_temp.id('consult'), pg_temp.id('t1'), 'Consult', 30, 0, false);
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha');
insert into public.staff_branches (tenant_id, staff_id, branch_id)
values (pg_temp.id('t1'), pg_temp.id('asha'), pg_temp.id('main'));
insert into public.staff_services (tenant_id, staff_id, service_id) values
  (pg_temp.id('t1'), pg_temp.id('asha'), pg_temp.id('cut')),
  (pg_temp.id('t1'), pg_temp.id('asha'), pg_temp.id('consult'));
insert into public.staff_availability (tenant_id, staff_id, branch_id, weekday, start_time, end_time)
select pg_temp.id('t1'), pg_temp.id('asha'), pg_temp.id('main'), d, '09:00', '18:00'
from generate_series(0, 6) d;
insert into public.customers (id, tenant_id, full_name, phone_e164, email) values
  (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya', '+919800000002', 'priya@example.com');

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'portal_business', array['uuid'], 'anon', array[]::text[],
  'anon cannot read the offer directly (only through the app)');
select function_privs_are('public', 'portal_business', array['uuid'], 'authenticated', array[]::text[],
  'nor can members');
select function_privs_are('public', 'portal_slots', array['uuid', 'uuid', 'uuid', 'date', 'uuid'], 'anon',
  array[]::text[], 'anon cannot read free times directly');
select function_privs_are('public', 'portal_slots', array['uuid', 'uuid', 'uuid', 'date', 'uuid'],
  'authenticated', array[]::text[], 'nor can members');
select function_privs_are('public', 'portal_book', array['uuid', 'jsonb', 'inet'], 'anon', array[]::text[],
  'anon cannot book around the CAPTCHA and rate limits');
select function_privs_are('public', 'portal_book', array['uuid', 'jsonb', 'inet'], 'authenticated',
  array[]::text[], 'nor can members');
select function_privs_are('public', 'portal_book', array['uuid', 'jsonb', 'inet'], 'service_role',
  array['EXECUTE'], 'the app books with the service role');
select function_privs_are('public', 'take_rate_limits', array['jsonb'], 'anon', array[]::text[],
  'anon cannot touch the rate limits');
select function_privs_are('public', 'take_rate_limits', array['jsonb'], 'authenticated', array[]::text[],
  'nor can members');

-- ── Off until the business turns it on ─────────────────────────────────────
select is((app_private.default_booking_policy(pg_temp.id('t1'))).online_booking, false,
  'the built-in rules have online booking off');
select is(public.portal_business(pg_temp.id('t1')) -> 'branches', '[]'::jsonb,
  'nothing to book while it is off');
select throws_ok(
  $$ select public.portal_slots(pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('cut'), pg_temp.day()) $$,
  'P0002', 'online booking is not available here', 'no free times while it is off');
select throws_ok(
  $$ select public.portal_book(pg_temp.id('t1'), pg_temp.req('10:00', 'Ravi', '+919800000001')) $$,
  'P0002', 'online booking is not available at this branch', 'and no booking');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006501'); end $$;
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"online_booking": "yes"}') $$,
  '22023', 'online_booking: use true or false', 'online_booking takes true or false');
select lives_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"online_booking": true}') $$,
  'the owner turns online booking on for the business');
reset role;
select results_eq(
  $$ select online_booking, reminder_hours, version from public.booking_policies
     where tenant_id = pg_temp.id('t1') and branch_id is null and superseded_at is null $$,
  $$ values (true, 24, 1) $$,
  'a new version with online booking on, the other rules kept');
select is(
  (select (changes -> 'after' ->> 'online_booking') || '/' || (changes -> 'before' ->> 'online_booking')
   from audit.logs where tenant_id = pg_temp.id('t1') and action = 'booking_policy.changed'),
  'true/false', 'the change is audited, before and after');

-- ── What the portal offers ─────────────────────────────────────────────────
select is(public.portal_business(pg_temp.id('t1')) ->> 'name', 'One', 'the portal is open');
select is(
  (select jsonb_path_query_array(public.portal_business(pg_temp.id('t1')), '$.branches[*].name')),
  '["Main"]'::jsonb, 'the branch with online booking on');
select is(
  (select jsonb_path_query_array(public.portal_business(pg_temp.id('t1')), '$.branches[0].services[*].name')),
  '["Cut"]'::jsonb, 'online-bookable services only');
select is(
  public.portal_business(pg_temp.id('t1')) #> '{branches,0,services,0,staff}',
  jsonb_build_array(jsonb_build_object('id', pg_temp.id('asha'), 'name', 'Asha')),
  'with who can be chosen');
select is(public.portal_business(pg_temp.id('t2')) -> 'branches', '[]'::jsonb,
  'another business has not turned it on');

-- A branch's own rules can turn it off there.
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006501'); end $$;
do $$ begin
  perform public.set_booking_policy(pg_temp.id('t1'), '{"online_booking": false}', pg_temp.id('main'));
end $$;
reset role;
select is(public.portal_business(pg_temp.id('t1')) -> 'branches', '[]'::jsonb,
  'Main with its own rules (off): nothing to book');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006501'); end $$;
do $$ begin perform public.clear_booking_policy(pg_temp.id('t1'), pg_temp.id('main')); end $$;
reset role;

-- ── Free times ─────────────────────────────────────────────────────────────
select is(
  jsonb_array_length(public.portal_slots(pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('cut'), pg_temp.day())),
  35, 'every 15 minutes from 09:00 to 17:30');
select is(
  public.portal_slots(pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('cut'), pg_temp.day()) -> 0 ->> 'local_start',
  to_char(pg_temp.day(), 'YYYY-MM-DD') || 'T09:00:00', 'as wall-clock times at the branch');
select throws_ok(
  $$ select public.portal_slots(pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('consult'), pg_temp.day()) $$,
  'P0002', 'service not found', 'not for a service booked at the desk only');
select throws_ok(
  $$ select public.portal_slots(pg_temp.id('t1'), pg_temp.id('theirs'), pg_temp.id('cut'), pg_temp.day()) $$,
  'P0002', 'online booking is not available here', 'not at another business''s branch');

-- ── Booking ────────────────────────────────────────────────────────────────
insert into ids select 'b1', (public.portal_book(pg_temp.id('t1'),
  pg_temp.req('10:00', '  Ravi   Kumar ', '+919800000001', 'Ravi@Example.com', 'key-0001'), '203.0.113.7') ->> 'id')::uuid;
select results_eq(
  $$ select a.status, a.source, a.created_by, a.primary_staff_id, a.start_at, a.notes
     from public.appointments a where a.id = pg_temp.id('b1') $$,
  $$ values ('booked', 'online', null::uuid, pg_temp.id('asha'),
             (pg_temp.day() + time '10:00') at time zone 'Asia/Kolkata', null::text) $$,
  'booked online with Asha at 10:00, waiting for the business to confirm');
select results_eq(
  $$ select c.full_name, c.phone_e164, c.email::text, c.source, c.created_by
     from public.customers c join public.appointments a on a.customer_id = c.id where a.id = pg_temp.id('b1') $$,
  $$ values ('Ravi Kumar', '+919800000001', 'ravi@example.com', 'booking', null::uuid) $$,
  'a new customer from the booking (name tidied, email lower-cased)');
select is(
  (select count(*)::int from public.appointment_services where appointment_id = pg_temp.id('b1')), 1,
  'one service');
select results_eq(
  $$ select actor_type, actor_id, host(ip) from audit.logs
     where tenant_id = pg_temp.id('t1') and action = 'appointment.created' and entity_id = pg_temp.id('b1')::text $$,
  $$ values ('system', null::uuid, '203.0.113.7') $$,
  'audited as the system, with the customer''s IP');
select is(
  (select count(*)::int from audit.logs where tenant_id = pg_temp.id('t1') and action = 'customer.created'),
  1, 'and the new customer');
select results_eq(
  $$ select recipient_email::text, payload ->> 'customer_name', payload ->> 'time', payload ->> 'services'
     from public.notifications where tenant_id = pg_temp.id('t1') and event_key = 'booking.received' $$,
  $$ values ('ravi@example.com', 'Ravi Kumar', '10:00 AM', 'Cut') $$,
  'the customer is emailed that the request is in');
select results_eq(
  $$ select n.recipient_user_id from public.notifications n
     where n.tenant_id = pg_temp.id('t1') and n.event_key = 'booking.online' and n.channel = 'in_app'
     order by n.recipient_user_id $$,
  $$ values ('00000000-0000-0000-0000-000000006501'::uuid), ('00000000-0000-0000-0000-000000006503'::uuid),
            ('00000000-0000-0000-0000-000000006504'::uuid) $$,
  'everyone who can confirm it at Main is told in the app (not the accountant)');
select is(
  (select payload ->> 'link' from public.notifications
   where tenant_id = pg_temp.id('t1') and event_key = 'booking.online' limit 1),
  '/calendar?branchId=' || pg_temp.id('main') || '&date=' || to_char(pg_temp.day(), 'YYYY-MM-DD'),
  'linking to that day in the calendar');
select is(
  (select count(*)::int from public.appointment_reminders where appointment_id = pg_temp.id('b1')), 1,
  'a reminder is scheduled as for any booking');

select is(
  public.portal_book(pg_temp.id('t1'), pg_temp.req('10:00', 'Ravi Kumar', '+919800000001', null, 'key-0001')) ->> 'id',
  pg_temp.id('b1')::text, 'the same request again returns the same booking');
select is((select count(*)::int from public.appointments where tenant_id = pg_temp.id('t1')), 1,
  'and books nothing more');
select is(
  jsonb_array_length(public.portal_slots(pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('cut'), pg_temp.day())),
  32, '09:45, 10:00 and 10:15 are no longer offered');
select throws_ok(
  $$ select public.portal_book(pg_temp.id('t1'), pg_temp.req('10:00', 'Anu', '+919800000009')) $$,
  'MZ022', 'that time is no longer available', 'a taken time is refused');
select throws_ok(
  $$ select public.portal_book(pg_temp.id('t1'), pg_temp.req('11:07', 'Anu', '+919800000009')) $$,
  'MZ022', 'that time is no longer available', 'so is a time off the grid');
select throws_ok(
  $$ select public.portal_book(pg_temp.id('t1'), pg_temp.req('11:00', 'Anu', '+919800000009', null, null, 'consult')) $$,
  '22023', 'choose a service', 'and a service booked at the desk only');

-- A customer the business knows, by phone number: kept as they are.
insert into ids select 'b2', (public.portal_book(pg_temp.id('t1'),
  pg_temp.req('11:00', 'P. Sharma', '+919800000002', 'p.sharma@example.com')) ->> 'id')::uuid;
select results_eq(
  $$ select a.customer_id, a.notes from public.appointments a where a.id = pg_temp.id('b2') $$,
  $$ values (pg_temp.id('priya'), 'Booked online as P. Sharma (p.sharma@example.com).') $$,
  'booked for the customer with that phone number; what was typed goes into the notes');
select results_eq(
  $$ select full_name, email::text from public.customers where id = pg_temp.id('priya') $$,
  $$ values ('Priya', 'priya@example.com') $$, 'the customer record is not changed');

-- A new customer whose email address another customer has: created without it.
insert into ids select 'b3', (public.portal_book(pg_temp.id('t1'),
  pg_temp.req('12:00', 'Someone', '+919800000003', 'PRIYA@example.com')) ->> 'id')::uuid;
select results_eq(
  $$ select c.full_name, c.email::text from public.customers c
     join public.appointments a on a.customer_id = c.id where a.id = pg_temp.id('b3') $$,
  $$ values ('Someone', null::text) $$, 'a new customer, without the email address already in use');

select throws_ok(
  $$ select public.portal_book(pg_temp.id('t1'), pg_temp.req('13:00', 'Anu', '98000 00009')) $$,
  '22023', 'phone: enter a phone number with its country code', 'the phone number must be E.164');
select throws_ok(
  $$ select public.portal_book(pg_temp.id('t1'), pg_temp.req('13:00', 'Anu', '+919800000009') || '{"customer_id": null}') $$,
  '22023', 'unknown field: customer_id', 'unknown fields are refused');

-- ── Closed with the business's access ──────────────────────────────────────
update public.tenant_modules set is_enabled = false
where tenant_id = pg_temp.id('t1') and module_key = 'appointments';
select is(public.portal_business(pg_temp.id('t1')), null, 'closed when the appointments module is off');
select throws_ok(
  $$ select public.portal_book(pg_temp.id('t1'), pg_temp.req('13:00', 'Anu', '+919800000009')) $$,
  'P0002', 'online booking is not available here', 'no booking then');
update public.tenant_modules set is_enabled = true
where tenant_id = pg_temp.id('t1') and module_key = 'appointments';

update public.subscriptions set trial_ends_at = now() - interval '1 day' where tenant_id = pg_temp.id('t1');
select is(public.portal_business(pg_temp.id('t1')), null, 'closed when the trial has ended');
update public.subscriptions set trial_ends_at = now() + interval '14 days' where tenant_id = pg_temp.id('t1');
select isnt(public.portal_business(pg_temp.id('t1')), null, 'open again');

-- ── Rate limits ────────────────────────────────────────────────────────────
select is(public.take_rate_limits('[{"bucket": "test.ip", "key": "10.0.0.1", "window_seconds": 60, "max": 2}]'), 0,
  'the first request is within the limit');
select is(public.take_rate_limits('[{"bucket": "test.ip", "key": "10.0.0.1", "window_seconds": 60, "max": 2}]'), 0,
  'so is the second');
select cmp_ok(
  public.take_rate_limits('[{"bucket": "test.ip", "key": "10.0.0.1", "window_seconds": 60, "max": 2}]'),
  '>', 0, 'the third waits for the next window');
select is(public.take_rate_limits('[{"bucket": "test.ip", "key": "10.0.0.2", "window_seconds": 60, "max": 2}]'), 0,
  'each key has its own count');
select results_eq(
  $$ select count(*)::int, bool_and(key_hash = extensions.digest('10.0.0.1', 'sha256'))
     from app_private.rate_limit_hits where bucket = 'test.ip' and hits = 3 $$,
  $$ values (1, true) $$, 'keys are stored hashed');
select throws_ok(
  $$ select public.take_rate_limits('[{"bucket": "Test", "key": "x", "window_seconds": 60, "max": 1}]') $$,
  '22023', 'bucket: 1 to 50 lower-case letters, digits, dots, dashes or underscores', 'buckets are checked');

select * from finish();
rollback;
