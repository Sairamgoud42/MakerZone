-- Task 10.1: SMS and WhatsApp channels (migration 20261224090000_sms_whatsapp_channels).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(24);

-- A owns T
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000007501', 'a@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated, service_role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007501'); end $$;
insert into ids values ('t', public.provision_tenant('msg-one', 'One', 'Glow Salon', 'salon'));
reset role;
-- The business uses SMS and WhatsApp (off until turned on, Task 10.2).
insert into public.tenant_notification_channels (tenant_id, channel, is_enabled)
select id, c, true from ids, unnest(array['sms', 'whatsapp']) as c where name = 't';

-- ── Queuing: the phone as one more argument ────────────────────────────────
select function_privs_are('public', 'enqueue_notification',
  array['uuid', 'text', 'text', 'uuid', 'text', 'jsonb', 'timestamp with time zone', 'text', 'text', 'text'],
  'authenticated', array[]::text[], 'signed-in users still cannot queue notifications');
select function_privs_are('public', 'enqueue_notification',
  array['uuid', 'text', 'text', 'uuid', 'text', 'jsonb', 'timestamp with time zone', 'text', 'text', 'text'],
  'service_role', array['EXECUTE'], 'the service role queues them');
select hasnt_function('public', 'enqueue_notification',
  array['uuid', 'text', 'text', 'uuid', 'text', 'jsonb', 'timestamp with time zone', 'text', 'text'],
  'the old signature is gone, so no call is ambiguous');

select lives_ok(
  $$ insert into ids select 'sms', app_private.enqueue_notification((select id from ids where name = 't'),
       'appointment.reminder', 'sms', null, p_payload => '{"customer_name": "Asha"}',
       p_recipient_phone => ' +919876543210 ') $$,
  'an SMS is queued for a phone number');
select results_eq(
  $$ select channel, recipient_phone, recipient_email::text, status from public.notifications
     where id = (select id from ids where name = 'sms') $$,
  $$ values ('sms', '+919876543210', null::text, 'queued') $$,
  'the number is kept, trimmed');
select lives_ok(
  $$ insert into ids select 'wa', app_private.enqueue_notification((select id from ids where name = 't'),
       'appointment.reminder', 'whatsapp', null, p_locale => 'hi', p_recipient_phone => '+919876543210') $$,
  'a WhatsApp message is queued for a phone number');
select throws_ok(
  $$ select app_private.enqueue_notification((select id from ids where name = 't'), 'appointment.reminder', 'sms',
       null, p_recipient_email => 'a@example.com') $$,
  '23514', null, 'an SMS needs a phone number, not an email address');
select throws_ok(
  $$ select app_private.enqueue_notification((select id from ids where name = 't'), 'appointment.reminder', 'whatsapp',
       '00000000-0000-0000-0000-000000007501') $$,
  '23514', null, 'a WhatsApp message needs a phone number, not a user');
select throws_ok(
  $$ select app_private.enqueue_notification((select id from ids where name = 't'), 'appointment.reminder', 'sms',
       null, p_recipient_phone => '9876543210') $$,
  '23514', null, 'numbers are E.164, with the country code');
select throws_ok(
  $$ select app_private.enqueue_notification((select id from ids where name = 't'), 'appointment.reminder', 'push',
       null, p_recipient_phone => '+919876543210') $$,
  '23514', null, 'other channels are refused');
select lives_ok(
  $$ select app_private.enqueue_notification((select id from ids where name = 't'), 'appointment.reminder', 'email',
       null, p_recipient_email => 'c@example.com') $$,
  'emails are queued as before');
select column_privs_are('public', 'notifications', 'recipient_phone', 'authenticated', array['SELECT'],
  'the number is part of the history people can read');

-- ── Templates: the texts, and the provider's id once registered ────────────
select results_eq(
  $$ select channel, provider_template_id from public.notification_templates
     where tenant_id is null and event_key = 'appointment.reminder' order by channel $$,
  $$ values ('email', null::text), ('sms', null), ('whatsapp', null) $$,
  'the reminder has SMS and WhatsApp texts, waiting for their provider ids');
select ok(
  (select body !~ '^\{\{' and body !~ '\}\}$' from public.notification_templates
   where tenant_id is null and event_key = 'appointment.reminder' and channel = 'whatsapp'),
  'the WhatsApp text neither starts nor ends with a variable (Meta refuses those)');
select throws_ok(
  $$ update public.notification_templates set provider_template_id = 'x'
     where tenant_id is null and event_key = 'appointment.reminder' and channel = 'email' $$,
  '23514', null, 'only SMS and WhatsApp templates have a provider id');
select throws_ok(
  $$ update public.notification_templates set provider_template_id = 'appointment reminder'
     where tenant_id is null and event_key = 'appointment.reminder' and channel = 'whatsapp' $$,
  '23514', null, 'provider ids are plain identifiers');
select throws_ok(
  $$ update public.notification_templates set provider_template_id = repeat('a', 513)
     where tenant_id is null and event_key = 'appointment.reminder' and channel = 'whatsapp' $$,
  '23514', null, 'of at most 512 characters');

-- Registered: Meta approved the platform's WhatsApp text; the business has its own SMS on DLT.
update public.notification_templates set provider_template_id = 'appointment_reminder'
where tenant_id is null and event_key = 'appointment.reminder' and channel = 'whatsapp';
insert into public.notification_templates (tenant_id, event_key, channel, subject, body, provider_template_id)
select id, 'appointment.reminder', 'sms', 'Reminder', 'Hi {{customer_name}}, see you soon.', '65f1c0ffee0123456789abcd'
from ids where name = 't';

-- ── Claim (service role) ───────────────────────────────────────────────────
create temp table claimed (c jsonb);
grant select, insert on claimed to service_role;
set local role service_role;
insert into claimed select jsonb_array_elements(public.claim_notifications(100));
reset role;

select is((select c ->> 'recipient_phone' from claimed where c ->> 'channel' = 'sms'), '+919876543210',
  'the phone number comes with the claim');
select is((select c -> 'template' ->> 'provider_template_id' from claimed where c ->> 'channel' = 'sms'),
  '65f1c0ffee0123456789abcd', 'a business''s registered SMS template overrides the platform text');
select is((select c -> 'template' ->> 'provider_template_id' from claimed where c ->> 'channel' = 'whatsapp'),
  'appointment_reminder', 'the WhatsApp template comes with Meta''s name for it');
select is((select c -> 'template' ->> 'locale' from claimed where c ->> 'channel' = 'whatsapp'), 'en',
  'and with the language it was approved in (the English fallback for a Hindi notification)');
select ok(
  (select bool_and(c -> 'recipient_phone' = 'null'::jsonb) from claimed where c ->> 'channel' = 'email'),
  'emails have no phone');

-- ── Sent ───────────────────────────────────────────────────────────────────
set local role service_role;
select lives_ok(
  $$ select public.complete_notification((select id from ids where name = 'sms'), 'req_3763646c30') $$,
  'a sent SMS is completed with the provider''s id');
reset role;
select results_eq(
  $$ select status, provider_message_id from public.notifications where id = (select id from ids where name = 'sms') $$,
  $$ values ('sent', 'req_3763646c30') $$,
  'and recorded as sent');

select * from finish();
rollback;
