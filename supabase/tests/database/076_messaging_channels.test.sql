-- Task 10.2: channels, preferences and consent (migration 20261225090000_messaging_channels).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(39);

-- A owns T1 · S is Staff there, C its Accountant · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000007601', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000007602', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000007603', 'c@example.com', now()),
  ('00000000-0000-0000-0000-000000007604', 'b@example.com', now());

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

-- An appointment written directly: one 30-minute cut with Asha.
create function pg_temp.place(p_name text, p_start timestamptz, p_customer text) returns void language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into ids values (p_name, v_id);
  insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at)
  values (v_id, pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id(p_customer), pg_temp.id('asha'), p_start,
          p_start + interval '30 minutes');
  insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id, start_at,
                                           end_at, price)
  values (pg_temp.id('t1'), v_id, 1, pg_temp.id('cut'), pg_temp.id('asha'), p_start,
          p_start + interval '30 minutes', 400);
end;
$$;

-- The reminders queued now for an appointment: channel and where they go.
create function pg_temp.reminders(p_name text) returns table (channel text, recipient text) language sql stable as $$
  select r.channel, coalesce(n.recipient_email::text, n.recipient_phone)
  from public.appointment_reminders r
  join public.notifications n on n.tenant_id = r.tenant_id and n.id = r.notification_id
  where r.appointment_id = pg_temp.id(p_name) and r.status = 'scheduled'
  order by r.channel
$$;

-- A member of T1 with one role.
create function pg_temp.member(p_user uuid, p_role text) returns void language sql as $$
  with m as (
    insert into public.tenant_users (tenant_id, user_id, all_branches, joined_at)
    values (pg_temp.id('t1'), p_user, true, now()) returning id
  )
  insert into public.user_roles (tenant_id, tenant_user_id, role_id)
  select pg_temp.id('t1'), m.id, r.id from m, public.roles r where r.tenant_id = pg_temp.id('t1') and r.key = p_role
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007601'); end $$;
insert into ids values ('t1', public.provision_tenant('chan-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007604'); end $$;
insert into ids values ('t2', public.provision_tenant('chan-two', 'Two', 'Two', 'clinic'));
reset role;

do $$ begin
  perform pg_temp.member('00000000-0000-0000-0000-000000007602', 'staff');
  perform pg_temp.member('00000000-0000-0000-0000-000000007603', 'accountant');
end $$;
insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('priya', gen_random_uuid()), ('ravi', gen_random_uuid()), ('cut', gen_random_uuid()),
  ('asha', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name, email, phone_e164) values
  (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya', 'priya@example.com', '+919876500001'),
  (pg_temp.id('ravi'), pg_temp.id('t1'), 'Ravi', null, '+919876500002');
insert into public.services (id, tenant_id, name, duration_min, price) values
  (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 400);
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha');

-- ── Privileges and defaults ────────────────────────────────────────────────
select table_privs_are('public', 'tenant_notification_channels', 'authenticated', array['SELECT'],
  'members only read the channels; functions write them');
select table_privs_are('public', 'notification_preferences', 'authenticated', array['SELECT'],
  'and preferences');
select function_privs_are('public', 'set_customer_notification_channel', array['uuid', 'uuid', 'text', 'boolean'],
  'anon', array[]::text[], 'nobody signed out records consent');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007601'); end $$;
select results_eq(
  $$ select x ->> 'channel', (x ->> 'enabled')::boolean, (x ->> 'reminders_ready')::boolean
     from jsonb_array_elements(public.notification_settings(pg_temp.id('t1'))) x $$,
  $$ values ('email', true, true), ('sms', false, false), ('whatsapp', false, false) $$,
  'a business starts on email only; SMS and WhatsApp wait for their templates');
reset role;

do $$ begin perform pg_temp.place('p1', '2030-01-07 10:00+00', 'priya'); end $$;
insert into ids select 'p1-email', r.id from public.appointment_reminders r
where r.appointment_id = pg_temp.id('p1') and r.channel = 'email';
select results_eq($$ select * from pg_temp.reminders('p1') $$, $$ values ('email', 'priya@example.com') $$,
  'so a reminder goes by email, though the customer has a phone');

-- ── The business's channels ────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007602'); end $$;
select lives_ok($$ select public.notification_settings(pg_temp.id('t1')) $$, 'staff see the channels');
select throws_ok($$ select public.set_notification_channel(pg_temp.id('t1'), 'sms', true) $$,
  '42501', null, 'but only those who manage notifications change them');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007603'); end $$;
select throws_ok($$ select public.notification_settings(pg_temp.id('t1')) $$,
  '42501', null, 'an accountant does not see them');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007601'); end $$;
select lives_ok($$ select public.set_notification_channel(pg_temp.id('t1'), 'sms', true) $$, 'the owner turns SMS on');
select throws_ok($$ select public.set_notification_channel(pg_temp.id('t1'), 'push', true) $$,
  '22023', 'channel: use email, sms or whatsapp', 'there are three channels');
reset role;
select results_eq($$ select * from pg_temp.reminders('p1') $$, $$ values ('email', 'priya@example.com') $$,
  'no SMS reminder while its DLT template is not registered');

-- Registered: the businesses using SMS follow.
update public.notification_templates set provider_template_id = 'tpl-sms-reminder'
where tenant_id is null and event_key = 'appointment.reminder' and channel = 'sms';
select results_eq($$ select * from pg_temp.reminders('p1') $$,
  $$ values ('email', 'priya@example.com'), ('sms', '+919876500001') $$,
  'once it is, upcoming appointments get an SMS too');
select is((select count(*)::int from audit.logs
           where tenant_id = pg_temp.id('t1') and action = 'notification_channel.changed'), 1,
  'turning a channel on is audited');

-- ── WhatsApp needs the customer's agreement ────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007601'); end $$;
do $$ begin perform public.set_notification_channel(pg_temp.id('t1'), 'whatsapp', true); end $$;
reset role;
update public.notification_templates set provider_template_id = 'appointment_reminder'
where tenant_id is null and event_key = 'appointment.reminder' and channel = 'whatsapp';
select results_eq($$ select * from pg_temp.reminders('p1') $$,
  $$ values ('email', 'priya@example.com'), ('sms', '+919876500001') $$,
  'WhatsApp on and approved: still SMS until the customer agrees');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007603'); end $$;
