-- Task 3.9: notifications v1 (migration 20261201042943_notifications).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(24);

-- A owns T1 · B is another user
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000001901', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000001902', 'b@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated, service_role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001901'); end $$;
insert into ids values ('t1', public.provision_tenant('ntf-one', 'One', 'Glow Salon', 'salon'));
reset role;

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'claim_notifications', array['integer', 'integer'], 'authenticated', array[]::text[],
  'signed-in users cannot run the dispatcher');
select function_privs_are('public', 'enqueue_notification',
  array['uuid', 'text', 'text', 'uuid', 'text', 'jsonb', 'timestamp with time zone', 'text', 'text', 'text'],
  'authenticated', array[]::text[], 'signed-in users cannot queue arbitrary notifications');
select function_privs_are('public', 'claim_notifications', array['integer', 'integer'], 'service_role', array['EXECUTE'],
  'the service role runs the dispatcher');

-- ── Provisioning queues the welcome ────────────────────────────────────────
select results_eq(
  $$ select channel, status from public.notifications
     where tenant_id = (select id from ids where name = 't1') and event_key = 'tenant.welcome' order by channel $$,
  $$ values ('email', 'queued'), ('in_app', 'queued') $$,
  'a new business queues the welcome email and in-app notification');
select is(
  (select count(*)::int from public.notification_logs l join public.notifications n on n.id = l.notification_id
   where n.tenant_id = (select id from ids where name = 't1') and l.status = 'queued'),
  2, 'queuing is logged');
select is(
  app_private.enqueue_notification((select id from ids where name = 't1'), 'tenant.welcome', 'email',
    '00000000-0000-0000-0000-000000001901', p_dedupe_key => 'tenant.welcome:email:' || (select id from ids where name = 't1')),
  (select id from public.notifications where dedupe_key = 'tenant.welcome:email:' || (select id from ids where name = 't1')),
  'the same dedupe key is queued only once');
select throws_ok(
  $$ select app_private.enqueue_notification((select id from ids where name = 't1'), 'x.y', 'in_app', null) $$,
  '23514', null, 'in-app notifications need a user');

-- A business override for the email subject.
insert into public.notification_templates (tenant_id, event_key, channel, subject, body)
select id, 'tenant.welcome', 'email', 'Custom welcome', 'Custom body' from ids where name = 't1';

-- ── Claim (service role) ───────────────────────────────────────────────────
create temp table claimed (c jsonb);
grant select, insert on claimed to service_role;
set local role service_role;
insert into claimed select jsonb_array_elements(public.claim_notifications(10));
reset role;

select is((select count(*)::int from claimed), 2, 'due notifications are claimed');
select is((select c ->> 'recipient_email' from claimed where c ->> 'channel' = 'email'), 'a@example.com',
  'the recipient''s email is looked up');
select is((select c -> 'template' ->> 'subject' from claimed where c ->> 'channel' = 'email'), 'Custom welcome',
  'a business template overrides the platform default');
select is((select c -> 'template' ->> 'subject' from claimed where c ->> 'channel' = 'in_app'), 'Welcome to MakerZone',
  'the platform default is used otherwise');
select is((select c -> 'branding' ->> 'business_name' from claimed limit 1), 'Glow Salon', 'branding comes along');
select ok(
  (select bool_and(status = 'sending' and attempts = 1 and locked_until > now()) from public.notifications
   where id in (select (c ->> 'id')::uuid from claimed)),
  'claimed notifications are locked while being sent');

set local role service_role;
select is(public.claim_notifications(10), '[]'::jsonb, 'a claimed notification is not claimed twice');

-- ── Complete / fail ────────────────────────────────────────────────────────
select lives_ok(
  $$ select public.complete_notification((select (c ->> 'id')::uuid from claimed where c ->> 'channel' = 'in_app'),
       null, '{"title": "Welcome to MakerZone", "body": "Glow Salon is ready.", "link": "/"}') $$,
  'an in-app notification is delivered');
select is(
  public.fail_notification((select (c ->> 'id')::uuid from claimed where c ->> 'channel' = 'email'), 'timeout'),
  'queued', 'a failed email is retried');
select throws_ok(
  $$ select public.complete_notification((select (c ->> 'id')::uuid from claimed where c ->> 'channel' = 'email')) $$,
  'P0002', null, 'only notifications being sent can be completed');
reset role;

select ok(
  (select send_at > now() + interval '1 minute' and last_error = 'timeout' from public.notifications
   where id = (select (c ->> 'id')::uuid from claimed where c ->> 'channel' = 'email')),
  'retries wait with backoff');

-- Last attempt fails → dead letter.
update public.notifications set send_at = now(), attempts = max_attempts - 1
where id = (select (c ->> 'id')::uuid from claimed where c ->> 'channel' = 'email');
set local role service_role;
select is(jsonb_array_length(public.claim_notifications(10)), 1, 'a retry is claimed when due');
select is(
  public.fail_notification((select (c ->> 'id')::uuid from claimed where c ->> 'channel' = 'email'), 'bounced'),
  'dead', 'after the last attempt the notification is dead');
reset role;

-- ── In-app: own only, mark read only ───────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001901'); end $$;
select results_eq(
  $$ select title, link from public.in_app_notifications $$,
  $$ values ('Welcome to MakerZone', '/') $$,
  'the recipient sees their in-app notification');
select lives_ok($$ update public.in_app_notifications set read_at = now() $$, 'the recipient marks it read');
select throws_ok($$ update public.in_app_notifications set title = 'x' $$, '42501', null,
  'nothing else can be changed');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001902'); end $$;
select is((select count(*)::int from public.in_app_notifications), 0, 'other users see none of it');
reset role;

select * from finish();
rollback;
