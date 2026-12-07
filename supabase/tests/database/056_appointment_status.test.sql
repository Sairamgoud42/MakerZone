-- Task 7.8: status changes, status history and the booking rules' cut-offs
-- (migration 20261207140000_appointment_status).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(49);

-- A (Anita) owns T1 (Main, on Asia/Kolkata) · S is Staff at Main, linked to
-- Asha's staff profile · C is the Accountant · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000005601', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000005602', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000005604', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000005605', 'c@example.com', now());
insert into public.profiles (user_id, full_name) values ('00000000-0000-0000-0000-000000005601', 'Anita')
on conflict (user_id) do update set full_name = excluded.full_name;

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

-- A Monday one to two weeks ahead, and a time that day at Main as sent.
create function pg_temp.day() returns date language sql stable as $$
  select date_trunc('week', (now() at time zone 'Asia/Kolkata') + interval '14 days')::date
$$;
grant execute on function pg_temp.day() to authenticated;

-- Books Priya for a cut at p_time that Monday with p_staff.
create function pg_temp.book(p_time text, p_staff text) returns uuid language sql as $$
  select public.create_appointment(pg_temp.id('t1'), jsonb_build_object(
    'branch_id', pg_temp.id('main'),
    'customer_id', pg_temp.id('priya'),
    'start_at', to_char(pg_temp.day(), 'YYYY-MM-DD') || 'T' || p_time || ':00+05:30',
    'services', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut'),
                                                     'staff_id', pg_temp.id(p_staff)))))
$$;
grant execute on function pg_temp.book(text, text) to authenticated;

-- An appointment at any time (in the past too), written directly: a 30-minute cut.
create function pg_temp.place(p_name text, p_staff text, p_start timestamptz) returns void language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into ids values (p_name, v_id);
  insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at,
                                   created_by)
  values (v_id, pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('priya'), pg_temp.id(p_staff), p_start,
          p_start + interval '30 minutes', '00000000-0000-0000-0000-000000005601');
  insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id, start_at,
                                           end_at, blocked_start, blocked_end, price)
  values (pg_temp.id('t1'), v_id, 1, pg_temp.id('cut'), pg_temp.id(p_staff), p_start, p_start + interval '30 minutes',
          p_start, p_start + interval '30 minutes', 400);
end;
$$;

-- The version as it is now.
create function pg_temp.v(p_name text) returns integer language sql stable as $$
  select version from public.appointments where id = pg_temp.id(p_name)
$$;
grant execute on function pg_temp.v(text) to authenticated;

-- Changes the status (with the version as it is now unless one is given).
create function pg_temp.status(p_name text, p_status text, p_reason text default null, p_version int default null)
returns void language sql as $$
  select public.set_appointment_status(pg_temp.id(p_name), jsonb_strip_nulls(jsonb_build_object(
    'status', p_status, 'version', coalesce(p_version, pg_temp.v(p_name)), 'reason', p_reason)))
$$;
grant execute on function pg_temp.status(text, text, text, int) to authenticated;

-- Whether its time is held (its lines are active).
create function pg_temp.holds(p_name text) returns boolean language sql stable as $$
  select bool_and(is_active) from public.appointment_services where appointment_id = pg_temp.id(p_name)
$$;
grant execute on function pg_temp.holds(text) to authenticated;

-- Its last history entry.
create function pg_temp.last(p_name text) returns public.appointment_status_history language sql stable as $$
  select * from public.appointment_status_history where appointment_id = pg_temp.id(p_name)
  order by changed_at desc, id desc limit 1