select throws_ok(
  $$ select public.set_customer_notification_channel(pg_temp.id('t1'), pg_temp.id('priya'), 'whatsapp', true) $$,
  '42501', null, 'recording consent needs core.customer.update');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007602'); end $$;
select lives_ok(
  $$ select public.set_customer_notification_channel(pg_temp.id('t1'), pg_temp.id('priya'), 'whatsapp', true) $$,
  'staff record that Priya agreed to WhatsApp');
select is(
  (select count(*)::int from public.notification_preferences where customer_id = pg_temp.id('priya')), 1,
  'staff see her consent record');
reset role;

select results_eq($$ select * from pg_temp.reminders('p1') $$,
  $$ values ('email', 'priya@example.com'), ('whatsapp', '+919876500001') $$,
  'she gets WhatsApp instead of SMS, never both');
select is((select status from public.appointment_reminders where appointment_id = pg_temp.id('p1') and channel = 'sms'),
  'cancelled', 'the SMS reminder is cancelled');
select is((select id from public.appointment_reminders
           where appointment_id = pg_temp.id('p1') and channel = 'email' and status = 'scheduled'),
  pg_temp.id('p1-email'), 'and the email one, unchanged, is kept');
select results_eq(
  $$ select enabled, source, updated_by from public.notification_preferences
     where customer_id = pg_temp.id('priya') and channel = 'whatsapp' and event_key is null $$,
  $$ values (true, 'staff', '00000000-0000-0000-0000-000000007602'::uuid) $$,
  'the consent is recorded with who (and when)');
select is((select changes ->> 'channel' from audit.logs
           where tenant_id = pg_temp.id('t1') and action = 'customer.channel_changed'), 'whatsapp',
  'and audited');

-- ── The customer says no ───────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007601'); end $$;
do $$ begin
  perform public.set_customer_notification_channel(pg_temp.id('t1'), pg_temp.id('priya'), 'whatsapp', false);
