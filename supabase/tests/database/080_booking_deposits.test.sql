-- Task 10.6: booking deposits (migration 20261230090000_booking_deposits).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(101);

-- A owns T1 (Main, on Asia/Kolkata) · M manages Main · S is Staff at Main · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000008001', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000008002', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000008003', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000008004', 's@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;
-- Back to the app (the service role's side): no one signed in.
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

-- What each booking (or billing) returned.
create temp table results (name text primary key, r jsonb);
grant select, insert on results to authenticated;
create function pg_temp.r(p_name text) returns jsonb language sql stable as $$
  select r from results where name = p_name
$$;
grant execute on function pg_temp.r(text) to authenticated;

-- The day booked: a Monday one to two weeks ahead, inside the online window.
create function pg_temp.day() returns date language sql stable as $$
  select date_trunc('week', (now() at time zone 'Asia/Kolkata') + interval '14 days')::date
$$;
-- Books Cut at Main that day ("HH:MI"), as the portal does.
create function pg_temp.book(p_name text, p_time text, p_customer text, p_phone text, p_email text default null)
returns void language plpgsql as $$
declare
  v_r jsonb;
begin
  v_r := public.portal_book(pg_temp.id('t1'), jsonb_strip_nulls(jsonb_build_object(
    'branch_id', pg_temp.id('main'), 'service_id', pg_temp.id('cut'),
    'start_at', to_char(pg_temp.day(), 'YYYY-MM-DD') || 'T' || p_time || ':00+05:30',
    'name', p_customer, 'phone', p_phone, 'email', p_email)));
  insert into results values (p_name, v_r);
  insert into ids values (p_name, (v_r ->> 'id')::uuid);
end;
$$;
-- The booking's deposit.
create function pg_temp.dep(p_name text) returns uuid language sql stable as $$
  select id from public.appointment_deposits where appointment_id = pg_temp.id(p_name)
$$;
grant execute on function pg_temp.dep(text) to authenticated;
-- A payment of the order, as Razorpay lists it.
create function pg_temp.pay(p_id text, p_minor bigint) returns jsonb language sql immutable as $$
  select jsonb_build_object('id', p_id, 'amount_minor', p_minor, 'currency', 'INR', 'method', 'upi')
$$;
-- What a booking at that price pays under such a rule.
create function pg_temp.amount(p_type text, p_value numeric, p_price numeric) returns numeric
language plpgsql as $$
declare
  v public.booking_policies;
begin
  v := app_private.default_booking_policy(null);
  v.deposit_type := p_type;
  v.deposit_value := p_value;
  return app_private.deposit_amount(v, p_price);
end;
$$;
-- The version as it is now.
create function pg_temp.v(p_name text) returns integer language sql stable as $$
  select version from public.appointments where id = pg_temp.id(p_name)
$$;
grant execute on function pg_temp.v(text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008001'); end $$;
insert into ids values ('t1', public.provision_tenant('deposit-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008002'); end $$;
insert into ids values ('t2', public.provision_tenant('deposit-two', 'Two', 'Two', 'clinic'));
reset role;
do $$ begin perform pg_temp.app(); end $$;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
update public.tenant_branches set timezone = null where tenant_id = pg_temp.id('t1');
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f803', pg_temp.id('t1'), '00000000-0000-0000-0000-000000008003', false, now()),
  ('00000000-0000-0000-0000-00000000f804', pg_temp.id('t1'), '00000000-0000-0000-0000-000000008004', false, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f803', pg_temp.id('main')),
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f804', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f803'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000f804'::uuid, 'staff')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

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
select function_privs_are('public', 'connect_payment_account', array['uuid', 'text', 'text'], 'anon',
  array[]::text[], 'nobody signed out connects an account');
select function_privs_are('public', 'connect_payment_account', array['uuid', 'text', 'text'], 'authenticated',
  array['EXECUTE'], 'members call it (the permission is checked inside)');
select function_privs_are('public', 'disconnect_payment_account', array['uuid'], 'anon', array[]::text[],
  'nor disconnects one');
select function_privs_are('public', 'payment_account_credentials', array['uuid'], 'authenticated',
  array[]::text[], 'members never read the keys');
select function_privs_are('public', 'payment_account_credentials', array['uuid'], 'service_role',
  array['EXECUTE'], 'the app does, to call Razorpay');
select function_privs_are('public', 'settle_deposit', array['uuid', 'jsonb'], 'authenticated', array[]::text[],
  'members cannot mark a deposit paid');
select function_privs_are('public', 'settle_deposit', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'nor can customers, around the app');
select function_privs_are('public', 'record_deposit_refund', array['uuid', 'text', 'text'], 'authenticated',
  array[]::text[], 'nor record refunds');
select function_privs_are('public', 'deposits_to_check', array['integer'], 'authenticated', array[]::text[],
  'the job''s list is the app''s');
select function_privs_are('public', 'portal_booking', array['uuid', 'uuid'], 'anon', array[]::text[],
  'a booking is read through the app only');
select function_privs_are('public', 'set_deposit_order', array['uuid', 'text'], 'authenticated',
  array[]::text[], 'orders are saved by the app');
select function_privs_are('public', 'release_deposit', array['uuid'], 'authenticated', array[]::text[],
  'and holds released by it');
select ok(not has_column_privilege('authenticated', 'public.tenant_payment_accounts', 'key_secret_id', 'select'),
  'members never read where the key secret is');
select ok(not has_column_privilege('authenticated', 'public.appointment_deposits', 'contact_email', 'select'),
  'nor the contact typed when booking');
select table_privs_are('public', 'tenant_payment_accounts', 'anon', array[]::text[], 'nothing for anon');

-- ── Connecting the account ─────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008001'); end $$;
select throws_ok(
  $$ select public.connect_payment_account(pg_temp.id('t1'), 'pk_live_abcdef', 'secret-one-1') $$,
  '22023', 'key_id: enter the key id from Razorpay (rzp_live_… or rzp_test_…)', 'a key id from Razorpay only');
select throws_ok(
  $$ select public.connect_payment_account(pg_temp.id('t1'), 'rzp_test_oneone01', 'short') $$,
  '22023', 'key_secret: enter the key secret from Razorpay', 'a key secret of 8 characters or more');
select throws_ok(
  $$ select public.connect_payment_account(pg_temp.id('t1'), 'rzp_test_oneone01', 'has a space') $$,
  '22023', 'key_secret: enter the key secret from Razorpay', 'without spaces');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008003'); end $$;
select throws_ok(
  $$ select public.connect_payment_account(pg_temp.id('t1'), 'rzp_test_oneone01', 'secret-one-1') $$,
  '42501', null, 'a branch manager cannot connect it (settings.manage)');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008002'); end $$;
select throws_ok(
  $$ select public.connect_payment_account(pg_temp.id('t1'), 'rzp_test_oneone01', 'secret-one-1') $$,
  '42501', null, 'nor another business''s owner');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008001'); end $$;
select lives_ok(
  $$ select public.connect_payment_account(pg_temp.id('t1'), '  rzp_test_oneone01 ', '  secret-one-1  ') $$,
  'the owner connects the business''s account');
reset role;
do $$ begin perform pg_temp.app(); end $$;

select results_eq(
  $$ select key_id, provider, connected_by from public.tenant_payment_accounts where tenant_id = pg_temp.id('t1') $$,
  $$ values ('rzp_test_oneone01', 'razorpay', '00000000-0000-0000-0000-000000008001'::uuid) $$,
  'saved, trimmed');
select is(public.payment_account_credentials(pg_temp.id('t1')),
  '{"provider": "razorpay", "key_id": "rzp_test_oneone01", "key_secret": "secret-one-1"}'::jsonb,
  'the app reads the keys, the secret from Vault');
select is(
  (select count(*)::int from vault.secrets s
   join public.tenant_payment_accounts a on a.key_secret_id = s.id where a.tenant_id = pg_temp.id('t1')),
  1, 'the secret is a Vault secret');
select isnt(
  (select s.secret from vault.secrets s
   join public.tenant_payment_accounts a on a.key_secret_id = s.id where a.tenant_id = pg_temp.id('t1')),
  'secret-one-1', 'kept encrypted');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008001'); end $$;
select lives_ok(
  $$ select public.connect_payment_account(pg_temp.id('t1'), 'rzp_live_oneone02', 'secret-one-2') $$,
  'connecting again replaces the keys');
reset role;
do $$ begin perform pg_temp.app(); end $$;
select is(public.payment_account_credentials(pg_temp.id('t1')) ->> 'key_secret', 'secret-one-2',
  'the new secret is used');
select is((select count(*)::int from vault.secrets where name = 'payment_account:' || pg_temp.id('t1')), 1,
  'in the same Vault secret');
select results_eq(
  $$ select changes ->> 'key_id', changes ->> 'replaced' from audit.logs
     where tenant_id = pg_temp.id('t1') and action = 'payment_account.connected' order by 1 $$,
  $$ values ('rzp_live_oneone02', 'rzp_test_oneone01'), ('rzp_test_oneone01', null) $$,
  'each connection is audited');
select ok(not exists (select 1 from audit.logs where changes::text like '%secret-one%'),
  'the secret never is');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008003'); end $$;
select results_eq($$ select key_id from public.tenant_payment_accounts $$, $$ values ('rzp_live_oneone02') $$,
  'a branch manager sees which account (settings.view)');
select throws_ok($$ select key_secret_id from public.tenant_payment_accounts $$, '42501', null,
  'but not where its secret is');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008004'); end $$;
select is((select count(*)::int from public.tenant_payment_accounts), 0, 'staff don''t see it');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008002'); end $$;
select is((select count(*)::int from public.tenant_payment_accounts where tenant_id = pg_temp.id('t1')), 0,
  'nor does another business');

-- ── The booking rules ask for one ──────────────────────────────────────────
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t2'), '{"deposit_type": "fixed", "deposit_value": 100}') $$,
  'MZ008', 'deposits need a Razorpay account: connect one in Settings, Online payments',
  'no deposit without an account');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008001'); end $$;
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"deposit_type": "fixed"}') $$,
  '22023', 'deposit_value: enter an amount from 1 to 10,00,000', 'a fixed deposit needs its amount');
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"deposit_type": "percent", "deposit_value": 12.5}') $$,
  '22023', 'deposit_value: enter a whole percentage from 1 to 100', 'a percentage is whole');
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"deposit_type": "half"}') $$,
  '22023', 'deposit_type: use none, fixed or percent', 'three kinds');
