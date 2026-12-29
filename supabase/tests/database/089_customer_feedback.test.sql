-- Task 11.7: customer feedback (migration 20270108090000).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(60);

-- A owns T1 (Professional: CRM) · S is staff (reads feedback, can't change
-- the settings) · M manages a branch (changes them) · I is an inventory
-- manager (no CRM) · B owns T2 (Starter: no CRM).
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000008901', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000008902', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000008903', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000008904', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000008905', 'i@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert, delete on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;

-- An appointment of p_tenant written directly: Cut then Colour, 30 minutes each, with p_staff.
create function pg_temp.place(p_name text, p_start timestamptz, p_customer text, p_tenant text default 't1',
                              p_staff text default 'asha')
returns void language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
  v_t  uuid := pg_temp.id(p_tenant);
begin
  insert into ids values (p_name, v_id);
  insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at, status)
  values (v_id, v_t, (select id from public.tenant_branches where tenant_id = v_t and is_default),
          pg_temp.id(p_customer), pg_temp.id(p_staff), p_start, p_start + interval '1 hour', 'checked_in');
  insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id, start_at,
                                           end_at, price)
  select v_t, v_id, s.o, pg_temp.id(s.name || '_' || p_tenant), pg_temp.id(p_staff),
         p_start + (s.o - 1) * interval '30 minutes', p_start + s.o * interval '30 minutes', 400
  from unnest(array['cut', 'colour']) with ordinality as s (name, o);
end;
$$;
create function pg_temp.status(p_name text, p_status text) returns void language sql as $$
  update public.appointments set status = p_status where id = pg_temp.id(p_name)
$$;
-- The request of an appointment and its messages: "email queued", "sms queued".
create function pg_temp.messages(p_name text) returns text[] language sql stable as $$
  select array(select n.channel || ' ' || n.status
               from public.appointment_feedback f
               join public.notifications n on n.tenant_id = f.tenant_id
                 and n.dedupe_key = any (app_private.feedback_dedupe_keys(f.id))
               where f.appointment_id = pg_temp.id(p_name) order by n.channel)
$$;
-- The token in the link sent for an appointment.
create function pg_temp.token(p_name text) returns text language sql stable as $$
  select n.payload ->> 'token'
  from public.appointment_feedback f
  join public.notifications n on n.tenant_id = f.tenant_id and n.dedupe_key = any (app_private.feedback_dedupe_keys(f.id))
  where f.appointment_id = pg_temp.id(p_name)
  limit 1
$$;
grant execute on function pg_temp.token(text) to authenticated;
create function pg_temp.answer(p_name text, p_feedback jsonb) returns void language sql as $$
  select public.submit_feedback(pg_temp.id('t1'), pg_temp.token(p_name), p_feedback)
$$;
create function pg_temp.list(p_customer text default null, p_rating integer default null, p_limit integer default 25)
returns jsonb language sql stable as $$
  select public.list_feedback(pg_temp.id('t1'), pg_temp.id(p_customer), p_rating, p_limit)
