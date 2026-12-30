-- Task 10.3: template management (migration 20261226090000_template_management).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(46);

-- A owns T1 · S is Staff there · B owns T2 · P is a Super Admin, H a Support Admin, N neither.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000007701', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000007702', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000007703', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000007704', 'p@example.com', now()),
  ('00000000-0000-0000-0000-000000007705', 'h@example.com', now()),
  ('00000000-0000-0000-0000-000000007706', 'n@example.com', now());
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000007704', 'super_admin'),
  ('00000000-0000-0000-0000-000000007705', 'support_admin');

create function pg_temp.login(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;

-- An entry of the business's list.
create function pg_temp.entry(p_event text) returns jsonb language sql as $$
  select x from jsonb_array_elements(public.list_notification_templates(pg_temp.id('t1'))) x
  where x ->> 'event_key' = p_event
$$;
grant execute on function pg_temp.entry(text) to authenticated;

-- A platform template's id.
create function pg_temp.platform(p_event text, p_channel text) returns uuid language sql stable as $$
  select id from public.notification_templates
  where tenant_id is null and event_key = p_event and channel = p_channel and locale = 'en'
$$;
grant execute on function pg_temp.platform(text, text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007701'); end $$;
insert into ids values ('t1', public.provision_tenant('tpl-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007703'); end $$;
insert into ids values ('t2', public.provision_tenant('tpl-two', 'Two', 'Two', 'clinic'));
reset role;

with m as (
  insert into public.tenant_users (tenant_id, user_id, all_branches, joined_at)
  values (pg_temp.id('t1'), '00000000-0000-0000-0000-000000007702', true, now()) returning id
)
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select pg_temp.id('t1'), m.id, r.id from m, public.roles r where r.tenant_id = pg_temp.id('t1') and r.key = 'staff';

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'save_notification_template',
  array['uuid', 'text', 'text', 'text', 'text', 'text'], 'anon', array[]::text[],
  'nobody signed out changes a text');
select function_privs_are('public', 'admin_save_notification_template',
  array['uuid', 'text', 'text', 'text', 'boolean', 'text'], 'anon', array[]::text[],
  'nor a platform template');

-- ── What a business may change ─────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007701'); end $$;
select results_eq(
  $$ select x ->> 'event_key', x ->> 'channel', x ->> 'locale', x -> 'custom' = 'null'::jsonb
     from jsonb_array_elements(public.list_notification_templates(pg_temp.id('t1'))) x $$,
  $$ values ('appointment.reminder', 'email', 'en', true), ('booking.received', 'email', 'en', true),
           -- Task 11.10
           ('customer.anniversary', 'email', 'en', true), ('customer.birthday', 'email', 'en', true), ('customer.revisit', 'email', 'en', true) $$,
  'the emails customers get, on their default text');
select ok((pg_temp.entry('appointment.reminder') -> 'variables')
            @> '["app_url", "business_name", "customer_name", "date", "time"]',
  'with the variables the event has, and those every message has');
select is(pg_temp.entry('appointment.reminder') #>> '{default,subject}',
  (select subject from public.notification_templates where id = pg_temp.platform('appointment.reminder', 'email')),
  'and the default text');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007702'); end $$;
select lives_ok($$ select public.list_notification_templates(pg_temp.id('t1')) $$, 'staff see them');
select throws_ok(
  $$ select public.save_notification_template(pg_temp.id('t1'), 'appointment.reminder', 'email', 'en', 'Hi', 'Hello') $$,
  '42501', null, 'but only those who may update templates change them');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007703'); end $$;
select throws_ok($$ select public.list_notification_templates(pg_temp.id('t1')) $$,
  '42501', null, 'another business sees none of them');
reset role;

-- ── Saving the business's own text ─────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007701'); end $$;
select lives_ok(
  $$ insert into ids values ('custom', public.save_notification_template(pg_temp.id('t1'), 'appointment.reminder',
       'email', null, '  See you {{date}}  ', E'Dear {{customer_name}},\n\nSee you at {{time}}.\n\n{{business_name}}')) $$,
  'the owner writes the reminder in their own words');
select is(pg_temp.entry('appointment.reminder') #>> '{custom,subject}', 'See you {{date}}',
  'it is listed as theirs (trimmed)');
reset role;
select results_eq(
  $$ select tenant_id, locale, updated_by from public.notification_templates where id = pg_temp.id('custom') $$,
  $$ values (pg_temp.id('t1'), 'en', '00000000-0000-0000-0000-000000007701'::uuid) $$,
  'saved for that business, in English, with who');
select ok((select changes -> 'before' = 'null'::jsonb and changes #>> '{after,subject}' = 'See you {{date}}'
           from audit.logs where tenant_id = pg_temp.id('t1') and action = 'notification_template.saved'),
  'and audited');

-- The dispatcher uses it, for that business only.
insert into ids values
  ('n1', app_private.enqueue_notification(pg_temp.id('t1'), 'appointment.reminder', 'email', null, 'x@example.com',
           '{"date": "Monday", "time": "10:00"}')),
  ('n2', app_private.enqueue_notification(pg_temp.id('t2'), 'appointment.reminder', 'email', null, 'y@example.com',
           '{"date": "Monday", "time": "10:00"}'));
create temp table claimed as select jsonb_array_elements(public.claim_notifications(100)) as n;
select is((select n #>> '{template,subject}' from claimed where (n ->> 'id')::uuid = pg_temp.id('n1')),
  'See you {{date}}', 'its customers get its text');
select is((select n #>> '{template,subject}' from claimed where (n ->> 'id')::uuid = pg_temp.id('n2')),
  (select subject from public.notification_templates where id = pg_temp.platform('appointment.reminder', 'email')),
  'another business''s get the default');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007701'); end $$;
select throws_like(
  $$ select public.save_notification_template(pg_temp.id('t1'), 'appointment.reminder', 'email', 'en', 'Hi',
       'Use {{discount_code}}') $$,
  'body: {{discount_code}} isn''t available in this message; use {{app_url}}, %',
  'a variable the event doesn''t have is refused, naming those it has');
select throws_like(
  $$ select public.save_notification_template(pg_temp.id('t1'), 'appointment.reminder', 'email', 'en', '{{nope}}', 'Hi') $$,
  'subject: {{nope}} isn''t available%', 'in the subject too');
select throws_ok(
  $$ select public.save_notification_template(pg_temp.id('t1'), 'appointment.reminder', 'email', 'en', E'Two\nlines', 'Hi') $$,
  '22023', 'subject: keep the subject on one line', 'a subject is one line');
select throws_ok(
  $$ select public.save_notification_template(pg_temp.id('t1'), 'appointment.reminder', 'email', 'en', 'Hi', '  ') $$,
  '22023', 'body: write a message of at most 10000 characters', 'and a message has some text');
select throws_ok(
  $$ select public.save_notification_template(pg_temp.id('t1'), 'tenant.welcome', 'email', 'en', 'Hi', 'Hello') $$,
  '22023', 'event_key: this message''s text can''t be changed', 'MakerZone''s own messages are not the business''s');
select throws_ok(
  $$ select public.save_notification_template(pg_temp.id('t1'), 'appointment.reminder', 'sms', 'en', 'Hi', 'Hello') $$,
  '22023', 'event_key: this message''s text can''t be changed', 'nor SMS texts, registered on MakerZone''s account');
select throws_ok(
  $$ select public.save_notification_template(pg_temp.id('t1'), 'appointment.reminder', 'email', 'hi', 'Hi', 'Hello') $$,
  '22023', 'locale: this message has no hi version', 'only in a language the platform has');

select lives_ok(
  $$ select public.save_notification_template(pg_temp.id('t1'), 'appointment.reminder', 'email', 'en',
       'See you {{date}}', E'Dear {{customer_name}},\n\nSee you at {{time}}.\n\n{{business_name}}') $$,
  'saving the same text again');
reset role;
select is((select count(*)::int from audit.logs where tenant_id = pg_temp.id('t1') and action = 'notification_template.saved'),
  1, 'changes nothing');
do $$ begin
  perform pg_temp.login('00000000-0000-0000-0000-000000007701');
  perform public.save_notification_template(pg_temp.id('t1'), 'appointment.reminder', 'email', 'en', 'Reminder', 'Hello');
end $$;
reset role;
select is((select changes #>> '{before,subject}' from audit.logs
           where tenant_id = pg_temp.id('t1') and action = 'notification_template.saved'
             and changes #>> '{after,subject}' = 'Reminder'),
  'See you {{date}}', 'a change is audited with the text before');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007703'); end $$;
select is((select count(*)::int from public.notification_templates where tenant_id = pg_temp.id('t1')), 0,
  'another business can''t read it');
reset role;

-- A business that isn't active can't change texts.
update public.tenants set status = 'suspended' where id = pg_temp.id('t1');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007701'); end $$;
select throws_ok(
  $$ select public.save_notification_template(pg_temp.id('t1'), 'booking.received', 'email', 'en', 'Hi', 'Hello') $$,
  'MZ005', null, 'a suspended business can''t change texts');
reset role;
update public.tenants set status = 'active' where id = pg_temp.id('t1');

-- ── Back to the default ────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007701'); end $$;
select is(public.reset_notification_template(pg_temp.id('t1'), 'appointment.reminder', 'email', 'en'), true,
  'the owner goes back to the default');
select is(pg_temp.entry('appointment.reminder') -> 'custom', 'null'::jsonb, 'their text is gone');
select is(public.reset_notification_template(pg_temp.id('t1'), 'appointment.reminder', 'email', 'en'), false,
  'going back twice changes nothing');
-- Kept for the platform's count below.
select lives_ok(
  $$ select public.save_notification_template(pg_temp.id('t1'), 'booking.received', 'email', 'en', 'Thanks',
       'Hi {{customer_name}}') $$,
  'their own text for online bookings');
reset role;
select is((select count(*)::int from audit.logs where tenant_id = pg_temp.id('t1') and action = 'notification_template.reset'),
  1, 'going back is audited once');

-- ── The platform's templates ───────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007705'); end $$;
select is(jsonb_array_length(public.admin_list_notification_templates()),
  (select count(*)::int from public.notification_templates where tenant_id is null),
  'platform admins see every platform template');
select is((select (x ->> 'overrides')::int from jsonb_array_elements(public.admin_list_notification_templates()) x
           where (x ->> 'id')::uuid = pg_temp.platform('booking.received', 'email')),
  1, 'with how many businesses use their own text');
select throws_ok(
  $$ select public.admin_save_notification_template(pg_temp.platform('appointment.reminder', 'sms'),
       'Appointment reminder', 'Hi {{customer_name}}, see you at {{time}}.', 'tpl-1', true, 'registered') $$,
  '42501', null, 'only Super Admins change them');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007704', 'aal1'); end $$;
select throws_ok($$ select public.admin_list_notification_templates() $$,
  '42501', null, 'not without MFA');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007706'); end $$;
select throws_ok($$ select public.admin_list_notification_templates() $$,
  '42501', null, 'nor anyone else');
reset role;

-- Registering the SMS reminder moves upcoming reminders to SMS where the business uses it.
insert into public.tenant_notification_channels (tenant_id, channel, is_enabled) values (pg_temp.id('t1'), 'sms', true);
insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('ravi', gen_random_uuid()), ('cut', gen_random_uuid()), ('asha', gen_random_uuid()),
  ('visit', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name, phone_e164) values
  (pg_temp.id('ravi'), pg_temp.id('t1'), 'Ravi', '+919876500002');
insert into public.services (id, tenant_id, name, duration_min, price) values
  (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 400);
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha');
insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at)
values (pg_temp.id('visit'), pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('ravi'), pg_temp.id('asha'),
        '2030-01-08 10:00+00', '2030-01-08 10:30+00');
insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id, start_at, end_at, price)
values (pg_temp.id('t1'), pg_temp.id('visit'), 1, pg_temp.id('cut'), pg_temp.id('asha'),
        '2030-01-08 10:00+00', '2030-01-08 10:30+00', 400);
select is((select count(*)::int from public.appointment_reminders where appointment_id = pg_temp.id('visit')), 0,
  'no reminder while the SMS template is not registered');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007704'); end $$;
select lives_ok(
  $$ select public.admin_save_notification_template(pg_temp.platform('appointment.reminder', 'sms'),
       'Appointment reminder',
       (select body from public.notification_templates where id = pg_temp.platform('appointment.reminder', 'sms')),
       ' tpl-sms-1 ', true, 'approved on DLT') $$,
  'a Super Admin registers the SMS reminder');
reset role;
select is((select provider_template_id from public.notification_templates
           where id = pg_temp.platform('appointment.reminder', 'sms')), 'tpl-sms-1', 'its id is saved (trimmed)');
select results_eq(
  $$ select r.channel, n.recipient_phone from public.appointment_reminders r
     join public.notifications n on n.id = r.notification_id
     where r.appointment_id = pg_temp.id('visit') and r.status = 'scheduled' $$,
  $$ values ('sms', '+919876500002') $$,
  'and the upcoming appointment gets its SMS reminder');
select ok((select tenant_id is null and actor_type = 'platform_admin' and changes ->> 'reason' = 'approved on DLT'
                  and changes #>> '{after,provider_template_id}' = 'tpl-sms-1'
           from audit.logs where action = 'notification_template.updated'),
  'audited on the platform, with the reason');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007704'); end $$;
select throws_ok(
  $$ select public.admin_save_notification_template(pg_temp.platform('tenant.welcome', 'email'), 'Hi', 'Hello', null,
       true, ' ') $$,
  'MZ011', null, 'a change needs a reason');
select throws_ok(
  $$ select public.admin_save_notification_template(pg_temp.platform('tenant.welcome', 'email'), 'Hi', 'Hello',
       'tpl-2', true, 'why not') $$,
  '22023', 'provider_template_id: only SMS and WhatsApp templates are registered', 'emails aren''t registered');
select throws_ok(
  $$ select public.admin_save_notification_template(pg_temp.platform('appointment.reminder', 'sms'), 'Reminder',
       'Hi {{customer_name}}', 'tpl 2', true, 'typo') $$,
  '22023', 'provider_template_id: use letters, digits and _ . : - (at most 512)', 'an id has no spaces');
select throws_ok(
  $$ select public.admin_save_notification_template(pg_temp.platform('appointment.reminder', 'whatsapp'), 'Reminder',
       'Hi {{customer_name}}, see you at {{time}}', null, true, 'shorter') $$,
  '22023', 'body: a WhatsApp message can''t start or end with a variable', 'Meta''s rules for a WhatsApp text');
select throws_ok(
  $$ select public.admin_save_notification_template(gen_random_uuid(), 'Hi', 'Hello', null, true, 'missing') $$,
  'P0002', 'template not found', 'an unknown template');
reset role;

select * from finish();
rollback;