select lives_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'),
       '{"online_booking": true, "deposit_type": "fixed", "deposit_value": 150}') $$,
  'the owner asks for ₹150 when booking online');
reset role;
do $$ begin perform pg_temp.app(); end $$;

select results_eq(
  $$ select deposit_type, deposit_value from public.booking_policies
     where tenant_id = pg_temp.id('t1') and branch_id is null and superseded_at is null $$,
  $$ values ('fixed', 150.00::numeric) $$,
  'saved in the business''s rules');
select is((app_private.default_booking_policy(pg_temp.id('t1'))).deposit_type, 'none',
  'the built-in rules ask for none');
select results_eq(
  $$ values (pg_temp.amount('fixed', 150, 400)), (pg_temp.amount('fixed', 150, 100)),
            (pg_temp.amount('percent', 25, 399)), (pg_temp.amount('percent', 10, 5)),
            (pg_temp.amount('none', 0, 400)) $$,
  $$ values (150.00::numeric), (100.00), (99.75), (null), (null) $$,
  'a fixed amount (at most the price) or a share of it; nothing under ₹1');
select is((public.portal_business(pg_temp.id('t1')) #> '{branches,0,deposit}') - 'refunds',
  '{"type": "fixed", "value": 150}'::jsonb, 'the booking portal shows it');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008001'); end $$;
select throws_ok($$ select public.disconnect_payment_account(pg_temp.id('t1')) $$,
  'MZ008', 'the booking rules ask for deposits: turn them off first',
  'the account stays while the rules ask for deposits');
reset role;
do $$ begin perform pg_temp.app(); end $$;

-- ── Booking online with a deposit ──────────────────────────────────────────
do $$ begin perform pg_temp.book('b1', '10:00', 'Ravi', '+919800000001', 'ravi@example.com'); end $$;

select results_eq($$ select status, source from public.appointments where id = pg_temp.id('b1') $$,
  $$ values ('booked', 'online') $$, 'the booking holds its time');
select results_eq(
  $$ select amount, currency::text, status, contact_name, contact_email,
            expires_at between now() + interval '14 minutes' and now() + interval '16 minutes', order_id
     from public.appointment_deposits where appointment_id = pg_temp.id('b1') $$,
  $$ values (150.00::numeric, 'INR', 'pending', 'Ravi', 'ravi@example.com', true, null::text) $$,
  'with ₹150 to pay within 15 minutes');
select is(pg_temp.r('b1') -> 'deposit' ->> 'status', 'pending', 'it comes back with its deposit to pay');
select ok(pg_temp.r('b1') @> '{"business_name": "One", "service_name": "Cut"}',
  'and what Checkout shows');
select is(
  (select count(*)::int from public.notifications
   where tenant_id = pg_temp.id('t1') and event_key in ('booking.received', 'booking.online')),
  0, 'nobody is told about it until it is paid');
select is(public.portal_booking(pg_temp.id('t1'), pg_temp.id('b1')) -> 'deposit' ->> 'id', pg_temp.dep('b1')::text,
  'the portal reads it back');
select throws_ok($$ select public.portal_booking(pg_temp.id('t1'), gen_random_uuid()) $$,
  'P0002', 'booking not found', 'only bookings made online there');

-- ── Paying it ──────────────────────────────────────────────────────────────
select is(public.set_deposit_order(pg_temp.dep('b1'), 'order_one1'), 'order_one1', 'its order is saved');
select is(public.set_deposit_order(pg_temp.dep('b1'), 'order_other'), 'order_one1', 'the first one stays');
select is(public.settle_deposit(pg_temp.dep('b1')), 'pending', 'not paid yet, still time');
select ok((select checked_at is not null from public.appointment_deposits where id = pg_temp.dep('b1')),
  'when Razorpay was asked is kept');
select is(public.settle_deposit(pg_temp.dep('b1'), pg_temp.pay('pay_small', 100)), 'mismatch',
  'a payment of another amount isn''t the deposit (to refund)');
select is(public.settle_deposit(pg_temp.dep('b1'), pg_temp.pay('pay_one1', 15000)), 'paid',
  'the deposit''s payment is recorded');
select results_eq(
  $$ select status, payment_id, payment_method, paid_at is not null
     from public.appointment_deposits where id = pg_temp.dep('b1') $$,
  $$ values ('paid', 'pay_one1', 'upi', true) $$, 'paid');
select is(public.settle_deposit(pg_temp.dep('b1'), pg_temp.pay('pay_one1', 15000)), 'paid',
  'asking again changes nothing');
select is(public.settle_deposit(pg_temp.dep('b1'), pg_temp.pay('pay_one2', 15000)), 'duplicate',
  'a second payment is to refund');
select results_eq(
  $$ select recipient_email::text, payload ->> 'customer_name' from public.notifications
     where tenant_id = pg_temp.id('t1') and event_key = 'booking.received' $$,
  $$ values ('ravi@example.com', 'Ravi') $$, 'now the customer is emailed that the request is in');
select is(
  (select count(*)::int from public.notifications where tenant_id = pg_temp.id('t1') and event_key = 'booking.online'),
  3, 'and everyone who can confirm it at Main is told');
select is(
  (select count(*)::int from audit.logs where tenant_id = pg_temp.id('t1') and action = 'appointment.deposit_paid'),
  1, 'audited once');

do $$ begin perform public.record_deposit_refund(pg_temp.dep('b1'), 'pay_one2', 'rfnd_one2'); end $$;
select results_eq($$ select status, refund_id from public.appointment_deposits where id = pg_temp.dep('b1') $$,
  $$ values ('paid', null::text) $$, 'refunding the extra payment leaves the deposit paid');
select is(
  (select changes ->> 'reason' from audit.logs
   where tenant_id = pg_temp.id('t1') and action = 'appointment.deposit_refunded'),
  'extra', 'and is audited');
select throws_ok($$ select public.record_deposit_refund(pg_temp.dep('b1'), ' ', 'rfnd_x') $$,
  '22023', 'payment_id and refund_id: required', 'a refund names the payment and the refund');

-- ── Not paid in time ───────────────────────────────────────────────────────
do $$ begin
  perform pg_temp.book('b2', '11:00', 'Anu', '+919800000002', 'anu@example.com');
  perform public.set_deposit_order(pg_temp.dep('b2'), 'order_two');
end $$;
update public.appointment_deposits set expires_at = now() - interval '1 minute' where id = pg_temp.dep('b2');

select ok(public.deposits_to_check() @> jsonb_build_array(jsonb_build_object('id', pg_temp.dep('b2'),
  'status', 'pending', 'order_id', 'order_two')), 'the job asks about it once its time is up');
select is(public.settle_deposit(pg_temp.dep('b2')), 'expired', 'not paid in time');
select results_eq(
  $$ select status, cancelled_reason from public.appointments where id = pg_temp.id('b2') $$,
  $$ values ('cancelled', 'The deposit wasn''t paid in time.') $$, 'the booking is cancelled');
select results_eq(
  $$ select from_status, to_status, changed_by from public.appointment_status_history
     where appointment_id = pg_temp.id('b2') and from_status is not null $$,
  $$ values ('booked', 'cancelled', null::uuid) $$, 'by no one');
select is(
  (select actor_type from audit.logs
   where tenant_id = pg_temp.id('t1') and action = 'appointment.status_changed'
     and entity_id = pg_temp.id('b2')::text),
  'system', 'audited as the system');
select ok(exists (
    select 1 from jsonb_array_elements(public.portal_slots(pg_temp.id('t1'), pg_temp.id('main'),
                                                           pg_temp.id('cut'), pg_temp.day())) e
    where e ->> 'local_start' = to_char(pg_temp.day(), 'YYYY-MM-DD') || 'T11:00:00'),
  'its time is free again');
select ok(not (public.deposits_to_check() @> jsonb_build_array(jsonb_build_object('id', pg_temp.dep('b2')))),
  'asked about again in an hour');
update public.appointment_deposits set checked_at = now() - interval '2 hours' where id = pg_temp.dep('b2');
select ok(public.deposits_to_check() @> jsonb_build_array(jsonb_build_object('id', pg_temp.dep('b2'),
  'status', 'expired')), 'and so for a day: a payment can come late');
select is(public.settle_deposit(pg_temp.dep('b2'), pg_temp.pay('pay_late', 15000)), 'late',
  'a payment after the booking was cancelled is to refund');
select is((select status from public.appointment_deposits where id = pg_temp.dep('b2')), 'expired',
  'it doesn''t make the deposit paid');

do $$ begin perform public.record_deposit_refund(pg_temp.dep('b2'), 'pay_late', 'rfnd_late'); end $$;
select results_eq(
  $$ select status, payment_id, refund_id, refunded_at is not null
     from public.appointment_deposits where id = pg_temp.dep('b2') $$,
  $$ values ('refunded', 'pay_late', 'rfnd_late', true) $$, 'refunded in full');
select results_eq(
  $$ select recipient_email::text, payload ->> 'amount', payload ->> 'customer_name' from public.notifications
     where tenant_id = pg_temp.id('t1') and event_key = 'booking.deposit_refunded' $$,
  $$ values ('anu@example.com', '₹150.00', 'Anu') $$, 'and the customer told so');
select is(
  (select count(*)::int from public.notifications
   where tenant_id = pg_temp.id('t1') and event_key = 'booking.received' and recipient_email = 'anu@example.com'),
  0, 'never that the booking is in');
select is(public.settle_deposit(pg_temp.dep('b2'), pg_temp.pay('pay_late', 15000)), 'refunded',
  'asking again changes nothing');

-- ── Confirmed by the business meanwhile ────────────────────────────────────
do $$ begin perform pg_temp.book('b3', '12:00', 'Mohan', '+919800000003'); end $$;
do $$ begin
  perform pg_temp.login('00000000-0000-0000-0000-000000008001');
  perform public.set_appointment_status(pg_temp.id('b3'),
    jsonb_build_object('status', 'confirmed', 'version', pg_temp.v('b3')));
end $$;
reset role;
do $$ begin perform pg_temp.app(); end $$;
do $$ begin perform public.set_deposit_order(pg_temp.dep('b3'), 'order_three'); end $$;
update public.appointment_deposits set expires_at = now() - interval '1 minute' where id = pg_temp.dep('b3');

select is(public.settle_deposit(pg_temp.dep('b3')), 'expired', 'not paid in time either');
select is((select status from public.appointments where id = pg_temp.id('b3')), 'confirmed',
  'but confirmed by the business, the booking is kept');
select is(public.settle_deposit(pg_temp.dep('b3'), pg_temp.pay('pay_three', 15000)), 'paid',
  'so a payment after the time counts');

-- ── The order can't be made ────────────────────────────────────────────────
do $$ begin
  perform pg_temp.book('b4', '13:00', 'Lata', '+919800000004');
  perform public.release_deposit(pg_temp.dep('b4'));
end $$;
select results_eq(
  $$ select d.status, a.status from public.appointment_deposits d
     join public.appointments a on a.id = d.appointment_id where a.id = pg_temp.id('b4') $$,
  $$ values ('expired', 'cancelled') $$, 'the hold is given up at once');
select is(public.set_deposit_order(pg_temp.dep('b4'), 'order_four'), null::text, 'and takes no order');

-- ── Disconnecting ──────────────────────────────────────────────────────────
do $$ begin perform pg_temp.book('b5', '14:00', 'Kiran', '+919800000005'); end $$;
do $$ begin
  perform pg_temp.login('00000000-0000-0000-0000-000000008001');
  perform public.set_booking_policy(pg_temp.id('t1'), '{"deposit_type": "none"}');
end $$;
select throws_ok($$ select public.disconnect_payment_account(pg_temp.id('t1')) $$,
  'MZ008', 'customers are paying deposits now: try again in 15 minutes', 'not while a deposit is being paid');
reset role;
do $$ begin perform pg_temp.app(); end $$;
do $$ begin perform public.release_deposit(pg_temp.dep('b5')); end $$;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008001'); end $$;
select lives_ok($$ select public.disconnect_payment_account(pg_temp.id('t1')) $$, 'then it can be disconnected');
select throws_ok($$ select public.disconnect_payment_account(pg_temp.id('t1')) $$,
  'P0002', 'no Razorpay account is connected', 'once');
reset role;
do $$ begin perform pg_temp.app(); end $$;
select is((select count(*)::int from vault.secrets where name = 'payment_account:' || pg_temp.id('t1')), 0,
  'its secret is deleted from Vault');
select is(public.payment_account_credentials(pg_temp.id('t1')), null::jsonb, 'nothing is left to read');
select is(
  (select count(*)::int from audit.logs where tenant_id = pg_temp.id('t1') and action = 'payment_account.disconnected'),
  1, 'audited');
do $$ begin perform pg_temp.book('b6', '15:00', 'Dev', '+919800000006'); end $$;
select is(pg_temp.r('b6') -> 'deposit', 'null'::jsonb, 'bookings pay nothing now');
select is(
  (select count(*)::int from public.notifications
   where tenant_id = pg_temp.id('t1') and event_key = 'booking.online'
     and payload ->> 'customer_name' = 'Dev'),
  3, 'and the team is told straight away');

-- ── The bill ───────────────────────────────────────────────────────────────
-- Today's appointment (just after midnight, yesterday's), its ₹150 paid online.
do $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into ids values ('p1', v_id);
  insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at,
                                   source, created_by)
  values (v_id, pg_temp.id('t1'), pg_temp.id('main'),
          (select customer_id from public.appointments where id = pg_temp.id('b1')), pg_temp.id('asha'),
          now() - interval '1 hour', now() - interval '30 minutes', 'online', null);
  insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id, start_at,
                                           end_at, blocked_start, blocked_end, price)
  values (pg_temp.id('t1'), v_id, 1, pg_temp.id('cut'), pg_temp.id('asha'), now() - interval '1 hour',
          now() - interval '30 minutes', now() - interval '1 hour', now() - interval '30 minutes', 400);
  insert into public.appointment_deposits (tenant_id, appointment_id, amount, status, order_id, payment_id,
                                           payment_method, expires_at, paid_at, contact_name)
  values (pg_temp.id('t1'), v_id, 150, 'paid', 'order_p1', 'pay_p1', 'upi', now() - interval '1 day',
          now() - interval '1 day', 'Ravi');
