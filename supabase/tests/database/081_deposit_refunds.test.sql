-- Task 10.7: refund policies for booking deposits (migration 20261231090000_deposit_refunds).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(51);

-- A owns T1 (Main, on Asia/Kolkata) · M manages Main · S is Staff at Main · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000008101', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000008102', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000008103', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000008104', 's@example.com', now());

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

-- A Monday one to two weeks ahead, inside the online window.
create function pg_temp.day() returns date language sql stable as $$
  select date_trunc('week', (now() at time zone 'Asia/Kolkata') + interval '14 days')::date
$$;
-- Books Cut at Main that day ("HH:MI") as the portal does, and pays its
-- deposit (order_<name>, pay_<name>) as the app records it.
create function pg_temp.book_paid(p_name text, p_time text, p_email text default null)
returns void language plpgsql as $$
declare
  v_r   jsonb;
  v_dep uuid;
begin
  v_r := public.portal_book(pg_temp.id('t1'), jsonb_strip_nulls(jsonb_build_object(
    'branch_id', pg_temp.id('main'), 'service_id', pg_temp.id('cut'),
    'start_at', to_char(pg_temp.day(), 'YYYY-MM-DD') || 'T' || p_time || ':00+05:30',
    'name', 'Customer ' || p_name, 'phone', '+9198000' || lpad((select count(*) from ids)::text, 5, '0'),
    'email', p_email)));
  insert into ids values (p_name, (v_r ->> 'id')::uuid);
  v_dep := (v_r -> 'deposit' ->> 'id')::uuid;
  perform public.set_deposit_order(v_dep, 'order_' || p_name);
  perform public.settle_deposit(v_dep, jsonb_build_object('id', 'pay_' || p_name, 'amount_minor', 20000,
                                                          'currency', 'INR', 'method', 'upi'));
end;
$$;
create function pg_temp.dep(p_name text) returns uuid language sql stable as $$
  select id from public.appointment_deposits where appointment_id = pg_temp.id(p_name)
$$;
grant execute on function pg_temp.dep(text) to authenticated;
create function pg_temp.v(p_name text) returns integer language sql stable as $$
  select version from public.appointments where id = pg_temp.id(p_name)
$$;
grant execute on function pg_temp.v(text) to authenticated;
-- Changes its status as the signed-in member.
create function pg_temp.status(p_name text, p_status text, p_extra jsonb default '{}') returns void
language plpgsql as $$
begin
  perform public.set_appointment_status(pg_temp.id(p_name),
    jsonb_build_object('status', p_status, 'version', pg_temp.v(p_name)) || p_extra);
end;
$$;
grant execute on function pg_temp.status(text, text, jsonb) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008101'); end $$;
insert into ids values ('t1', public.provision_tenant('refund-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008102'); end $$;
insert into ids values ('t2', public.provision_tenant('refund-two', 'Two', 'Two', 'clinic'));
reset role;
do $$ begin perform pg_temp.app(); end $$;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
update public.tenant_branches set timezone = null, phone = '+919876543210' where tenant_id = pg_temp.id('t1');
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f813', pg_temp.id('t1'), '00000000-0000-0000-0000-000000008103', false, now()),
  ('00000000-0000-0000-0000-00000000f814', pg_temp.id('t1'), '00000000-0000-0000-0000-000000008104', false, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f813', pg_temp.id('main')),
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f814', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f813'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000f814'::uuid, 'staff')) as m (id, role_key) on m.role_key = r.key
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
select function_privs_are('public', 'deposit_refunds_due', array['integer', 'uuid', 'uuid'], 'authenticated',
  array[]::text[], 'the refunds to make are the app''s list');
select function_privs_are('public', 'deposit_refunds_due', array['integer', 'uuid', 'uuid'], 'anon',
  array[]::text[], 'not the customers''');
select function_privs_are('public', 'deposit_refunds_due', array['integer', 'uuid', 'uuid'], 'service_role',
  array['EXECUTE'], 'the app reads it');
select ok(has_column_privilege('authenticated', 'public.appointment_deposits', 'refund_amount', 'select'),
  'members see how much was refunded');

-- ── The rules ──────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008101'); end $$;
select lives_ok($$ select public.connect_payment_account(pg_temp.id('t1'), 'rzp_test_oneone01', 'secret-one-1') $$,
  'the owner connects the account');
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'),
       '{"cancel_refund_percent": 50, "late_cancel_refund_percent": 60}') $$,
  '22023', 'late_cancel_refund_percent: a late cancellation can''t get back more than an early one',
  'a late cancellation gets no more back');
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"no_show_refund_percent": 101}') $$,
  '22023', 'no_show_refund_percent: use a whole number from 0 to 100', 'percentages');
