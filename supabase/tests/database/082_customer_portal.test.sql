-- Task 10.8: the customer portal: sign-in by a code to the phone number a
-- customer booked with, their bookings, cancelling online (migration
-- 20270101090000_customer_portal).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(57);

-- A owns T1 (Main, on Asia/Kolkata) · M manages Main · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000008201', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000008202', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000008203', 'm@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;
create function pg_temp.app() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
end;
$$;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;
-- Session tokens and the like, by name.
create temp table vals (name text primary key, value text);
create function pg_temp.val(p_name text) returns text language sql stable as $$
  select value from vals where name = p_name
$$;

-- A Monday one to two weeks ahead, inside the online window.
create function pg_temp.day() returns date language sql stable as $$
  select date_trunc('week', (now() at time zone 'Asia/Kolkata') + interval '14 days')::date
$$;
-- Books Cut at Main that day ("HH:MI") as the portal does.
create function pg_temp.book(p_name text, p_time text, p_who text, p_phone text, p_email text default null)
returns jsonb language plpgsql as $$
declare
  v_r jsonb;
begin
  v_r := public.portal_book(pg_temp.id('t1'), jsonb_strip_nulls(jsonb_build_object(
    'branch_id', pg_temp.id('main'), 'service_id', pg_temp.id('cut'),
    'start_at', to_char(pg_temp.day(), 'YYYY-MM-DD') || 'T' || p_time || ':00+05:30',
    'name', p_who, 'phone', p_phone, 'email', p_email)));
  insert into ids values (p_name, (v_r ->> 'id')::uuid);
  return v_r;
end;
$$;
-- The code the number was last sent (still usable), from the queued message.
create function pg_temp.code(p_phone text) returns text language sql stable as $$
  select n.payload ->> 'code'
  from public.customer_login_codes c
  join public.notifications n on n.dedupe_key = 'customer.login_code:' || c.id
  where c.tenant_id = pg_temp.id('t1') and c.phone_e164 = p_phone and c.consumed_at is null
$$;
create function pg_temp.terms(p_name text) returns jsonb language sql stable as $$
  select x -> 'cancel'
  from jsonb_array_elements(public.customer_bookings(pg_temp.id('t1'), pg_temp.id('kiran'))) x
  where x ->> 'id' = pg_temp.id(p_name)::text
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008201'); end $$;
insert into ids values ('t1', public.provision_tenant('portal-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008202'); end $$;
insert into ids values ('t2', public.provision_tenant('portal-two', 'Two', 'Two', 'clinic'));
reset role;
do $$ begin perform pg_temp.app(); end $$;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
update public.tenant_branches set timezone = null, phone = '+919876543210' where tenant_id = pg_temp.id('t1');
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f823', pg_temp.id('t1'), '00000000-0000-0000-0000-000000008203', false, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f823', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000f823', r.id
from public.roles r where r.tenant_id = pg_temp.id('t1') and r.key = 'branch_manager';

-- Cut (30 minutes, ₹400, online); Asha does it, every day 09:00–18:00.
insert into ids values ('cut', gen_random_uuid()), ('asha', gen_random_uuid());
insert into public.services (id, tenant_id, name, duration_min, price, is_online_bookable)
values (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 400, true);
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha');
insert into public.staff_branches (tenant_id, staff_id, branch_id)
values (pg_temp.id('t1'), pg_temp.id('asha'), pg_temp.id('main'));
insert into public.staff_services (tenant_id, staff_id, service_id)
values (pg_temp.id('t1'), pg_temp.id('asha'), pg_temp.id('cut'));
insert into public.staff_availability (tenant_id, staff_id, branch_id, weekday, start_time, end_time)
select pg_temp.id('t1'), pg_temp.id('asha'), pg_temp.id('main'), d, '09:00', '18:00'
from generate_series(0, 6) d;

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'customer_login_start', array['uuid', 'text'], 'anon',
  array[]::text[], 'customers sign in through the app only');
select function_privs_are('public', 'customer_login_start', array['uuid', 'text'], 'authenticated',
  array[]::text[], 'not through the Data API');
select function_privs_are('public', 'customer_login_verify', array['uuid', 'text', 'text', 'inet', 'text'],
  'authenticated', array[]::text[], 'codes are checked by the app');
