-- Task 3.2: public.record_auth_event (migration 20261130105441_record_auth_event).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(6);

select function_privs_are('public', 'record_auth_event',
  array['text', 'uuid', 'text', 'uuid', 'inet', 'text', 'text'], 'service_role', array['EXECUTE'],
  'service_role can record auth events');
select function_privs_are('public', 'record_auth_event',
  array['text', 'uuid', 'text', 'uuid', 'inet', 'text', 'text'], 'authenticated', array[]::text[],
  'signed-in users cannot record auth events');
select function_privs_are('public', 'record_auth_event',
  array['text', 'uuid', 'text', 'uuid', 'inet', 'text', 'text'], 'anon', array[]::text[],
  'anonymous callers cannot record auth events (no fake failed logins)');

create temp table ev as
select public.record_auth_event('login_failed', null, '  Someone@Example.COM ', null,
         '203.0.113.7', repeat('x', 600), 'req-123') as id;

select results_eq(
  $$ select event, email::text, host(ip), length(user_agent), request_id
     from audit.auth_events where id = (select id from ev) $$,
  $$ values ('login_failed', 'someone@example.com', '203.0.113.7', 512, 'req-123') $$,
  'events store a normalised email, the IP, a capped user agent and the request id'
);
select throws_ok(
  $$ select public.record_auth_event('hacked') $$,
  '23514', null, 'unknown event types are rejected'
);
select throws_ok(
  $$ select public.record_auth_event('login') $$,
  '23514', null, 'an event needs a user or an email'
);

select * from finish();
rollback;