select throws_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'), '{"cancel_refund_percent": 12.5}') $$,
  '22023', 'cancel_refund_percent: use a whole number from 0 to 100', 'whole ones');
select lives_ok(
  $$ select public.set_booking_policy(pg_temp.id('t1'),
       '{"online_booking": true, "deposit_type": "fixed", "deposit_value": 200, "late_cancel_refund_percent": 50}') $$,
  'the owner asks for ₹200, half of it back when cancelled late');
reset role;
do $$ begin perform pg_temp.app(); end $$;

select results_eq(
  $$ select cancel_refund_percent::int, late_cancel_refund_percent::int, no_show_refund_percent::int
     from public.booking_policies
     where tenant_id = pg_temp.id('t1') and branch_id is null and superseded_at is null $$,
  $$ values (100, 50, 0) $$, 'in full in time, half late, nothing for a no-show');
select results_eq(
  $$ select (p).cancel_refund_percent::int, (p).late_cancel_refund_percent::int, (p).no_show_refund_percent::int
     from (select app_private.default_booking_policy(pg_temp.id('t1')) as p) x $$,
  $$ values (100, 0, 0) $$, 'the built-in rules: in full in time, nothing otherwise');
select is(public.portal_business(pg_temp.id('t1')) #> '{branches,0,deposit,refunds}',
  '{"cancel_cutoff_hours": 24, "cancel": 100, "late_cancel": 50, "no_show": 0}'::jsonb,
  'customers see them before paying');
select throws_ok(
  $$ update public.booking_policies set late_cancel_refund_percent = 100, cancel_refund_percent = 10
     where tenant_id = pg_temp.id('t1') and superseded_at is null $$,
  '23514', null, 'the table keeps them in order too');

-- ── Cancelled in time: refunded in full ────────────────────────────────────
do $$ begin perform pg_temp.book_paid('c1', '10:00', 'ravi@example.com'); end $$;
select is((select status from public.appointment_deposits where id = pg_temp.dep('c1')), 'paid', 'paid when booking');
do $$ begin
  perform pg_temp.login('00000000-0000-0000-0000-000000008104');
  perform pg_temp.status('c1', 'cancelled', '{"reason": "Can''t make it"}');
end $$;
reset role;
do $$ begin perform pg_temp.app(); end $$;

select results_eq(
  $$ select status, refund_amount, refund_reason, refund_requested_at is not null, refund_id
     from public.appointment_deposits where id = pg_temp.dep('c1') $$,
  $$ values ('refunding', 200.00::numeric, 'cancelled', true, null::text) $$,
  'cancelled by staff in time: the deposit is to be refunded in full');
select is(
  (select (changes ->> 'deposit_refund')::numeric from audit.logs
   where action = 'appointment.status_changed' and entity_id = pg_temp.id('c1')::text
     and changes ->> 'to' = 'cancelled'),
  200.00, 'the cancellation''s audit says so');
select results_eq(
  $$ select x ->> 'id', x ->> 'payment_id', (x ->> 'amount')::numeric, x ->> 'currency', x ->> 'reason'
     from jsonb_array_elements(public.deposit_refunds_due(10, pg_temp.id('t1'), pg_temp.id('c1'))) x $$,
  $$ values (pg_temp.dep('c1')::text, 'pay_c1', 200.00::numeric, 'INR', 'cancelled') $$,
  'the app refunds it straight after');
