-- Task 7.10: reminder emails (migration 20261207160000_appointment_reminders).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(29);

-- A owns T1 (Indiranagar on Asia/Kolkata, and North) · M is Staff at North
-- only · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000005801', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000005802', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000005803', 'm@example.com', now());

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

-- An appointment written directly (any time): its services one after
-- another, 30 minutes each, with Asha.
create function pg_temp.place(p_name text, p_start timestamptz, p_customer text default 'priya',
                              p_services text[] default array['cut'], p_branch text default 'main')
returns void language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into ids values (p_name, v_id);
  insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at,
                                   created_by)
  values (v_id, pg_temp.id('t1'), pg_temp.id(p_branch), pg_temp.id(p_customer), pg_temp.id('asha'), p_start,
          p_start + cardinality(p_services) * interval '30 minutes', '00000000-0000-0000-0000-000000005801');
  insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id, start_at,
                                           end_at, price)
  select pg_temp.id('t1'), v_id, s.o, pg_temp.id(s.name), pg_temp.id('asha'),
         p_start + (s.o - 1) * interval '30 minutes', p_start + s.o * interval '30 minutes', 400
  from unnest(p_services) with ordinality as s (name, o);
end;
$$;

-- Moves it (and its lines) by p_by, as reschedule_appointment would.
create function pg_temp.move(p_name text, p_by interval) returns void language sql as $$
  update public.appointment_services set start_at = start_at + p_by, end_at = end_at + p_by
  where appointment_id = pg_temp.id(p_name);
  update public.appointments set start_at = start_at + p_by, end_at = end_at + p_by
  where id = pg_temp.id(p_name);
$$;

-- The version as it is now.
create function pg_temp.v(p_name text) returns integer language sql stable as $$
  select version from public.appointments where id = pg_temp.id(p_name)
$$;
grant execute on function pg_temp.v(text) to authenticated;

-- Changes its status (with the version as it is now).
create function pg_temp.status(p_name text, p_status text, p_reason text default null) returns void
language sql as $$
  select public.set_appointment_status(pg_temp.id(p_name),
    jsonb_strip_nulls(jsonb_build_object('status', p_status, 'version', pg_temp.v(p_name), 'reason', p_reason)))
$$;
grant execute on function pg_temp.status(text, text, text) to authenticated;

-- The reminder of an appointment queued now (scheduled), and its notification.
create function pg_temp.scheduled(p_name text) returns uuid language sql stable as $$
  select id from public.appointment_reminders where appointment_id = pg_temp.id(p_name) and status = 'scheduled'
$$;
create function pg_temp.notification(p_reminder uuid) returns uuid language sql stable as $$
  select notification_id from public.appointment_reminders where id = p_reminder
$$;

-- Sends (or fails) a reminder as the dispatcher does: due now, claimed, then done.
create function pg_temp.dispatch(p_reminder uuid, p_error text default null) returns void language plpgsql as $$
begin
  update public.notifications set send_at = now() - interval '1 minute' where id = pg_temp.notification(p_reminder);
  perform public.claim_notifications(100);
  if p_error is null then
    perform public.complete_notification(pg_temp.notification(p_reminder), 'msg-1');
  else
    perform public.fail_notification(pg_temp.notification(p_reminder), p_error, true);
  end if;