select function_privs_are('public', 'customer_session', array['uuid', 'text'], 'authenticated',
  array[]::text[], 'sessions too');
select function_privs_are('public', 'customer_bookings', array['uuid', 'uuid'], 'authenticated',
  array[]::text[], 'members can''t read a customer''s list this way');
select function_privs_are('public', 'customer_cancel_booking', array['uuid', 'uuid', 'uuid', 'text'],
  'authenticated', array[]::text[], 'nor cancel as one');
select function_privs_are('public', 'customer_cancel_booking', array['uuid', 'uuid', 'uuid', 'text'],
  'service_role', array['EXECUTE'], 'the app does');
select table_privs_are('public', 'customer_login_codes', 'authenticated', array[]::text[],
  'members never see codes');
select table_privs_are('public', 'customer_sessions', 'authenticated', array[]::text[],
  'nor sessions');

-- ── Bookings to sign in to ─────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008201'); end $$;
select lives_ok($$ select public.set_booking_policy(pg_temp.id('t1'), '{"online_booking": true}') $$,
  'the owner takes bookings online');
reset role;
do $$ begin perform pg_temp.app(); end $$;
do $$ begin
  perform pg_temp.book('k1', '10:00', 'Kiran Rao', '+919800000001', 'kiran@example.com');
  perform pg_temp.book('n1', '11:00', 'Noor', '+919800000002');
end $$;
insert into ids select 'kiran', id from public.customers where tenant_id = pg_temp.id('t1') and phone_e164 = '+919800000001';
insert into ids select 'noor', id from public.customers where tenant_id = pg_temp.id('t1') and phone_e164 = '+919800000002';
-- Booked under rules that close cancelling 30 days before: too late online.
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008201'); end $$;
do $$ begin perform public.set_booking_policy(pg_temp.id('t1'), '{"cancel_cutoff_hours": 720}'); end $$;
reset role;
do $$ begin perform pg_temp.app(); end $$;
do $$ begin perform pg_temp.book('k2', '12:00', 'Kiran Rao', '+919800000001'); end $$;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008201'); end $$;
do $$ begin perform public.set_booking_policy(pg_temp.id('t1'), '{"cancel_cutoff_hours": 24}'); end $$;
reset role;
do $$ begin perform pg_temp.app(); end $$;

-- ── Asking for a code ──────────────────────────────────────────────────────
select throws_ok($$ select public.customer_login_start(pg_temp.id('t1'), '98000 00001') $$,
  '22023', 'phone: enter a valid phone number', 'the app sends the number as +<country><number>');
select is(public.customer_login_start(pg_temp.id('t1'), '+919811111111'),
  '{"sent": false, "reason": "unknown"}'::jsonb, 'a number that never booked here gets nothing');
select is(
  (select count(*)::int from public.notifications where event_key = 'customer.login_code'),
  0, 'nothing is queued for it');
select is(public.customer_login_start(pg_temp.id('t1'), '+919800000002'),
  '{"sent": false, "reason": "unknown"}'::jsonb,
  'nor for a customer it can''t reach (no SMS or WhatsApp set up, no email)');
select is(public.customer_login_start(pg_temp.id('t1'), '+919800000001'),
  '{"sent": true, "channel": "email"}'::jsonb, 'Kiran gets one by email (SMS and WhatsApp aren''t set up)');
select results_eq(
  $$ select recipient_email::text, recipient_phone, payload ->> 'customer_name', payload ->> 'minutes',
            payload ->> 'code' ~ '^[0-9]{6}$'
     from public.notifications where tenant_id = pg_temp.id('t1') and event_key = 'customer.login_code' $$,
  $$ values ('kiran@example.com', null::text, 'Kiran Rao', '10', true) $$,
  'a 6-digit code, to the email Kiran gave');
select results_eq(
  $$ select customer_id, channel, code_hash ~ '^[0-9a-f]{64}$', expires_at = now() + interval '10 minutes'
     from public.customer_login_codes where tenant_id = pg_temp.id('t1') and phone_e164 = '+919800000001' $$,
  $$ values (pg_temp.id('kiran'), 'email', true, true) $$,
  'only its hash is kept, for 10 minutes');
