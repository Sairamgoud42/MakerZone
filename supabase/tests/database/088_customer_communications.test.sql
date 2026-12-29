-- Task 11.6: contact / communication history (migration 20270107090000).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(54);

-- A owns T1 · S is staff (logs, removes only their own) · M manages a branch
-- (removes anyone's) · I is an inventory manager (no CRM) · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000008801', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000008802', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000008803', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000008804', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000008805', 'i@example.com', now());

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

-- Logs a contact with Priya of T1 and keeps its id under p_name.
create function pg_temp.log(p_name text, p_contact jsonb) returns void language plpgsql as $$
begin
  insert into ids values (p_name, public.log_customer_contact(pg_temp.id('t1'), pg_temp.id('priya'), p_contact));
end;
$$;
grant execute on function pg_temp.log(text, jsonb) to authenticated;
-- Priya's history, p_limit at a time: "message:sms:appointment.reminder:sent", "contact:call:no_answer".
create function pg_temp.history(p_limit integer default 50, p_before jsonb default null)
returns text[] language sql stable as $$
  select array(
    select i ->> 'kind' || ':' || (i ->> 'channel') || ':'
           || coalesce(i ->> 'event_key', i ->> 'outcome', i ->> 'direction') || coalesce(':' || (i ->> 'status'), '')
    from jsonb_array_elements(public.customer_communications(pg_temp.id('t1'), pg_temp.id('priya'),
      (p_before ->> 'at')::timestamptz, (p_before ->> 'id')::uuid, p_limit) -> 'items') i)