end $$;
reset role;
select results_eq($$ select * from pg_temp.reminders('p1') $$,
  $$ values ('email', 'priya@example.com'), ('sms', '+919876500001') $$,
  'no more WhatsApp: back to SMS');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007601'); end $$;
do $$ begin
  perform public.set_customer_notification_channel(pg_temp.id('t1'), pg_temp.id('priya'), 'sms', false);
end $$;
reset role;
select results_eq($$ select * from pg_temp.reminders('p1') $$, $$ values ('email', 'priya@example.com') $$,
  'no SMS either: email only');

-- ── The business stops emailing customers ──────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007601'); end $$;
do $$ begin perform public.set_notification_channel(pg_temp.id('t1'), 'email', false); end $$;
reset role;
select is((select count(*)::int from pg_temp.reminders('p1')), 0, 'email off: no reminder left');
select is(
  app_private.enqueue_notification(pg_temp.id('t1'), 'booking.received', 'email', null, 'x@example.com'), null,
  'nor any other email to customers');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007601'); end $$;
do $$ begin perform public.set_notification_channel(pg_temp.id('t1'), 'email', true); end $$;
reset role;
select results_eq($$ select * from pg_temp.reminders('p1') $$, $$ values ('email', 'priya@example.com') $$,
  'email on again: the reminder is back');

-- ── A phone number changes; a template is withdrawn ────────────────────────
do $$ begin perform pg_temp.place('p2', '2030-01-08 10:00+00', 'ravi'); end $$;
select results_eq($$ select * from pg_temp.reminders('p2') $$, $$ values ('sms', '+919876500002') $$,
  'Ravi has no email: an SMS only');
update public.customers set phone_e164 = '+919876500003' where id = pg_temp.id('ravi');
select results_eq($$ select * from pg_temp.reminders('p2') $$, $$ values ('sms', '+919876500003') $$,
  'a new number moves his reminder to it');
update public.notification_templates set provider_template_id = null
where tenant_id is null and event_key = 'appointment.reminder' and channel = 'sms';
select is((select count(*)::int from pg_temp.reminders('p2')), 0,
  'an SMS template withdrawn: its reminders are cancelled');

-- ── Your own notifications ─────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007603'); end $$;
select lives_ok(
  $$ select public.set_my_notification_preference(pg_temp.id('t1'), 'usage.warning', 'email', false) $$,
  'the accountant turns off plan-limit warnings by email');
select throws_ok(
  $$ select public.set_my_notification_preference(pg_temp.id('t1'), 'subscription.suspended', 'email', false) $$,
  '22023', 'event_key: these messages can''t be turned off', 'account messages can''t be turned off');
select throws_ok(
  $$ select public.set_my_notification_preference(pg_temp.id('t1'), 'booking.online', 'email', false) $$,
  '22023', 'channel: these messages aren''t sent that way', 'only on a channel the event uses');
reset role;

select is(
  app_private.enqueue_notification(pg_temp.id('t1'), 'usage.warning', 'email',
    '00000000-0000-0000-0000-000000007603'), null,
  'so that email is not queued for her');
select isnt(
  app_private.enqueue_notification(pg_temp.id('t1'), 'usage.warning', 'in_app',
    '00000000-0000-0000-0000-000000007603'), null,
  'the in-app one still is');
select isnt(
  app_private.enqueue_notification(pg_temp.id('t1'), 'usage.warning', 'email',
    '00000000-0000-0000-0000-000000007601'), null,
  'and the owner still gets the email');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007604'); end $$;
select throws_ok(
  $$ select public.set_my_notification_preference(pg_temp.id('t1'), 'usage.warning', 'email', false) $$,
  '42501', null, 'only for a business you belong to');
select is((select count(*)::int from public.notification_preferences where tenant_id = pg_temp.id('t1')), 0,
  'another business sees none of these');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007603'); end $$;
do $$ begin perform public.set_my_notification_preference(pg_temp.id('t1'), 'usage.warning', 'email', true); end $$;
reset role;
select isnt(
  app_private.enqueue_notification(pg_temp.id('t1'), 'usage.warning', 'email',
    '00000000-0000-0000-0000-000000007603'), null,
  'turned on again, it is queued');

select * from finish();
rollback;