end;
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005801'); end $$;
insert into ids values ('t1', public.provision_tenant('remind-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005802'); end $$;
insert into ids values ('t2', public.provision_tenant('remind-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
update public.tenant_branches set name = 'Indiranagar', phone = '+918040000000', timezone = null
where id = pg_temp.id('main');
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code, is_active)
values (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH', true);

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f583', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005803', false, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f583', pg_temp.id('north'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000f583', r.id
from public.roles r where r.tenant_id = pg_temp.id('t1') and r.key = 'staff';

insert into ids values ('priya', gen_random_uuid()), ('ravi', gen_random_uuid()), ('cut', gen_random_uuid()),
  ('colour', gen_random_uuid()), ('asha', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name, email) values
  (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya', 'priya@example.com'),
  (pg_temp.id('ravi'), pg_temp.id('t1'), 'Ravi', null);
insert into public.services (id, tenant_id, name, duration_min, price) values
  (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 400),
  (pg_temp.id('colour'), pg_temp.id('t1'), 'Colour', 30, 400);
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha');

-- ── Privileges and defaults ────────────────────────────────────────────────
select table_privs_are('public', 'appointment_reminders', 'authenticated', array['SELECT'],
  'members only read reminders; the functions write them');
select table_privs_are('public', 'appointment_reminders', 'anon', array[]::text[], 'anon has nothing');
select function_privs_are('app_private', 'sync_appointment_reminders', array['uuid', 'uuid'], 'authenticated',
  array[]::text[], 'nobody calls the sync directly');
select is((app_private.default_booking_policy(pg_temp.id('t1'))).reminder_hours, 24,
  'the built-in rules email a reminder a day before (BOOKING_POLICY_DEFAULTS)');
select results_eq(
  $$ select subject from public.notification_templates
     where tenant_id is null and event_key = 'appointment.reminder' and channel = 'email' and locale = 'en' $$,
  $$ values ('Reminder: your appointment on {{date}} at {{time}}') $$,
  'the platform has an English reminder email');

-- ── Booked ─────────────────────────────────────────────────────────────────
-- Monday 7 January 2030, 10:00 in Kolkata, and the days after.
do $$ begin
  perform pg_temp.place('p1', '2030-01-07 04:30+00');
  perform pg_temp.place('p2', '2030-01-08 04:30+00', p_services => array['cut', 'colour']);
  perform pg_temp.place('p3', '2030-01-09 04:30+00', 'ravi');
  perform pg_temp.place('p4', now() + interval '2 hours');
end $$;
insert into ids select 'r1', pg_temp.scheduled('p1');

select results_eq(
  $$ select channel, hours_before, send_at, status, sent_at from public.appointment_reminders
     where appointment_id = pg_temp.id('p1') $$,
  $$ values ('email', 24, '2030-01-06 04:30+00'::timestamptz, 'scheduled', null::timestamptz) $$,
  'booked: a reminder a day before');
select results_eq(
  $$ select event_key, channel, recipient_email::text, recipient_user_id, send_at, status
     from public.notifications where id = pg_temp.notification(pg_temp.id('r1')) $$,
  $$ values ('appointment.reminder', 'email', 'priya@example.com', null::uuid,
             '2030-01-06 04:30+00'::timestamptz, 'queued') $$,
  'queued as an email to the customer, for then');
select is(
  (select payload from public.notifications where id = pg_temp.notification(pg_temp.id('r1'))),
  jsonb_build_object('appointment_id', pg_temp.id('p1'), 'customer_name', 'Priya',
    'date', 'Monday, 7 January 2030', 'time', '10:00 AM', 'services', 'Cut', 'branch_name', 'Indiranagar',
    'branch_phone', '+918040000000', 'contact', 'To change or cancel it, call us on +918040000000.'),
  'it says when (on the branch''s clock), where and what');
select is(
  (select payload ->> 'services' from public.notifications where id = pg_temp.notification(pg_temp.scheduled('p2'))),
  'Cut, Colour', 'every service, in order');
select is(
  (select count(*)::int from public.appointment_reminders where appointment_id in (pg_temp.id('p3'), pg_temp.id('p4'))),
  0, 'none without an email address, nor once the reminder time has passed');

-- ── Changes ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005801'); end $$;
do $$ begin perform pg_temp.status('p1', 'confirmed'); end $$;
reset role;
select is(array(select id from public.appointment_reminders where appointment_id = pg_temp.id('p1')),
  array[pg_temp.id('r1')], 'confirming it keeps its reminder');

do $$ begin perform pg_temp.move('p1', interval '2 hours'); end $$;
insert into ids select 'r1b', pg_temp.scheduled('p1');
select results_eq(
  $$ select r.status, n.status from public.appointment_reminders r
     join public.notifications n on n.id = r.notification_id where r.id = pg_temp.id('r1') $$,
  $$ values ('cancelled', 'cancelled') $$,
  'moving it cancels the reminder queued for the old time');
select results_eq(
  $$ select detail from public.notification_logs
     where notification_id = pg_temp.notification(pg_temp.id('r1')) and status = 'cancelled' $$,
  $$ values ('the appointment changed') $$,
  'and logs why');
select results_eq(
  $$ select r.send_at, r.hours_before, n.payload ->> 'date', n.payload ->> 'time' from public.appointment_reminders r
     join public.notifications n on n.id = r.notification_id where r.id = pg_temp.id('r1b') $$,
  $$ values ('2030-01-06 06:30+00'::timestamptz, 24, 'Monday, 7 January 2030', '12:00 PM') $$,
  'and queues one for the new time');

update public.customers set email = 'priya.new@example.com' where id = pg_temp.id('priya');
select is(
  array(select n.recipient_email::text from public.appointment_reminders r
        join public.notifications n on n.id = r.notification_id
        where r.appointment_id in (pg_temp.id('p1'), pg_temp.id('p2')) and r.status = 'scheduled'
        order by r.send_at),
  array['priya.new@example.com', 'priya.new@example.com'],
  'a new email address moves her upcoming reminders to it');
select is((select status from public.appointment_reminders where id = pg_temp.id('r1b')), 'cancelled',
  'cancelling the ones to the old address');

update public.customers set email = 'ravi@example.com' where id = pg_temp.id('ravi');
select is(
  (select count(*)::int from public.appointment_reminders where appointment_id = pg_temp.id('p3') and status = 'scheduled'),
  1, 'a customer given an email address gets reminders');
update public.customers set deleted_at = now() where id = pg_temp.id('ravi');
select is(
  (select count(*)::int from public.appointment_reminders where appointment_id = pg_temp.id('p3') and status = 'scheduled'),
  0, 'and none once deleted');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005801'); end $$;
do $$ begin perform pg_temp.status('p2', 'cancelled', 'Unwell'); end $$;
reset role;
select is(
  (select count(*)::int from public.appointment_reminders where appointment_id = pg_temp.id('p2') and status = 'scheduled'),
  0, 'cancelling the appointment cancels its reminder');

-- ── Sent, or not ───────────────────────────────────────────────────────────
insert into ids select 'r1c', pg_temp.scheduled('p1');
do $$ begin perform pg_temp.dispatch(pg_temp.id('r1c')); end $$;
select results_eq(
  $$ select status, sent_at is not null from public.appointment_reminders where id = pg_temp.id('r1c') $$,
  $$ values ('sent', true) $$,
  'a reminder the dispatcher sent is marked sent');

do $$ begin perform pg_temp.move('p1', interval '1 hour'); end $$;
select is((select status from public.appointment_reminders where id = pg_temp.id('r1c')), 'sent',
  'and stays sent when the appointment moves afterwards');
insert into ids select 'r1d', pg_temp.scheduled('p1');
select is((select send_at from public.appointment_reminders where id = pg_temp.id('r1d')),
  '2030-01-06 07:30+00'::timestamptz, 'while the new time gets its own');

do $$ begin perform pg_temp.dispatch(pg_temp.id('r1d'), 'address bounced'); end $$;
select is((select status from public.appointment_reminders where id = pg_temp.id('r1d')), 'failed',
  'a reminder that can''t be sent is marked failed');

-- ── The reminder time ──────────────────────────────────────────────────────
-- North gets its own rules (a day before, from the business's); then the
-- business's reminder moves to 2 hours before.
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005801'); end $$;
do $$ begin perform public.set_booking_policy(pg_temp.id('t1'), '{"max_reschedules": 1}', pg_temp.id('north')); end $$;
reset role;
do $$ begin perform pg_temp.place('pn', '2030-01-10 04:30+00', p_branch => 'north'); end $$;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005801'); end $$;
do $$ begin perform public.set_booking_policy(pg_temp.id('t1'), '{"reminder_hours": 2}'); end $$;
reset role;
select results_eq(
  $$ select appointment_id, hours_before, send_at from public.appointment_reminders
     where status = 'scheduled' and appointment_id in (pg_temp.id('p1'), pg_temp.id('pn')) order by send_at $$,
  $$ values (pg_temp.id('p1'), 2, '2030-01-07 05:30+00'::timestamptz),
            (pg_temp.id('pn'), 24, '2030-01-09 04:30+00'::timestamptz) $$,
  'a new reminder time moves the reminders where it is in force, not at a branch with its own rules');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005801'); end $$;
do $$ begin perform public.clear_booking_policy(pg_temp.id('t1'), pg_temp.id('north')); end $$;
reset role;
select results_eq(
  $$ select hours_before, send_at from public.appointment_reminders
     where appointment_id = pg_temp.id('pn') and status = 'scheduled' $$,
  $$ values (2, '2030-01-10 02:30+00'::timestamptz) $$,
  'a branch back on the business''s rules gets its reminder time');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005801'); end $$;
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"reminder_hours": 169}') $$,
  '22023', 'reminder_hours: use a whole number from 0 to 168', 'at most a week before');
do $$ begin perform public.set_booking_policy(pg_temp.id('t1'), '{"reminder_hours": 0}'); end $$;
reset role;
select is(
  (select count(*)::int from public.appointment_reminders where tenant_id = pg_temp.id('t1') and status = 'scheduled'),
  0, 'reminders off: every queued one is cancelled');

-- ── Who sees them ──────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005803'); end $$;
select is(array(select distinct appointment_id from public.appointment_reminders), array[pg_temp.id('pn')],
  'staff see the reminders of the appointments they see');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005802'); end $$;
select is((select count(*)::int from public.appointment_reminders), 0, 'another business sees none');
reset role;

select * from finish();
rollback;