$$;
grant execute on function pg_temp.list(text, integer, integer) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008901'); end $$;
insert into ids values ('t1', public.provision_tenant('feedback-one', 'One', 'One', 'salon', p_plan_key => 'professional'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008902'); end $$;
insert into ids values ('t2', public.provision_tenant('feedback-two', 'Two', 'Two', 'salon', p_plan_key => 'starter'));
reset role;
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id in (pg_temp.id('t1'), pg_temp.id('t2'));
update public.tenant_branches set name = 'Indiranagar' where tenant_id = pg_temp.id('t1') and is_default;

insert into ids values ('s', gen_random_uuid()), ('m', gen_random_uuid()), ('i', gen_random_uuid()),
  ('priya', gen_random_uuid()), ('ravi', gen_random_uuid()), ('zoya', gen_random_uuid()),
  ('cut_t1', gen_random_uuid()), ('colour_t1', gen_random_uuid()), ('cut_t2', gen_random_uuid()),
  ('colour_t2', gen_random_uuid()), ('asha', gen_random_uuid()), ('noor', gen_random_uuid());
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  (pg_temp.id('s'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000008903', true, now()),
  (pg_temp.id('m'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000008904', true, now()),
  (pg_temp.id('i'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000008905', true, now());
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, pg_temp.id(m.who), r.id
from public.roles r join (values ('staff', 's'), ('branch_manager', 'm'), ('inventory_manager', 'i')) m (key, who)
  on m.key = r.key
where r.tenant_id = pg_temp.id('t1');
insert into public.customers (id, tenant_id, full_name, email, phone_e164) values
  (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya', 'priya@example.com', '+919800000001'),
  (pg_temp.id('ravi'), pg_temp.id('t1'), 'Ravi', null, '+919800000002'),
  (pg_temp.id('zoya'), pg_temp.id('t2'), 'Zoya', 'zoya@example.com', null);
insert into public.services (id, tenant_id, name, duration_min, price) values
  (pg_temp.id('cut_t1'), pg_temp.id('t1'), 'Cut', 30, 400), (pg_temp.id('colour_t1'), pg_temp.id('t1'), 'Colour', 30, 400),
  (pg_temp.id('cut_t2'), pg_temp.id('t2'), 'Cut', 30, 400), (pg_temp.id('colour_t2'), pg_temp.id('t2'), 'Colour', 30, 400);
insert into public.staff (id, tenant_id, display_name) values
  (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha'), (pg_temp.id('noor'), pg_temp.id('t2'), 'Noor');

select pg_temp.place('first', '2026-12-28 05:00+00', 'priya');
select pg_temp.place('again', '2026-12-28 07:00+00', 'priya');
select pg_temp.place('ravis', '2026-12-28 09:00+00', 'ravi');
select pg_temp.place('zoyas', '2026-12-28 05:00+00', 'zoya', 't2', 'noor');

-- ── Privileges and settings ────────────────────────────────────────────────
select ok(not has_table_privilege('authenticated', 'public.appointment_feedback', 'select, insert, update, delete')
  and not has_table_privilege('authenticated', 'public.feedback_settings', 'select, insert, update, delete')
  and not has_table_privilege('anon', 'public.appointment_feedback', 'select'),
  'requests, answers and settings are only reached through the functions');
select ok(not has_function_privilege('authenticated', 'public.feedback_request(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.submit_feedback(uuid, text, jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.submit_feedback(uuid, text, jsonb)', 'execute'),
  'the site''s functions are for the service role only');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008903'); end $$;
select is(public.get_feedback_settings(pg_temp.id('t1')), '{"enabled": false, "delay_hours": 2}'::jsonb,
  'a business doesn''t ask until it turns it on');
reset role;
select pg_temp.status('first', 'completed');
select is((select count(*)::int from public.appointment_feedback), 0, 'so a completed visit asks nothing');
select pg_temp.status('first', 'checked_in');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008903'); end $$;
select throws_ok($$select public.set_feedback_settings(pg_temp.id('t1'), '{"enabled": true}')$$, '42501', null,
  'staff can''t turn it on');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008904'); end $$;
select throws_ok($$select public.set_feedback_settings(pg_temp.id('t1'), '{"delay_hours": 73}')$$, '22023',
  'delay_hours: choose 0 to 72 hours', 'within three days');
select throws_ok($$select public.set_feedback_settings(pg_temp.id('t1'), '{"delay_hours": 1.5}')$$, '22023',
  'delay_hours: choose 0 to 72 hours', 'in whole hours');
select throws_ok($$select public.set_feedback_settings(pg_temp.id('t1'), '{"enabled": "yes"}')$$, '22023',
  'enabled: expected true or false', 'on or off');
select throws_ok($$select public.set_feedback_settings(pg_temp.id('t1'), '{"channel": "sms"}')$$, '22023', null,
  'nothing unknown');
select is(public.set_feedback_settings(pg_temp.id('t1'), '{"enabled": true, "delay_hours": 3}'),
  '{"enabled": true, "delay_hours": 3}'::jsonb, 'a manager turns it on, 3 hours after the visit');
select is(public.set_feedback_settings(pg_temp.id('t1'), '{"delay_hours": 3}'),
  '{"enabled": true, "delay_hours": 3}'::jsonb, 'a change keeps what isn''t sent');
reset role;
select is(
  (select changes from audit.logs where action = 'feedback.settings_changed' and tenant_id = pg_temp.id('t1')
   order by occurred_at, (changes -> 'before' ->> 'enabled') limit 1),
  '{"before": {"enabled": false, "delay_hours": 2}, "after": {"enabled": true, "delay_hours": 3}}'::jsonb,
  'changes are audited');

-- ── Asking ─────────────────────────────────────────────────────────────────
select pg_temp.status('first', 'completed');
select is(pg_temp.messages('first'), array['email queued'],
  'a completed visit asks by email (SMS and WhatsApp wait for their templates to be registered)');
select results_eq(
  $$ select f.customer_id, f.requested_at between now() + interval '3 hours' - interval '1 second'
                                              and now() + interval '3 hours',
            f.expires_at = f.requested_at + interval '30 days', f.rating
     from public.appointment_feedback f where f.appointment_id = pg_temp.id('first') $$,
  $$ values (pg_temp.id('priya'), true, true, null::smallint) $$,
  'the request goes out 3 hours later, and its link works for 30 days');
select results_eq(
  $$ select n.recipient_email::text, n.customer_id, n.send_at = f.requested_at, n.payload ->> 'customer_name',
            n.payload ->> 'services', n.payload ->> 'date', n.payload ->> 'branch_name', n.payload ? 'contact'
     from public.appointment_feedback f
     join public.notifications n on n.dedupe_key = any (app_private.feedback_dedupe_keys(f.id))
     where f.appointment_id = pg_temp.id('first') $$,
  $$ values ('priya@example.com', pg_temp.id('priya'), true, 'Priya', 'Cut, Colour', 'Monday, 28 December 2026',
             'Indiranagar', false) $$,
  'to the customer, about that visit, in the branch''s time zone, and part of their contact history');
select ok(pg_temp.token('first') ~ '^[A-Za-z0-9_-]{32}$'
  and (select token_hash from public.appointment_feedback where appointment_id = pg_temp.id('first'))
      = encode(extensions.digest(pg_temp.token('first'), 'sha256'), 'hex'),
  'the link has a random token, and only its hash is kept');
select ok((select body from public.notification_templates where tenant_id is null
           and event_key = 'appointment.feedback_request' and channel = 'email')
          like '%{{site_url}}/feedback/{{token}}%', 'the email links to the business''s site');
select pg_temp.status('again', 'completed');
select is(pg_temp.messages('again'), '{}'::text[], 'a customer asked in the last 7 days isn''t asked again');
select pg_temp.status('ravis', 'completed');
select is((select count(*)::int from public.appointment_feedback where customer_id = pg_temp.id('ravi')), 0,
  'nor one who can''t be reached (no email; SMS not ready)');
select pg_temp.status('ravis', 'checked_in');
-- SMS turned on, with its template registered.
insert into public.tenant_notification_channels (tenant_id, channel, is_enabled) values (pg_temp.id('t1'), 'sms', true);
update public.notification_templates set provider_template_id = 'dlt-feedback'
where tenant_id is null and event_key = 'appointment.feedback_request' and channel = 'sms';
select pg_temp.status('ravis', 'completed');
select is(pg_temp.messages('ravis'), array['sms queued'], 'then by SMS');
select is((select recipient_phone from public.notifications n join public.appointment_feedback f
             on n.dedupe_key = any (app_private.feedback_dedupe_keys(f.id))
           where f.appointment_id = pg_temp.id('ravis')), '+919800000002', 'to their number');

-- No longer completed: the unanswered request goes.
select pg_temp.status('first', 'checked_in');
select is((select count(*)::int from public.appointment_feedback where appointment_id = pg_temp.id('first')), 0,
  'a visit no longer completed loses its request');
select is((select array_agg(status) from public.notifications where tenant_id = pg_temp.id('t1')
           and event_key = 'appointment.feedback_request' and recipient_email = 'priya@example.com'),
  array['cancelled'], 'and its message is cancelled');
select pg_temp.status('first', 'completed');
select is(pg_temp.messages('first'), array['email queued', 'sms queued'],
  'completed again, it asks again: by email and, now, SMS');

-- Another business without the CRM module asks nothing, even turned on.
insert into public.feedback_settings (tenant_id, is_enabled, delay_hours) values (pg_temp.id('t2'), true, 0);
select pg_temp.status('zoyas', 'completed');
select is((select count(*)::int from public.appointment_feedback where tenant_id = pg_temp.id('t2')), 0,
  'feedback needs the CRM module');

-- ── The link ───────────────────────────────────────────────────────────────
select results_eq(
  $$ select r ->> 'business_name', r ->> 'branch_name', r ->> 'date', r ->> 'services', r -> 'rating',
            (r ->> 'open')::boolean
     from (select public.feedback_request(pg_temp.id('t1'), pg_temp.token('first')) r) x $$,
  $$ values ('One', 'Indiranagar', 'Monday, 28 December 2026', 'Cut, Colour', 'null'::jsonb, true) $$,
  'the link shows the visit it is about');
select throws_ok($$select public.feedback_request(pg_temp.id('t1'), 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6')$$, 'P0002',
  'feedback link not found', 'a made-up token finds nothing');
select throws_ok($$select public.feedback_request(pg_temp.id('t1'), 'short')$$, 'P0002', 'feedback link not found',
  'nor a malformed one');
select throws_ok($$select public.feedback_request(pg_temp.id('t2'), pg_temp.token('first'))$$, 'P0002',
  'feedback link not found', 'nor another business''s site');
select throws_ok($$select pg_temp.answer('first', '{"rating": 6}')$$, '22023', 'rating: choose 1 to 5 stars',
  'one to five stars');
select throws_ok($$select pg_temp.answer('first', '{"rating": "5"}')$$, '22023', 'rating: choose 1 to 5 stars',
  'as a number');
select throws_ok($$select pg_temp.answer('first', '{"comment": "Nice"}')$$, '22023', 'rating: choose 1 to 5 stars',
  'a rating is needed');
select throws_ok($$select pg_temp.answer('first', jsonb_build_object('rating', 4, 'comment', repeat('x', 1001)))$$,
  '22023', 'comment: at most 1000 characters', 'a comment of 1000 characters at most');
select throws_ok($$select pg_temp.answer('first', '{"rating": 4, "name": "P"}')$$, '22023', null, 'nothing unknown');
select lives_ok($$select pg_temp.answer('first', '{"rating": 4, "comment": "  Lovely colour  "}')$$,
  'the customer answers');
select results_eq(
  $$ select rating, comment, submitted_at is not null from public.appointment_feedback
     where appointment_id = pg_temp.id('first') $$,
  $$ values (4::smallint, 'Lovely colour', true) $$, 'with a rating and a comment');
select lives_ok($$select pg_temp.answer('first', '{"rating": 5, "comment": " "}')$$, 'and may change it');
select results_eq(
  $$ select r -> 'rating', r -> 'comment' from (select public.feedback_request(pg_temp.id('t1'), pg_temp.token('first')) r) x $$,
  $$ values ('5'::jsonb, 'null'::jsonb) $$, 'the link shows the answer given');
select lives_ok($$select pg_temp.answer('ravis', '{"rating": 2, "comment": "Kept waiting"}')$$,
  'a link works before its message is sent too');
select is(pg_temp.messages('ravis'), array['sms cancelled'], 'and then the message isn''t sent: it has its answer');
update public.appointment_feedback set expires_at = now() - interval '1 minute', requested_at = now() - interval '31 days'
where appointment_id = pg_temp.id('ravis');
select is((public.feedback_request(pg_temp.id('t1'), pg_temp.token('ravis')) ->> 'open')::boolean, false,
  'a link 30 days old is closed');
select throws_ok($$select pg_temp.answer('ravis', '{"rating": 1}')$$, 'MZ028', 'this link has expired',
  'and its answer can''t change');
-- Priya answered first.
update public.appointment_feedback set requested_at = now() - interval '1 hour', submitted_at = now() - interval '10 minutes'
where appointment_id = pg_temp.id('first');

-- ── For the team ───────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008903'); end $$;
select is(
  (select array_agg(i ->> 'customer_name' || ' ' || (i ->> 'rating') order by o)
   from jsonb_array_elements(pg_temp.list() -> 'items') with ordinality t (i, o)),
  array['Ravi 2', 'Priya 5'], 'answers, latest first');
select results_eq(
  $$ select i ->> 'services', i ->> 'branch_name', i -> 'comment', (i ->> 'visit_at')::timestamptz
     from jsonb_array_elements(pg_temp.list() -> 'items') i where i ->> 'customer_name' = 'Priya' $$,
  $$ values ('Cut, Colour', 'Indiranagar', 'null'::jsonb, '2026-12-28 05:00+00'::timestamptz) $$,
  'with the visit they are about');
select is(pg_temp.list() -> 'summary',
  '{"asked": 2, "answered": 2, "average": 3.5, "ratings": [0, 1, 0, 0, 1]}'::jsonb,
  'and a summary: asked, answered, the average and how many of each rating');
select is(pg_temp.list(p_rating => 2) -> 'total', '1'::jsonb, 'one rating at a time');
select is(pg_temp.list(p_rating => 2) -> 'summary' -> 'answered', '2'::jsonb, 'the summary is of every rating');
select is(pg_temp.list('priya') -> 'summary',
  '{"asked": 1, "answered": 1, "average": 5.0, "ratings": [0, 0, 0, 0, 1]}'::jsonb, 'or of one customer');
select is(jsonb_array_length(pg_temp.list(p_limit => 1) -> 'items'), 1, 'a page at a time');
select is(pg_temp.list(p_limit => 1) -> 'total', '2'::jsonb, 'with the total');
select throws_ok($$select pg_temp.list(p_rating => 0)$$, '22023', 'rating: choose 1 to 5', 'a rating it knows');
select throws_ok($$select public.list_feedback(pg_temp.id('t1'), pg_temp.id('zoya'))$$, 'P0002', 'customer not found',
  'not another business''s customer');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008905'); end $$;
select throws_ok($$select pg_temp.list()$$, '42501', null, 'without CRM access there is none');
select throws_ok($$select public.get_feedback_settings(pg_temp.id('t1'))$$, '42501', null, 'nor the settings');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008902'); end $$;
select throws_ok($$select pg_temp.list()$$, '42501', null, 'another business sees none of it');
reset role;

-- ── A deleted customer ─────────────────────────────────────────────────────
update public.appointment_feedback set expires_at = now() + interval '1 day' where appointment_id = pg_temp.id('ravis');
update public.notifications set status = 'queued'
where dedupe_key = any (select unnest(app_private.feedback_dedupe_keys(id)) from public.appointment_feedback
                        where appointment_id = pg_temp.id('ravis'));
update public.customers set deleted_at = now() where id = pg_temp.id('ravi');
select is(pg_temp.messages('ravis'), array['sms cancelled'], 'a deleted customer''s request isn''t sent');
select throws_ok($$select public.feedback_request(pg_temp.id('t1'), pg_temp.token('ravis'))$$, 'P0002',
  'feedback link not found', 'and its link finds nothing');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008903'); end $$;
select is(pg_temp.list() -> 'total', '1'::jsonb, 'their answers are left out');
reset role;
delete from public.appointments where id = pg_temp.id('again');
select is((select count(*)::int from public.appointment_feedback where appointment_id = pg_temp.id('first')), 1,
  'others stay');
delete from public.appointment_services where appointment_id = pg_temp.id('first');
delete from public.appointments where id = pg_temp.id('first');
select is((select count(*)::int from public.appointment_feedback where appointment_id = pg_temp.id('first')), 0,
  'a deleted appointment takes its feedback with it');

select * from finish();
rollback;
