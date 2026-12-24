-- Task 10.4: delivery reports and STOP replies (migration 20261228090000_delivery_webhooks).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(39);

-- A owns T1 · B owns T2. Priya is a customer of both, with one phone number.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000007801', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000007802', 'b@example.com', now());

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

-- A message the dispatcher has sent: the provider took it as p_message_id.
create function pg_temp.sent(p_name text, p_channel text, p_message_id text, p_user uuid default null)
returns void language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into ids values (p_name, v_id);
  insert into public.notifications (id, tenant_id, event_key, channel, recipient_user_id, recipient_email,
                                    recipient_phone, status, sent_at, provider_message_id)
  values (v_id, pg_temp.id('t1'), 'booking.received', p_channel, p_user,
          case when p_channel = 'email' then 'Priya@Example.com' end,
          case when p_channel <> 'email' then '+919876500001' end,
          'sent', now(), p_message_id);
end;
$$;

create function pg_temp.status(p_name text) returns text language sql stable as $$
  select status from public.notifications where id = pg_temp.id(p_name)
$$;

-- The reminders of an appointment by channel, as they stand.
create function pg_temp.reminders(p_name text) returns table (channel text, status text) language sql stable as $$
  select r.channel, r.status from public.appointment_reminders r
  where r.appointment_id = pg_temp.id(p_name)
  order by r.channel, r.status
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007801'); end $$;
insert into ids values ('t1', public.provision_tenant('dlr-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007802'); end $$;
insert into ids values ('t2', public.provision_tenant('dlr-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('priya', gen_random_uuid()), ('priya2', gen_random_uuid()), ('cut', gen_random_uuid()),
  ('asha', gen_random_uuid()), ('p1', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name, email, phone_e164) values
  (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya', 'priya@example.com', '+919876500001'),
  (pg_temp.id('priya2'), pg_temp.id('t2'), 'Priya S', 'priya@example.com', '+919876500001');
insert into public.services (id, tenant_id, name, duration_min, price) values
  (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 400);
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha');

-- T1 uses SMS and WhatsApp, both registered; Priya agreed to WhatsApp with both businesses.
insert into public.tenant_notification_channels (tenant_id, channel, is_enabled)
select pg_temp.id('t1'), c, true from unnest(array['sms', 'whatsapp']) as c;
update public.notification_templates set provider_template_id = 'tpl-' || channel
where tenant_id is null and event_key = 'appointment.reminder' and channel in ('sms', 'whatsapp');
insert into public.notification_preferences (tenant_id, customer_id, channel, enabled, source) values
  (pg_temp.id('t1'), pg_temp.id('priya'), 'whatsapp', true, 'staff'),
  (pg_temp.id('t2'), pg_temp.id('priya2'), 'whatsapp', true, 'staff');

insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at)
values (pg_temp.id('p1'), pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('priya'), pg_temp.id('asha'),
        '2030-01-07 10:00+00', '2030-01-07 10:30+00');
insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id, start_at,
                                         end_at, price)
values (pg_temp.id('t1'), pg_temp.id('p1'), 1, pg_temp.id('cut'), pg_temp.id('asha'), '2030-01-07 10:00+00',
        '2030-01-07 10:30+00', 400);

-- ── Who may call ───────────────────────────────────────────────────────────
select function_privs_are('public', 'record_notification_delivery', array['text', 'text', 'text', 'text'],
  'authenticated', array[]::text[], 'members cannot record deliveries');
select function_privs_are('public', 'record_notification_delivery', array['text', 'text', 'text', 'text'],
  'service_role', array['EXECUTE'], 'the webhooks do');
select function_privs_are('public', 'record_whatsapp_opt_out', array['text'],
  'anon', array[]::text[], 'nobody signed out withdraws consent');
select function_privs_are('public', 'record_whatsapp_opt_out', array['text'],
  'service_role', array['EXECUTE'], 'the WhatsApp webhook does');

-- ── Delivered, then a late bounce ──────────────────────────────────────────
do $$ begin perform pg_temp.sent('e1', 'email', 'em-1'); end $$;
select is(public.record_notification_delivery('email', 'em-1', 'delivered'), 'delivered',
  'a delivery report is applied by the provider''s id');
select is(pg_temp.status('e1'), 'delivered', 'the email is delivered');
select is(public.record_notification_delivery('email', 'em-1', 'delivered'), 'unchanged',
  'the same report twice is one report');
select is(public.record_notification_delivery('email', 'em-1', 'bounced', '  Permanent: no such mailbox  '),
  'bounced', 'a bounce after the delivery still counts');
select results_eq(
  $$ select status, last_error from public.notifications where id = pg_temp.id('e1') $$,
  $$ values ('bounced', 'Permanent: no such mailbox') $$,
  'with the provider''s reason');
select is(public.record_notification_delivery('email', 'em-1', 'delivered'), 'unchanged',
  'a late delivery report does not undo a bounce');
select is(
  (select array_agg(status order by status) from public.notification_logs where notification_id = pg_temp.id('e1')),
  array['bounced', 'delivered'], 'each change is logged once');

select is(public.record_notification_delivery('email', 'em-unknown', 'delivered'), 'not_found',
  'a report for a message nobody sent is not found');
select is(public.record_notification_delivery('sms', 'em-1', 'delivered'), 'not_found',
  'ids are per channel');
select throws_ok($$ select public.record_notification_delivery('email', 'em-1', 'opened') $$,
  '22023', 'status: use delivered, bounced or complained', 'only those three statuses');
select throws_ok($$ select public.record_notification_delivery('sms', 'em-1', 'complained') $$,
  '22023', 'status: only emails are complained about', 'complaints are about emails');
select throws_ok($$ select public.record_notification_delivery('push', 'em-1', 'delivered') $$,
  '22023', 'channel: use email, sms or whatsapp', 'and come from three channels');
select throws_ok($$ select public.record_notification_delivery('email', ' ', 'delivered') $$,
  '22023', 'provider_message_id: required', 'with the provider''s id');

do $$ begin perform pg_temp.sent('q1', 'email', null); end $$;
update public.notifications set status = 'queued', sent_at = null where id = pg_temp.id('q1');
update public.notifications set provider_message_id = 'em-q1' where id = pg_temp.id('q1');
select is(public.record_notification_delivery('email', 'em-q1', 'bounced'), 'unchanged',
  'a message not sent yet is not bounced');

-- ── STOP on WhatsApp ───────────────────────────────────────────────────────
select results_eq($$ select * from pg_temp.reminders('p1') $$,
  $$ values ('email', 'scheduled'), ('whatsapp', 'scheduled') $$,
  'Priya''s appointment has an email and a WhatsApp reminder');
select is(public.record_whatsapp_opt_out('+919876500001'), 2,
  'her STOP reaches both businesses she agreed with: the number is shared');
select results_eq(
  $$ select tenant_id, enabled, source, updated_by from public.notification_preferences
     where customer_id in (pg_temp.id('priya'), pg_temp.id('priya2')) and channel = 'whatsapp'
     order by tenant_id = pg_temp.id('t1') desc $$,
  $$ values (pg_temp.id('t1'), false, 'reply', null::uuid), (pg_temp.id('t2'), false, 'reply', null::uuid) $$,
  'recorded as her reply, with no one behind it');
select results_eq($$ select * from pg_temp.reminders('p1') $$,
  $$ values ('email', 'scheduled'), ('sms', 'scheduled'), ('whatsapp', 'cancelled') $$,
  'her WhatsApp reminder becomes an SMS');
select results_eq(
  $$ select actor_type, actor_id, changes ->> 'reason' from audit.logs
     where tenant_id = pg_temp.id('t1') and action = 'customer.channel_changed' $$,
  $$ values ('system', null::uuid, 'replied STOP on WhatsApp') $$,
  'and audited as the system''s doing');
select is(public.record_whatsapp_opt_out('+919876500001'), 0, 'a second STOP changes nothing');
select is(public.record_whatsapp_opt_out('+919800000000'), 0, 'nor does a number no business knows');
select throws_ok($$ select public.record_whatsapp_opt_out('919876500001') $$,
  '22023', null, 'numbers are E.164');

-- ── A reminder follows its reports ─────────────────────────────────────────
insert into ids select 'sms-reminder', notification_id from public.appointment_reminders
where appointment_id = pg_temp.id('p1') and channel = 'sms' and status = 'scheduled';
update public.notifications set status = 'sent', sent_at = now(), provider_message_id = 'msg91-req-1'
where id = pg_temp.id('sms-reminder');
select is(public.record_notification_delivery('sms', 'msg91-req-1', 'delivered'), 'delivered',
  'an SMS delivery report is applied');
select is((select status from public.appointment_reminders where notification_id = pg_temp.id('sms-reminder')),
  'sent', 'a delivered reminder stays sent');
select is(public.record_notification_delivery('sms', 'msg91-req-1', 'bounced', 'Rejected (status 16)'),
  'bounced', 'then rejected by the operator');
select is((select status from public.appointment_reminders where notification_id = pg_temp.id('sms-reminder')),
  'failed', 'a bounced reminder failed');

-- ── A spam complaint ───────────────────────────────────────────────────────
do $$ begin perform pg_temp.sent('e2', 'email', 'em-2'); end $$;
select is(public.record_notification_delivery('email', 'em-2', 'complained'), 'complained',
  'Priya marks an email from One as spam');
select is(app_private.customer_accepts(pg_temp.id('t1'), pg_temp.id('priya'), 'email'), false,
  'One stops emailing her (the address matched whatever its case)');
select is(app_private.customer_accepts(pg_temp.id('t2'), pg_temp.id('priya2'), 'email'), true,
  'Two, whose email she didn''t complain about, does not');
select is(
  (select count(*)::int from public.appointment_reminders
   where appointment_id = pg_temp.id('p1') and channel = 'email' and status = 'scheduled'),
  0, 'her email reminder is cancelled');
select is(pg_temp.status('e2'), 'sent', 'a complaint does not change the message''s status');
select is(public.record_notification_delivery('email', 'em-2', 'complained'), 'unchanged',
  'the same complaint twice is one');
select is((select count(*)::int from public.notification_logs
           where notification_id = pg_temp.id('e2') and status = 'complained'), 1, 'logged once');

do $$ begin perform pg_temp.sent('e3', 'email', 'em-3', '00000000-0000-0000-0000-000000007801'); end $$;
select is(public.record_notification_delivery('email', 'em-3', 'complained'), 'complained',
  'a team member''s complaint is logged');
select is(
  (select count(*)::int from audit.logs
   where tenant_id = pg_temp.id('t1') and action = 'customer.channel_changed'
     and changes ->> 'reason' = 'marked an email as spam'),
  1, 'but only customers'' consent is withdrawn');

select * from finish();
rollback;