$$;
grant execute on function pg_temp.last(text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005601'); end $$;
insert into ids values ('t1', public.provision_tenant('status-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005602'); end $$;
insert into ids values ('t2', public.provision_tenant('status-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
update public.tenant_branches set timezone = null where tenant_id = pg_temp.id('t1');
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f564', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005604', false, now()),
  ('00000000-0000-0000-0000-00000000f565', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005605', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f564', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f564'::uuid, 'staff'),
             ('00000000-0000-0000-0000-00000000f565'::uuid, 'accountant')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

insert into ids values ('priya', gen_random_uuid()), ('cut', gen_random_uuid()),
  ('asha', gen_random_uuid()), ('ravi', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name) values (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya');
insert into public.services (id, tenant_id, name, duration_min, price) values
  (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 400);
-- Asha is S's staff profile.
insert into public.staff (id, tenant_id, display_name, tenant_user_id) values
  (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha', '00000000-0000-0000-0000-00000000f564'),
  (pg_temp.id('ravi'), pg_temp.id('t1'), 'Ravi', null);
insert into public.staff_branches (tenant_id, staff_id, branch_id)
select pg_temp.id('t1'), pg_temp.id(v.staff), pg_temp.id('main') from (values ('asha'), ('ravi')) as v (staff);
insert into public.staff_services (tenant_id, staff_id, service_id)
select pg_temp.id('t1'), pg_temp.id(v.staff), pg_temp.id('cut') from (values ('asha'), ('ravi')) as v (staff);
insert into public.staff_availability (tenant_id, staff_id, branch_id, weekday, start_time, end_time)
select pg_temp.id('t1'), pg_temp.id(v.staff), pg_temp.id('main'), 1, '09:00', '18:00'
from (values ('asha'), ('ravi')) as v (staff);

-- Today's: Ravi an hour ago, Asha two hours ago, Ravi four hours ago, Asha in two hours.
do $$ begin perform pg_temp.place('p1', 'ravi', now() - interval '1 hour'); end $$;
do $$ begin perform pg_temp.place('p2', 'asha', now() - interval '2 hours'); end $$;
do $$ begin perform pg_temp.place('p4', 'ravi', now() - interval '4 hours'); end $$;
do $$ begin perform pg_temp.place('p6', 'asha', now() + interval '2 hours'); end $$;

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'set_appointment_status', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot change a status');
select table_privs_are('public', 'appointment_status_history', 'authenticated', array['SELECT'],
  'members read the history; only the functions write it');

-- ── Moving along ───────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005601'); end $$;
insert into ids select 'f1', pg_temp.book('10:00', 'asha');
insert into ids select 'f2', pg_temp.book('10:00', 'ravi');
insert into ids select 'f3', pg_temp.book('11:00', 'ravi');

select results_eq(
  $$ select from_status, to_status, changed_by_name, late from public.appointment_status_history
     where appointment_id = pg_temp.id('f1') $$,
  $$ values (null::text, 'booked', 'Anita', false) $$,
  'the booking is the first entry, by who booked it');
select lives_ok($$ select pg_temp.status('f1', 'confirmed') $$, 'the owner confirms it');
select results_eq($$ select status, version from public.appointments where id = pg_temp.id('f1') $$,
  $$ values ('confirmed', 2) $$, 'confirmed, with a new version');
select throws_ok($$ select pg_temp.status('f1', 'confirmed', null, 1) $$,
  'MZ023', 'this appointment was changed meanwhile; reload it', 'a stale version is refused');
select lives_ok($$ select pg_temp.status('f1', 'confirmed') $$, 'confirming it again changes nothing');
select is((select count(*)::int from public.appointment_status_history where appointment_id = pg_temp.id('f1')), 2,
  'and adds no entry');
select throws_ok($$ select pg_temp.status('f2', 'checked_in') $$,
  'MZ025', 'that can be done from the day of the appointment', 'no checking in before the day');
select throws_ok($$ select pg_temp.status('f2', 'no_show') $$,
  'MZ025', 'it can be marked a no-show once its start time has passed', 'nor a no-show before the start');

-- ── What is sent ───────────────────────────────────────────────────────────
select throws_ok($$ select pg_temp.status('f2', 'booked') $$,
  '22023', 'status: choose confirmed, checked_in, in_progress, completed, cancelled or no_show',
  'not back to booked');
select throws_ok(
  $$ select public.set_appointment_status(pg_temp.id('f2'),
       jsonb_build_object('status', 'cancelled', 'version', 1, 'reason', 5)) $$,
  '22023', 'reason: write it as text', 'a reason is text');
select throws_ok($$ select pg_temp.status('f2', 'cancelled', repeat('x', 501)) $$,
  '22023', 'reason: keep it to 500 characters', 'of at most 500 characters');
select throws_ok(
  $$ select public.set_appointment_status(pg_temp.id('f2'),
       jsonb_build_object('status', 'cancelled', 'version', 1, 'note', 'x')) $$,
  '22023', 'unknown field: note', 'nothing else is accepted');
select throws_ok(
  $$ select public.set_appointment_status(gen_random_uuid(), jsonb_build_object('status', 'cancelled', 'version', 1)) $$,
  'P0002', 'appointment not found', 'an unknown appointment');

-- ── Cancelling ─────────────────────────────────────────────────────────────
select lives_ok($$ select pg_temp.status('f1', 'cancelled', '  Unwell ') $$, 'the owner cancels it, saying why');
select results_eq(
  $$ select status, cancelled_reason, version from public.appointments where id = pg_temp.id('f1') $$,
  $$ values ('cancelled', 'Unwell', 3) $$, 'it is cancelled, with the reason');
select is(pg_temp.holds('f1'), false, 'and its time is free');
select results_eq(
  $$ select from_status, to_status, changed_by_name, reason, late from pg_temp.last('f1') $$,
  $$ values ('confirmed', 'cancelled', 'Anita', 'Unwell', false) $$,
  'the history keeps who and why; a week or more ahead is not late');
select throws_ok($$ select pg_temp.status('f1', 'completed') $$,
  'MZ025', 'this appointment is cancelled, so it can''t be completed', 'cancelled is final');

select lives_ok($$ select pg_temp.status('p6', 'cancelled') $$, 'cancelling two hours before');
select is((pg_temp.last('p6')).late, true, 'is late under the built-in rules (24 hours)');

-- ── Today ──────────────────────────────────────────────────────────────────
select lives_ok($$ select pg_temp.status('p1', 'checked_in') $$, 'today''s customer is checked in');
select lives_ok($$ select pg_temp.status('p1', 'in_progress') $$, 'started');
select lives_ok($$ select pg_temp.status('p1', 'completed') $$, 'and completed');
select is(
  (select array_agg(to_status order by changed_at) from public.appointment_status_history
   where appointment_id = pg_temp.id('p1')),
  array['booked', 'checked_in', 'in_progress', 'completed'], 'each step is in the history, in order');
select throws_ok($$ select pg_temp.status('p1', 'cancelled') $$,
  'MZ025', 'this appointment is completed, so it can''t be cancelled', 'completed is final');

select lives_ok($$ select pg_temp.status('p2', 'no_show') $$, 'a customer who didn''t come is a no-show');
select is(pg_temp.holds('p2'), false, 'which frees the time');
select lives_ok($$ select pg_temp.status('p2', 'checked_in') $$, 'checked in after all when they turn up');
select is(pg_temp.holds('p2'), true, 'taking the time again');

select lives_ok($$ select pg_temp.status('p4', 'no_show') $$, 'Ravi''s 4-hours-ago is a no-show');
reset role;
do $$ begin perform pg_temp.place('p5', 'ravi', now() - interval '4 hours'); end $$;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005601'); end $$;
select throws_ok($$ select pg_temp.status('p4', 'checked_in') $$,
  '23P01', null, 'but not once someone else has the time');

-- ── The booking rules ──────────────────────────────────────────────────────
select lives_ok($$ select public.reschedule_appointment(pg_temp.id('f3'), jsonb_build_object(
    'start_at', to_char(pg_temp.day(), 'YYYY-MM-DD') || 'T12:00:00+05:30', 'version', pg_temp.v('f3'))) $$,
  'f3 is moved');
reset role;

select is(
  app_private.late_change_rules((select a from public.appointments a where a.id = pg_temp.id('f2')), 'cancel'),
  array[]::text[], 'a week or more ahead, nothing is late under the built-in rules');
select is(
  app_private.late_change_rules((select a from public.appointments a where a.id = pg_temp.id('f2')), 'cancel',
    (select start_at - interval '23 hours' from public.appointments where id = pg_temp.id('f2'))),
  array['cancel_cutoff'], 'cancelling 23 hours before is late');
select throws_ok(
  $$ select app_private.late_change_rules((select a from public.appointments a where a.id = pg_temp.id('f2')),
       'delete') $$,
  '22023', 'unknown change: delete', 'only cancelling and moving have rules');

-- f3 was booked under rules of 30 days' notice and no moves.
insert into ids values ('strict', gen_random_uuid());
insert into public.booking_policies (id, tenant_id, branch_id, version, min_advance_min, max_advance_days,
  cancel_cutoff_hours, reschedule_cutoff_hours, max_reschedules, slot_interval_min, superseded_at)
values (pg_temp.id('strict'), pg_temp.id('t1'), null, 1, 60, 60, 720, 720, 0, 15, now());
update public.appointments set booking_policy_id = pg_temp.id('strict') where id = pg_temp.id('f2');
select is(
  app_private.late_change_rules((select a from public.appointments a where a.id = pg_temp.id('f2')), 'reschedule'),
  array['reschedule_cutoff', 'max_reschedules'], 'the rules it was booked under count');

update public.appointments set booking_policy_id = pg_temp.id('strict') where id = pg_temp.id('f3');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005601'); end $$;
select lives_ok($$ select public.reschedule_appointment(pg_temp.id('f3'), jsonb_build_object(
    'start_at', to_char(pg_temp.day(), 'YYYY-MM-DD') || 'T13:00:00+05:30', 'version', pg_temp.v('f3'))) $$,
  'the desk still moves it');
select lives_ok($$ select pg_temp.status('f3', 'cancelled') $$, 'and cancels it');
select is((pg_temp.last('f3')).late, true, 'the cancellation is late under those rules');
reset role;

-- (Both in this one transaction, so ordered by what they say, not when.)
select is(
  (select array_agg(coalesce(changes -> 'late', '[]') order by coalesce(changes -> 'late', '[]')) from audit.logs
   where action = 'appointment.rescheduled' and entity_id = pg_temp.id('f3')::text),
  array['[]', '["reschedule_cutoff", "max_reschedules"]']::jsonb[],
  'a move past the rules is audited as late; one within them is not');
select is(
  (select count(*)::int from audit.logs
   where action = 'appointment.status_changed' and entity_id = pg_temp.id('p6')::text
     and changes ->> 'to' = 'cancelled' and changes ->> 'late' = 'true'),
  1, 'status changes are audited, a late one as late');

-- ── Who ────────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005604'); end $$;
select lives_ok($$ select pg_temp.status('f2', 'confirmed') $$, 'staff change statuses too');
reset role;
select is((pg_temp.last('f2')).changed_by_name, 'Asha', 'named by their staff profile');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005605'); end $$;
select throws_ok($$ select pg_temp.status('f2', 'cancelled') $$, '42501', null, 'the accountant cannot');
select ok((select count(*) from public.appointment_status_history where appointment_id = pg_temp.id('f2')) = 2,
  'but reads the history');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005602'); end $$;
select throws_ok($$ select pg_temp.status('f2', 'cancelled', null, 2) $$, '42501', null, 'another business cannot');
select is((select count(*)::int from public.appointment_status_history where tenant_id = pg_temp.id('t1')), 0,
  'nor read its history');
reset role;

select * from finish();
rollback;