select is(public.customer_login_start(pg_temp.id('t2'), '+919800000001'),
  '{"sent": false, "reason": "unknown"}'::jsonb, 'Kiran isn''t a customer of T2');

-- ── Typing it ──────────────────────────────────────────────────────────────
select is(
  public.customer_login_verify(pg_temp.id('t1'), '+919800000001',
    case when pg_temp.code('+919800000001') = '000000' then '111111' else '000000' end),
  '{"ok": false}'::jsonb, 'a wrong code');
select is(
  (select attempts::int from public.customer_login_codes
   where tenant_id = pg_temp.id('t1') and phone_e164 = '+919800000001'),
  1,
  'counts as a try');
select is(public.customer_login_verify(pg_temp.id('t2'), '+919800000001', pg_temp.code('+919800000001')),
  '{"ok": false}'::jsonb, 'the code is for T1''s site only');
insert into vals values ('code1', pg_temp.code('+919800000001'));
insert into vals
select 'token1', public.customer_login_verify(pg_temp.id('t1'), '+919800000001', pg_temp.val('code1'),
                                              '203.0.113.9', 'Mozilla/5.0') ->> 'token';
select ok(pg_temp.val('token1') ~ '^[0-9a-f]{64}$', 'the right one signs Kiran in');
select results_eq(
  $$ select customer_id, token_hash = encode(extensions.digest(pg_temp.val('token1'), 'sha256'), 'hex'),
            expires_at = now() + interval '30 days', user_agent
     from public.customer_sessions where tenant_id = pg_temp.id('t1') $$,
  $$ values (pg_temp.id('kiran'), true, true, 'Mozilla/5.0') $$,
  'for 30 days, keeping only the token''s hash');
select is(public.customer_login_verify(pg_temp.id('t1'), '+919800000001', pg_temp.val('code1')),
  '{"ok": false}'::jsonb, 'a code works once');
select results_eq(
  $$ select actor_type, entity_id, changes ->> 'channel', host(ip), user_agent from audit.logs
     where tenant_id = pg_temp.id('t1') and action = 'customer.signed_in' $$,
  $$ values ('system', pg_temp.id('kiran')::text, 'email', '203.0.113.9', 'Mozilla/5.0') $$,
  'signing in is in the audit log');

-- Five wrong tries end a code; a new code ends the one before.
do $$ begin
  perform public.customer_login_start(pg_temp.id('t1'), '+919800000001');
  insert into vals values ('code2', pg_temp.code('+919800000001'));
  for i in 1..5 loop
    perform public.customer_login_verify(pg_temp.id('t1'), '+919800000001',
      case when pg_temp.val('code2') = '000000' then '111111' else '000000' end);
  end loop;
end $$;
select is(public.customer_login_verify(pg_temp.id('t1'), '+919800000001', pg_temp.val('code2')),
  '{"ok": false}'::jsonb, 'after 5 wrong tries the code no longer works');
do $$ begin
  perform public.customer_login_start(pg_temp.id('t1'), '+919800000001');
  insert into vals values ('code3', pg_temp.code('+919800000001'));
  perform public.customer_login_start(pg_temp.id('t1'), '+919800000001');
end $$;
select is(
  public.customer_login_verify(pg_temp.id('t1'), '+919800000001', pg_temp.val('code3')) ->> 'ok',
  case when pg_temp.val('code3') = pg_temp.code('+919800000001') then 'true' else 'false' end,
  'a new code ends the one before');
select is(public.customer_login_start(pg_temp.id('t1'), '+919800000001') ->> 'sent', 'true',
  'a fifth code in the hour');
select is(public.customer_login_start(pg_temp.id('t1'), '+919800000001'),
  '{"sent": false, "reason": "too_many"}'::jsonb, 'but not a sixth');
do $$ begin
  for i in 1..4 loop perform public.customer_login_start(pg_temp.id('t1'), '+919811111111'); end loop;
end $$;
select is(public.customer_login_start(pg_temp.id('t1'), '+919811111111') ->> 'reason', 'too_many',
  'for any number (so it says nothing about who is a customer)');