end $$;
do $$ begin
  perform pg_temp.login('00000000-0000-0000-0000-000000008001');
  insert into results values ('p1', public.invoice_appointment(pg_temp.id('p1'),
    jsonb_build_object('version', pg_temp.v('p1'))));
end $$;
reset role;
do $$ begin perform pg_temp.app(); end $$;

select is(pg_temp.r('p1') ->> 'status', 'partially_paid', 'the deposit comes off the bill');
select results_eq(
  $$ select method, provider, amount, reference, provider_payment_id, notes from public.payments
     where invoice_id = (pg_temp.r('p1') ->> 'id')::uuid $$,
  $$ values ('online', 'razorpay', 150.00::numeric, 'pay_p1', null::text, 'Deposit paid online when booking') $$,
  'as a payment online, Razorpay''s payment id its reference');
select results_eq(
  $$ select amount_paid, grand_total - amount_paid from public.invoices where id = (pg_temp.r('p1') ->> 'id')::uuid $$,
  $$ values (150.00::numeric, 250.00::numeric) $$, 'leaving ₹250 to pay');
select is(
  (select invoice_payment_id from public.appointment_deposits where appointment_id = pg_temp.id('p1')),
  (select id from public.payments where invoice_id = (pg_temp.r('p1') ->> 'id')::uuid),
  'the deposit knows its payment (it comes off one bill only)');
select is(
  (select changes ->> 'deposit' from audit.logs
   where tenant_id = pg_temp.id('t1') and action = 'appointment.invoiced' and entity_id = pg_temp.id('p1')::text),
  '150.00', 'the audit says how much');

-- ── Who sees deposits ──────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008004'); end $$;
select ok((select count(*) from public.appointment_deposits) > 0,
  'staff see the deposits of the appointments they see');
select throws_ok($$ select contact_email from public.appointment_deposits $$, '42501', null,
  'but not the contact typed when booking');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008002'); end $$;
select is((select count(*)::int from public.appointment_deposits where tenant_id = pg_temp.id('t1')), 0,
  'another business sees none');
reset role;

select * from finish();
rollback;