select is(jsonb_array_length(public.deposit_refunds_due(10)), 0, 'the job leaves it for a minute');
update public.appointment_deposits set refund_requested_at = now() - interval '2 minutes'
where id = pg_temp.dep('c1');
select is(public.deposit_refunds_due(10) #>> '{0,id}', pg_temp.dep('c1')::text, 'then makes it, if still due');

select lives_ok($$ select public.record_deposit_refund(pg_temp.dep('c1'), 'pay_c1', 'rfnd_c1') $$,
  'the app records the refund');
select results_eq(
  $$ select status, refund_id, refunded_at is not null from public.appointment_deposits where id = pg_temp.dep('c1') $$,
  $$ values ('refunded', 'rfnd_c1', true) $$, 'refunded');
select results_eq(
  $$ select recipient_email::text, payload ->> 'refunded', payload ->> 'outcome', payload ->> 'contact'
     from public.notifications
     where tenant_id = pg_temp.id('t1') and event_key = 'booking.deposit_refund' $$,
  $$ values ('ravi@example.com', 'your deposit of ₹200.00 in full', 'was cancelled',
             'Any questions? Call us on +919876543210.') $$,
  'and the customer is emailed');
select is(jsonb_array_length(public.deposit_refunds_due(10)), 0, 'nothing is left to refund');
select lives_ok($$ select public.record_deposit_refund(pg_temp.dep('c1'), 'pay_c1', 'rfnd_c1') $$,
  'recording it again');
select is(
  (select count(*)::int from public.notifications
   where tenant_id = pg_temp.id('t1') and event_key = 'booking.deposit_refund'),
  1, 'changes nothing');
select is(
  public.settle_deposit(pg_temp.dep('c1'),
    '{"id": "pay_c1", "amount_minor": 20000, "currency": "INR", "method": "upi"}'),
  'refunded', 'its payment, asked about again, is the refunded one');
select is(
  public.settle_deposit(pg_temp.dep('c1'),
    '{"id": "pay_c1b", "amount_minor": 20000, "currency": "INR", "method": "upi"}'),
  'duplicate', 'another one is refunded on its own');

-- ── Cancelled late: half back ──────────────────────────────────────────────
-- Booked under rules that close cancelling 30 days before.
do $$ begin
  perform pg_temp.login('00000000-0000-0000-0000-000000008101');
  perform public.set_booking_policy(pg_temp.id('t1'), '{"cancel_cutoff_hours": 720}');
end $$;
reset role;
do $$ begin perform pg_temp.app(); end $$;
do $$ begin
  perform pg_temp.book_paid('c2', '11:00', 'sita@example.com');
  perform pg_temp.book_paid('f1', '12:00');
end $$;
do $$ begin
  perform pg_temp.login('00000000-0000-0000-0000-000000008101');
  perform public.set_booking_policy(pg_temp.id('t1'), '{"cancel_cutoff_hours": 24}');
  perform pg_temp.status('c2', 'cancelled');
end $$;
reset role;
do $$ begin perform pg_temp.app(); end $$;

select results_eq(
  $$ select status, refund_amount, refund_reason from public.appointment_deposits where id = pg_temp.dep('c2') $$,
  $$ values ('refunding', 100.00::numeric, 'late_cancel') $$,
  'cancelled after the cut-off it was booked under: half is refunded');
select is(
  (select late from public.appointment_status_history
   where appointment_id = pg_temp.id('c2') and to_status = 'cancelled'),
  true, 'a late cancellation');
select results_eq(
  $$ select (changes ->> 'deposit_refund')::numeric, (changes ->> 'deposit_kept')::numeric from audit.logs
     where action = 'appointment.status_changed' and entity_id = pg_temp.id('c2')::text $$,
  $$ values (100.00::numeric, 100.00::numeric) $$, 'the business keeps the rest');
do $$ begin perform public.record_deposit_refund(pg_temp.dep('c2'), 'pay_c2', 'rfnd_c2'); end $$;
select is(
  (select payload ->> 'refunded' from public.notifications
   where tenant_id = pg_temp.id('t1') and event_key = 'booking.deposit_refund' and recipient_email = 'sita@example.com'),
  '₹100.00 of your deposit of ₹200.00', 'the email says how much');

-- ── Refunded in full instead ───────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008104'); end $$;
select throws_ok($$ select pg_temp.status('f1', 'cancelled', '{"refund_in_full": true}') $$,
  '42501', null, 'staff can''t refund in full (core.refund.create)');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008103'); end $$;
select throws_ok($$ select pg_temp.status('f1', 'confirmed', '{"refund_in_full": true}') $$,
  '22023', 'refund_in_full: only when cancelling or marking a no-show', 'only when the visit won''t happen');
select throws_ok($$ select pg_temp.status('f1', 'cancelled', '{"refund_in_full": "yes"}') $$,
  '22023', 'refund_in_full: use true or false', 'true or false');
select lives_ok($$ select pg_temp.status('f1', 'cancelled', '{"refund_in_full": true}') $$,
  'the branch manager cancels it for the business, refunding it in full');
reset role;
do $$ begin perform pg_temp.app(); end $$;
select results_eq(
  $$ select status, refund_amount, refund_reason from public.appointment_deposits where id = pg_temp.dep('f1') $$,
  $$ values ('refunding', 200.00::numeric, 'business') $$, 'late, but refunded in full');

-- ── Not paid yet ───────────────────────────────────────────────────────────
do $$
declare
  v_r jsonb;
begin
  v_r := public.portal_book(pg_temp.id('t1'), jsonb_build_object(
    'branch_id', pg_temp.id('main'), 'service_id', pg_temp.id('cut'),
    'start_at', to_char(pg_temp.day(), 'YYYY-MM-DD') || 'T13:00:00+05:30',
    'name', 'Lata', 'phone', '+919800000077'));
  insert into ids values ('u1', (v_r ->> 'id')::uuid);
  perform public.set_deposit_order((v_r -> 'deposit' ->> 'id')::uuid, 'order_u1');
end $$;
do $$ begin
  perform pg_temp.login('00000000-0000-0000-0000-000000008101');
  perform pg_temp.status('u1', 'cancelled');
end $$;
reset role;
do $$ begin perform pg_temp.app(); end $$;
select is((select status from public.appointment_deposits where id = pg_temp.dep('u1')), 'expired',
  'cancelled while its deposit was still to pay: the deposit ends');
select is(
  public.settle_deposit(pg_temp.dep('u1'),
    '{"id": "pay_u1", "amount_minor": 20000, "currency": "INR", "method": "upi"}'),
  'late', 'a payment after that is refunded in full');

-- ── No-shows ───────────────────────────────────────────────────────────────
-- n1: nothing back (the rules) · n2: half back, under rules giving half.
do $$ begin
  perform pg_temp.login('00000000-0000-0000-0000-000000008101');
  perform public.set_booking_policy(pg_temp.id('t1'), '{"no_show_refund_percent": 50}');
end $$;
reset role;
do $$ begin perform pg_temp.app(); end $$;
do $$ begin
  perform pg_temp.book_paid('n2', '15:00');
end $$;
do $$ begin
  perform pg_temp.login('00000000-0000-0000-0000-000000008101');
  perform public.set_booking_policy(pg_temp.id('t1'), '{"no_show_refund_percent": 0}');
end $$;
reset role;
do $$ begin perform pg_temp.app(); end $$;
do $$ begin perform pg_temp.book_paid('n1', '14:00'); end $$;
-- Their time has come.
update public.appointments set start_at = now() - interval '1 hour', end_at = now() - interval '30 minutes'
where id in (pg_temp.id('n1'), pg_temp.id('n2'));
do $$ begin
  perform pg_temp.login('00000000-0000-0000-0000-000000008104');
  perform pg_temp.status('n1', 'no_show');
  perform pg_temp.status('n2', 'no_show');
end $$;
reset role;
do $$ begin perform pg_temp.app(); end $$;

select results_eq(
  $$ select status, refund_amount from public.appointment_deposits where id = pg_temp.dep('n1') $$,
  $$ values ('paid', null::numeric) $$, 'a no-show keeps nothing back');
select is(
  (select (changes ->> 'deposit_kept')::numeric from audit.logs
   where action = 'appointment.status_changed' and entity_id = pg_temp.id('n1')::text),
  200.00, 'kept, says the audit');
select results_eq(
  $$ select status, refund_amount, refund_reason from public.appointment_deposits where id = pg_temp.dep('n2') $$,
  $$ values ('refunding', 100.00::numeric, 'no_show') $$, 'under the rules it was booked with, half back');

do $$ begin perform public.record_deposit_refund(pg_temp.dep('n2'), 'pay_n2', 'rfnd_n2'); end $$;
select is(
  (select count(*)::int from public.notifications
   where tenant_id = pg_temp.id('t1') and event_key = 'booking.deposit_refund' and payload ->> 'outcome' = 'was marked as missed'),
  0, 'no email without an address');

-- n2 turns up after all: what was kept comes off the bill.
do $$ begin
  perform pg_temp.login('00000000-0000-0000-0000-000000008101');
  perform pg_temp.status('n2', 'checked_in');
  insert into ids values ('bill', (public.invoice_appointment(pg_temp.id('n2'),
    jsonb_build_object('version', pg_temp.v('n2'))) ->> 'id')::uuid);
end $$;
reset role;
do $$ begin perform pg_temp.app(); end $$;
select results_eq(
  $$ select method, amount, reference from public.payments where invoice_id = pg_temp.id('bill') $$,
  $$ values ('online', 100.00::numeric, 'pay_n2') $$, 'the ₹100 kept comes off the bill');
select is((select amount_paid from public.invoices where id = pg_temp.id('bill')), 100.00::numeric,
  'leaving ₹300 to pay');

-- ── Disconnecting ──────────────────────────────────────────────────────────
do $$ begin
  perform pg_temp.login('00000000-0000-0000-0000-000000008101');
  perform public.set_booking_policy(pg_temp.id('t1'), '{"deposit_type": "none"}');
end $$;
select throws_ok($$ select public.disconnect_payment_account(pg_temp.id('t1')) $$,
  'MZ008', 'deposits are being refunded: try again in a few minutes', 'not while refunds are due');
reset role;
do $$ begin perform pg_temp.app(); end $$;
do $$ begin perform public.record_deposit_refund(pg_temp.dep('f1'), 'pay_f1', 'rfnd_f1'); end $$;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008101'); end $$;
select lives_ok($$ select public.disconnect_payment_account(pg_temp.id('t1')) $$, 'then it can be');
reset role;
do $$ begin perform pg_temp.app(); end $$;

-- ── The table ──────────────────────────────────────────────────────────────
select throws_ok(
  $$ update public.appointment_deposits set status = 'refunding' where id = pg_temp.dep('n1') $$,
  '23514', null, 'refunding needs its amount and reason');
select throws_ok(
  $$ update public.appointment_deposits
     set status = 'refunding', refund_amount = 500, refund_reason = 'cancelled', refund_requested_at = now()
     where id = pg_temp.dep('n1') $$,
  '23514', null, 'at most the deposit');
select throws_ok(
  $$ update public.appointment_deposits
     set status = 'refunding', refund_amount = 50, refund_reason = 'whim', refund_requested_at = now()
     where id = pg_temp.dep('n1') $$,
  '23514', null, 'for a known reason');

-- ── Who sees it ────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008104'); end $$;
select results_eq(
  $$ select refund_amount, refund_reason from public.appointment_deposits where id = pg_temp.dep('c2') $$,
  $$ values (100.00::numeric, 'late_cancel') $$, 'staff at the branch see the refund');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008102'); end $$;
select is((select count(*)::int from public.appointment_deposits where tenant_id = pg_temp.id('t1')), 0,
  'another business doesn''t');
reset role;

select * from finish();
rollback;