-- ── The session ────────────────────────────────────────────────────────────
select is(public.customer_session(pg_temp.id('t1'), pg_temp.val('token1')),
  jsonb_build_object('customer_id', pg_temp.id('kiran'), 'name', 'Kiran Rao', 'phone', '+919800000001',
                     'email', 'kiran@example.com'),
  'the session is Kiran''s');
select is(public.customer_session(pg_temp.id('t2'), pg_temp.val('token1')), null,
  'on T1''s site only');
select is(public.customer_session(pg_temp.id('t1'), repeat('f', 64)), null, 'an unknown token is no one');
select is(public.customer_session(pg_temp.id('t1'), 'not-a-token'), null, 'nor is anything else');

-- ── My bookings ────────────────────────────────────────────────────────────
select results_eq(
  $$ select x ->> 'id', x ->> 'status', x ->> 'services', x ->> 'staff_name', x ->> 'branch_phone',
            (x ->> 'total')::numeric, x ->> 'currency'
     from jsonb_array_elements(public.customer_bookings(pg_temp.id('t1'), pg_temp.id('kiran'))) x $$,
  $$ values (pg_temp.id('k2')::text, 'booked', 'Cut', 'Asha', '+919876543210', 400.00::numeric, 'INR'),
            (pg_temp.id('k1')::text, 'booked', 'Cut', 'Asha', '+919876543210', 400.00::numeric, 'INR') $$,
  'Kiran''s bookings, newest first (not Noor''s)');
select is(pg_temp.terms('k1'),
  jsonb_build_object('allowed', true, 'reason', null, 'refund', null,
    'until', (select start_at - interval '24 hours' from public.appointments where id = pg_temp.id('k1'))),
  'k1 can be cancelled online until a day before');
select is(pg_temp.terms('k2') ->> 'reason', 'late', 'k2 is past the 30-day cut-off it was booked under');
select is(jsonb_array_length(public.customer_bookings(pg_temp.id('t2'), pg_temp.id('kiran'))), 0,
  'nothing at another business');

-- ── Cancelling online ──────────────────────────────────────────────────────
select throws_ok(
  $$ select public.customer_cancel_booking(pg_temp.id('t1'), pg_temp.id('kiran'), pg_temp.id('k2')) $$,
  'MZ025', 'it is too late to cancel online: please call the business', 'not after the cut-off');
select throws_ok(
  $$ select public.customer_cancel_booking(pg_temp.id('t1'), pg_temp.id('noor'), pg_temp.id('k1')) $$,
  'P0002', 'booking not found', 'nor someone else''s booking');
select is(
  public.customer_cancel_booking(pg_temp.id('t1'), pg_temp.id('kiran'), pg_temp.id('k1'), 'Feeling unwell') ->> 'status',
  'cancelled', 'Kiran cancels k1');
select results_eq(
  $$ select status, cancelled_reason, updated_by from public.appointments where id = pg_temp.id('k1') $$,
  $$ values ('cancelled', 'Feeling unwell', null::uuid) $$, 'cancelled, with the reason');
select results_eq(
  $$ select from_status, changed_by, changed_by_name, late from public.appointment_status_history
     where appointment_id = pg_temp.id('k1') and to_status = 'cancelled' $$,
  $$ values ('booked', null::uuid, 'The customer (online)', false) $$, 'the history says who');
select results_eq(
  $$ select actor_type, changes ->> 'by', changes ->> 'customer_id', changes ->> 'reason' from audit.logs
     where action = 'appointment.status_changed' and entity_id = pg_temp.id('k1')::text $$,
  $$ values ('system', 'customer', pg_temp.id('kiran')::text, 'Feeling unwell') $$, 'and so does the audit log');
select is(
  (select count(*)::int from public.notifications
   where tenant_id = pg_temp.id('t1') and event_key = 'booking.cancelled_online' and channel = 'in_app'
     and recipient_user_id in ('00000000-0000-0000-0000-000000008201', '00000000-0000-0000-0000-000000008203')),
  2, 'the owner and Main''s manager are told in the app');
select is(
  (select payload ->> 'customer_name' || ' · ' || (payload ->> 'link') from public.notifications
   where event_key = 'booking.cancelled_online' limit 1),
  'Kiran Rao · /calendar?branchId=' || pg_temp.id('main') || '&date=' || to_char(pg_temp.day(), 'YYYY-MM-DD'),
  'linking to that day in the calendar');