$$;
grant execute on function pg_temp.history(integer, jsonb) to authenticated;
-- The customer a message to p_phone / p_email of p_tenant was linked to.
create function pg_temp.sent(p_tenant text, p_event text, p_channel text, p_phone text, p_email text,
  p_user uuid default null, p_customer uuid default null) returns uuid language sql as $$
  insert into public.notifications
    (tenant_id, event_key, channel, recipient_user_id, recipient_email, recipient_phone, customer_id)
  values (pg_temp.id(p_tenant), p_event, p_channel, p_user, p_email, p_phone, p_customer)
  returning customer_id
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008801'); end $$;
insert into ids values ('t1', public.provision_tenant('comms-one', 'One', 'One', 'salon', p_plan_key => 'professional'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008802'); end $$;
insert into ids values ('t2', public.provision_tenant('comms-two', 'Two', 'Two', 'salon', p_plan_key => 'professional'));
reset role;

insert into ids values ('s', gen_random_uuid()), ('m', gen_random_uuid()), ('i', gen_random_uuid()),
                       ('priya', gen_random_uuid()), ('ravi', gen_random_uuid()), ('gone', gen_random_uuid()),
                       ('zoya', gen_random_uuid());
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  (pg_temp.id('s'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000008803', true, now()),
  (pg_temp.id('m'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000008804', true, now()),
  (pg_temp.id('i'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000008805', true, now());
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, pg_temp.id(m.who), r.id
from public.roles r join (values ('staff', 's'), ('branch_manager', 'm'), ('inventory_manager', 'i')) m (key, who)
  on m.key = r.key
where r.tenant_id = pg_temp.id('t1');
-- Zoya, of the other business, has Priya's number.
insert into public.customers (id, tenant_id, full_name, phone_e164, email, deleted_at) values
  (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya', '+919800000001', 'priya@example.com', null),
  (pg_temp.id('ravi'), pg_temp.id('t1'), 'Ravi', '+919800000002', null, null),
  (pg_temp.id('gone'), pg_temp.id('t1'), 'Gone', '+919800000009', null, now()),
  (pg_temp.id('zoya'), pg_temp.id('t2'), 'Zoya', '+919800000001', null, null);
update public.profiles set full_name = 'Asha' where user_id = '00000000-0000-0000-0000-000000008801';
update public.profiles set full_name = 'Sita' where user_id = '00000000-0000-0000-0000-000000008803';

-- ── Linking messages to customers ──────────────────────────────────────────
select ok(not has_table_privilege('authenticated', 'public.customer_contacts', 'select, insert, update, delete')
  and has_column_privilege('authenticated', 'public.notifications', 'customer_id', 'select')
  and not has_column_privilege('authenticated', 'public.notifications', 'customer_id', 'update'),
  'contacts are only read and written through the functions; a message''s customer can be read');
select is(pg_temp.sent('t1', 'appointment.reminder', 'sms', '+919800000001', null), pg_temp.id('priya'),
  'an SMS is linked to the customer with its number');
select is(pg_temp.sent('t2', 'appointment.reminder', 'whatsapp', '+919800000001', null), pg_temp.id('zoya'),
  'in its own business only');
select is(pg_temp.sent('t1', 'booking.received', 'email', null, 'PRIYA@Example.com'), pg_temp.id('priya'),
  'an email to the customer''s address, whatever its case');
select is(pg_temp.sent('t1', 'appointment.reminder', 'sms', '+919800000007', null), null,
  'a number no customer has is linked to nobody');
select is(pg_temp.sent('t1', 'appointment.reminder', 'sms', '+919800000009', null), null, 'nor a deleted customer''s');
select is(pg_temp.sent('t1', 'subscription.trial_ending', 'email', null, 'priya@example.com'), null,
  'the business''s own emails are not a customer''s, even to the same address');
select is(pg_temp.sent('t1', 'appointment.reminder', 'email', null, null, '00000000-0000-0000-0000-000000008801'), null,
  'nor a team member''s');
select is(pg_temp.sent('t1', 'appointment.reminder', 'sms', '+919800000001', null, p_customer => pg_temp.id('ravi')),
  pg_temp.id('ravi'), 'a customer given is kept');
select ok(app_private.notification_customer(pg_temp.id('t1'), 'customer.login_code', null, null, 'priya@EXAMPLE.com')
  = pg_temp.id('priya'), 'the same lookup fills in the messages already sent');

-- The history so far: one sent and delivered, one queued for tomorrow, one
-- cancelled. The SMS and email reminders go out at the same moment (the SMS
-- has the larger id, so comes first).
delete from public.notifications where tenant_id = pg_temp.id('t1');
insert into public.notifications
  (id, tenant_id, event_key, channel, recipient_phone, recipient_email, status, send_at, sent_at, payload)
values
  (gen_random_uuid(), pg_temp.id('t1'), 'booking.received', 'email', null, 'priya@example.com', 'delivered',
   now() - interval '3 days', now() - interval '3 days' + interval '1 minute', '{"code": "secret"}'),
  ('00000000-0000-0000-0000-00000000ff02', pg_temp.id('t1'), 'appointment.reminder', 'sms', '+919800000001', null,
   'sent', now() - interval '1 day', now() - interval '1 day', '{}'),
  ('00000000-0000-0000-0000-00000000ff01', pg_temp.id('t1'), 'appointment.reminder', 'email', null,
   'priya@example.com', 'sent', now() - interval '1 day', now() - interval '1 day', '{}'),
  (gen_random_uuid(), pg_temp.id('t1'), 'appointment.reminder', 'whatsapp', '+919800000001', null, 'queued',
   now() + interval '1 day', null, '{}'),
  (gen_random_uuid(), pg_temp.id('t1'), 'appointment.reminder', 'sms', '+919800000001', null, 'cancelled',
   now() - interval '2 days', null, '{}'),
  (gen_random_uuid(), pg_temp.id('t1'), 'appointment.reminder', 'sms', '+919800000002', null, 'sent',
   now() - interval '1 hour', now() - interval '1 hour', '{}');

-- ── Logging a contact ──────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008803'); end $$;
select lives_ok($$select pg_temp.log('missed', jsonb_build_object('channel', 'call', 'outcome', 'no_answer',
  'note', '  Rang about the colour  ', 'contacted_at', now() - interval '2 hours'))$$, 'staff log a call');
reset role;
select results_eq(
  $$ select channel, direction, outcome, note, author_name, created_by::text, contacted_at <= now() - interval '2 hours'
     from public.customer_contacts where id = pg_temp.id('missed') $$,
  $$ values ('call', 'outbound', 'no_answer', 'Rang about the colour', 'Sita',
             '00000000-0000-0000-0000-000000008803', true) $$,
  'with who logged it and when it happened');
select is(
  (select changes from audit.logs where action = 'customer.contact_logged' and entity_id = pg_temp.id('priya')::text),
  jsonb_build_object('contact_id', pg_temp.id('missed'), 'channel', 'call', 'direction', 'outbound',
                     'outcome', 'no_answer'),
  'audited, without the note');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008803'); end $$;
select lives_ok($$select pg_temp.log('rang_back', '{"channel": "call", "direction": "inbound", "outcome": "reached", "note": " "}')$$,
  'a call the customer made');
reset role;
select is((select note from public.customer_contacts where id = pg_temp.id('rang_back')), null, 'a blank note is none');
select is((select contacted_at > now() - interval '1 minute' from public.customer_contacts where id = pg_temp.id('rang_back')),
  true, 'it happened now unless said');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008803'); end $$;
select lives_ok($$select pg_temp.log('visit', jsonb_build_object('channel', 'in_person', 'note', 'Came in to pick a shade',
  'contacted_at', now() - interval '30 minutes'))$$,
  'a visit, with no outcome');
select throws_ok($$select pg_temp.log('x', '{"channel": "call", "by": "me"}')$$, '22023', null, 'nothing unknown');
select throws_ok($$select pg_temp.log('x', '{"channel": "fax"}')$$, '22023',
  'channel: choose call, sms, whatsapp, email, in_person or other', 'a channel it knows');
select throws_ok($$select pg_temp.log('x', '{}')$$, '22023',
  'channel: choose call, sms, whatsapp, email, in_person or other', 'and needs one');
select throws_ok($$select pg_temp.log('x', '{"channel": "call", "direction": "sideways"}')$$, '22023',
  'direction: choose outbound or inbound', 'made or received');
select throws_ok($$select pg_temp.log('x', '{"channel": "sms", "outcome": "reached"}')$$, '22023',
  'outcome: only for a call', 'only a call has an outcome');
select throws_ok($$select pg_temp.log('x', '{"channel": "call", "outcome": "great"}')$$, '22023',
  'outcome: choose reached, no_answer, busy, left_message or wrong_number', 'one it knows');
select throws_ok($$select pg_temp.log('x', jsonb_build_object('channel', 'other', 'note', repeat('n', 1001)))$$, '22023',
  'note: at most 1000 characters', 'a note of 1000 characters at most');
select throws_ok($$select pg_temp.log('x', jsonb_build_object('channel', 'call', 'contacted_at', now() + interval '1 hour'))$$,
  '22023', 'contacted_at: it can''t be in the future', 'not ahead');
select throws_ok($$select pg_temp.log('x', jsonb_build_object('channel', 'call', 'contacted_at', now() - interval '13 months'))$$,
  '22023', 'contacted_at: at most a year ago', 'nor long ago');
select throws_ok($$select pg_temp.log('x', '{"channel": "call", "contacted_at": "yesterday-ish"}')$$, '22023',
  'contacted_at: expected a date and time', 'a real time');
select throws_ok($$select public.log_customer_contact(pg_temp.id('t1'), pg_temp.id('zoya'), '{"channel": "call"}')$$,
  'P0002', 'customer not found', 'not with another business''s customer');
select throws_ok($$select public.log_customer_contact(pg_temp.id('t1'), pg_temp.id('gone'), '{"channel": "call"}')$$,
  'P0002', 'customer not found', 'nor a deleted one');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008801'); end $$;
select lives_ok($$select pg_temp.log('owners', jsonb_build_object('channel', 'whatsapp', 'contacted_at', now() - interval '4 days'))$$,
  'the owner logs one too');

-- ── The history ────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008803'); end $$;
select is(pg_temp.history(),
  array['message:whatsapp:appointment.reminder:queued', 'contact:call:reached', 'contact:in_person:outbound',
        'contact:call:no_answer', 'message:sms:appointment.reminder:sent', 'message:email:appointment.reminder:sent',
        'message:email:booking.received:delivered', 'contact:whatsapp:outbound']::text[],
  'messages and logged contacts, latest first; not cancelled messages, nor other customers''');
select ok(
  (select bool_and(not (i ? 'payload') and i::text not like '%secret%')
   from jsonb_array_elements(public.customer_communications(pg_temp.id('t1'), pg_temp.id('priya')) -> 'items') i),
  'a message''s text and variables are never shown');
select results_eq(
  $$ select i ->> 'to', i ->> 'status' from jsonb_array_elements(
       public.customer_communications(pg_temp.id('t1'), pg_temp.id('priya')) -> 'items') i
     where i ->> 'kind' = 'message' and i ->> 'event_key' = 'booking.received' $$,
  $$ values ('priya@example.com', 'delivered') $$,
  'who it went to and how it went');
select results_eq(
  $$ select i ->> 'note', i ->> 'by', (i ->> 'mine')::boolean from jsonb_array_elements(
       public.customer_communications(pg_temp.id('t1'), pg_temp.id('priya')) -> 'items') i
     where i ->> 'kind' = 'contact' order by i ->> 'at' $$,
  $$ values (null, 'Asha', false), ('Rang about the colour', 'Sita', true),
            ('Came in to pick a shade', 'Sita', true), (null, 'Sita', true) $$,
  'logged contacts say who logged them, and which are the caller''s');
select is(pg_temp.history(5),
  (pg_temp.history())[1:5], 'a page at a time');
select is(
  pg_temp.history(50, public.customer_communications(pg_temp.id('t1'), pg_temp.id('priya'), p_limit => 5) -> 'next'),
  (pg_temp.history())[6:8], 'the next page starts where it stopped, even between two at the same moment');
select is(
  pg_temp.history(4, public.customer_communications(pg_temp.id('t1'), pg_temp.id('priya'), p_limit => 4) -> 'next'),
  (pg_temp.history())[5:8], 'a tie split across pages loses neither');
select is(public.customer_communications(pg_temp.id('t1'), pg_temp.id('priya'), p_limit => 8) -> 'next',
  'null'::jsonb, 'and there is no next page after the last');
select throws_ok($$select public.customer_communications(pg_temp.id('t1'), pg_temp.id('priya'), now(), null)$$, '22023',
  'before: give both its time and id', 'a page is asked for by its time and id');
select is(
  jsonb_array_length(public.customer_communications(pg_temp.id('t1'), pg_temp.id('ravi')) -> 'items'), 1,
  'each customer has their own');
select throws_ok($$select public.customer_communications(pg_temp.id('t1'), pg_temp.id('zoya'))$$, 'P0002',
  'customer not found', 'not another business''s customer');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008805'); end $$;
select throws_ok($$select public.customer_communications(pg_temp.id('t1'), pg_temp.id('priya'))$$, '42501', null,
  'without CRM access there is no history');
select throws_ok($$select public.log_customer_contact(pg_temp.id('t1'), pg_temp.id('priya'), '{"channel": "call"}')$$,
  '42501', null, 'nor logging');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008802'); end $$;
select throws_ok($$select public.customer_communications(pg_temp.id('t1'), pg_temp.id('priya'))$$, '42501', null,
  'another business sees none of it');
select is(
  (select array_agg(i ->> 'channel') from jsonb_array_elements(
     public.customer_communications(pg_temp.id('t2'), pg_temp.id('zoya')) -> 'items') i),
  array['whatsapp'], 'and its own customer with the same number has only their own');

-- ── Removing a logged contact ──────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008803'); end $$;
select lives_ok($$select public.delete_customer_contact(pg_temp.id('t1'), pg_temp.id('priya'), pg_temp.id('visit'))$$,
  'staff remove one they logged');
select ok(not ('contact:in_person:outbound' = any (pg_temp.history())), 'it leaves the history');
select throws_ok($$select public.delete_customer_contact(pg_temp.id('t1'), pg_temp.id('priya'), pg_temp.id('owners'))$$,
  '42501', null, 'but not someone else''s');
select throws_ok($$select public.delete_customer_contact(pg_temp.id('t1'), pg_temp.id('priya'), pg_temp.id('visit'))$$,
  'P0002', 'contact not found', 'nor one already removed');
select throws_ok($$select public.delete_customer_contact(pg_temp.id('t1'), pg_temp.id('ravi'), pg_temp.id('missed'))$$,
  'P0002', 'contact not found', 'nor through another customer');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008804'); end $$;
select lives_ok($$select public.delete_customer_contact(pg_temp.id('t1'), pg_temp.id('priya'), pg_temp.id('owners'))$$,
  'a manager removes anyone''s');
reset role;
select results_eq(
  $$ select l.changes ->> 'contact_id', k.deleted_by::text
     from audit.logs l join public.customer_contacts k on k.id = (l.changes ->> 'contact_id')::uuid
     where l.action = 'customer.contact_deleted' order by k.deleted_by::text $$,
  $$ values (pg_temp.id('visit')::text, '00000000-0000-0000-0000-000000008803'),
            (pg_temp.id('owners')::text, '00000000-0000-0000-0000-000000008804') $$,
  'each removal is kept and audited');
select is((select count(*)::int from public.customer_contacts where deleted_at is null), 2, 'the rest stay');
delete from public.customers where id = pg_temp.id('ravi');
select is((select count(*)::int from public.notifications where tenant_id = pg_temp.id('t1') and recipient_phone = '+919800000002'),
  1, 'a customer''s messages outlive them');

select * from finish();
rollback;