select throws_ok(
  $$ select public.customer_cancel_booking(pg_temp.id('t1'), pg_temp.id('kiran'), pg_temp.id('k1')) $$,
  'MZ025', 'this booking can''t be cancelled online', 'once cancelled, that''s it');
select is(pg_temp.terms('k1') ->> 'reason', 'status', 'and the list says why');

-- ── A paid deposit: refunded as the rules say ──────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008201'); end $$;
do $$ begin
  perform public.connect_payment_account(pg_temp.id('t1'), 'rzp_test_portal01', 'secret-portal-1');
  perform public.set_booking_policy(pg_temp.id('t1'),
    '{"deposit_type": "fixed", "deposit_value": 200, "cancel_refund_percent": 50}');
end $$;
reset role;
do $$ begin perform pg_temp.app(); end $$;
do $$
declare
  v_dep uuid;
begin
  v_dep := (pg_temp.book('k3', '14:00', 'Kiran Rao', '+919800000001') -> 'deposit' ->> 'id')::uuid;
  perform public.set_deposit_order(v_dep, 'order_k3');
  perform public.settle_deposit(v_dep, '{"id": "pay_k3", "amount_minor": 20000, "currency": "INR", "method": "upi"}');
end $$;
select is((pg_temp.terms('k3') ->> 'refund')::numeric, 100.00, 'the list says ₹100 of the ₹200 would come back');
select is(
  (public.customer_cancel_booking(pg_temp.id('t1'), pg_temp.id('kiran'), pg_temp.id('k3'))
    #> '{deposit}') - 'currency',
  '{"amount": 200.00, "status": "refunding", "refund_amount": 100.00, "refund_reason": "cancelled"}'::jsonb,
  'cancelled online: half the deposit is to be refunded');
select is(
  (select x ->> 'id' from jsonb_array_elements(public.deposit_refunds_due(10, pg_temp.id('t1'), pg_temp.id('k3'))) x),
  (select id::text from public.appointment_deposits where appointment_id = pg_temp.id('k3')),
  'the app refunds it straight after');

-- ── Signing out, and when the session ends ─────────────────────────────────
do $$ begin perform public.customer_logout(pg_temp.id('t1'), pg_temp.val('token1')); end $$;
select is(public.customer_session(pg_temp.id('t1'), pg_temp.val('token1')), null, 'signed out');
update public.customers set email = 'noor@example.com' where id = pg_temp.id('noor');
do $$ begin
  perform public.customer_login_start(pg_temp.id('t1'), '+919800000002');
  insert into vals select 'token2', public.customer_login_verify(pg_temp.id('t1'), '+919800000002',
    pg_temp.code('+919800000002')) ->> 'token';
end $$;
select is(public.customer_session(pg_temp.id('t1'), pg_temp.val('token2')) ->> 'name', 'Noor',
  'Noor signs in once an email is on file');
update public.tenant_modules set is_enabled = false where tenant_id = pg_temp.id('t1') and module_key = 'appointments';
select is(public.customer_session(pg_temp.id('t1'), pg_temp.val('token2')), null,
  'no one is signed in while the business''s bookings are off');
select throws_ok($$ select public.customer_login_start(pg_temp.id('t1'), '+919800000002') $$,
  'P0002', 'this business takes no online bookings', 'nor can sign in');
update public.tenant_modules set is_enabled = true where tenant_id = pg_temp.id('t1') and module_key = 'appointments';
update public.customers set deleted_at = now() where id = pg_temp.id('noor');
select is(public.customer_session(pg_temp.id('t1'), pg_temp.val('token2')), null,
  'nor a customer the business deleted');

-- ── Table rules ────────────────────────────────────────────────────────────
select throws_ok(
  $$ insert into public.customer_login_codes (tenant_id, phone_e164, customer_id, channel, code_hash, expires_at)
     values (pg_temp.id('t1'), '+919800000001', pg_temp.id('kiran'), 'pigeon', 'x', now()) $$,
  '23514', null, 'codes go by SMS, WhatsApp or email');

select * from finish();
rollback;
