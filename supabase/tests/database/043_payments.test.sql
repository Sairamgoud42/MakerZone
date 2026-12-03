-- Task 6.7: payments (migration 20261203100000_payments).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(35);

-- A owns T1: Main (GSTIN) and North · S is staff at North only · B owns T2
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000004301', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000004302', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000004304', 's@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

-- Captured as postgres: RLS hides rows once a user is signed in.
create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;
create temp table vals (name text primary key, v text);
grant select on vals to authenticated;
create function pg_temp.val(p_name text) returns text language sql stable as $$
  select v from vals where name = p_name
$$;
grant execute on function pg_temp.val(text) to authenticated;
create function pg_temp.inv(p_name text) returns public.invoices language sql stable as $$
  select * from public.invoices where id = pg_temp.id(p_name)
$$;
create function pg_temp.pay(p_invoice text, p_payments jsonb, p_key text default null) returns jsonb
language sql as $$
  select public.record_payments(pg_temp.id(p_invoice), p_payments, p_key)
$$;
grant execute on function pg_temp.pay(text, jsonb, text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004301'); end $$;
insert into ids values ('t1', public.provision_tenant('py-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004302'); end $$;
insert into ids values ('t2', public.provision_tenant('py-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
update public.tenant_branches set gstin = '29ABCDE1234F1Z5', state_code = '29' where id = pg_temp.id('main');
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code, created_at)
values (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH', now() + interval '1 second');
insert into vals values ('today', ((now() at time zone 'Asia/Kolkata')::date)::text);

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000e304', pg_temp.id('t1'), '00000000-0000-0000-0000-000000004304', false, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
values (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000e304', pg_temp.id('north'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000e304', r.id
from public.roles r where r.tenant_id = pg_temp.id('t1') and r.key = 'staff';

-- Invoices: inv1 at Main (1180 with GST), n1 and n2 at North (1000 each).
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004301'); end $$;
insert into ids values ('r18', public.create_tax_rate(pg_temp.id('t1'), '{"name": "GST 18%", "rate": 18}'));
insert into ids values ('cut', public.create_service(pg_temp.id('t1'), jsonb_build_object(
  'name', 'Haircut', 'duration_min', 30, 'price', 1000, 'tax_rate_id', pg_temp.id('r18'))));
insert into ids values ('inv1', public.create_invoice(pg_temp.id('t1'), jsonb_build_object(
  'branch_id', pg_temp.id('main'), 'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut'))))));
insert into ids values ('n1', public.create_invoice(pg_temp.id('t1'), jsonb_build_object(
  'branch_id', pg_temp.id('north'), 'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut'))))));
insert into ids values ('n2', public.create_invoice(pg_temp.id('t1'), jsonb_build_object(
  'branch_id', pg_temp.id('north'), 'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut'))))));
do $$ begin perform public.cancel_invoice(pg_temp.id('n2'), 'test'); end $$;
reset role;

select function_privs_are('public', 'record_payments', array['uuid', 'jsonb', 'text'], 'anon', array[]::text[],
  'anon cannot record payments');

-- ── Partial, then a split ──────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004301'); end $$;
select is(pg_temp.pay('inv1', '[{"method": "cash", "amount": 500}]') ->> 'status', 'partially_paid',
  '500 cash on 1180: partly paid');
select is(
  pg_temp.pay('inv1', '[{"method": "cash", "amount": "300"}, {"method": "upi", "amount": 380, "reference": "UPI123"}]') ->> 'status',
  'paid', 'the rest split across cash and UPI: paid');
reset role;

select ok(
  (select amount_paid = 1180 and status = 'paid' from pg_temp.inv('inv1')),
  'the invoice is paid in full');
select is((select count(distinct batch_id)::int from public.payments where invoice_id = pg_temp.id('inv1')), 2,
  'the split shares one batch');
select ok(
  (select bool_and(received_on::text = pg_temp.val('today') and received_by = '00000000-0000-0000-0000-000000004301'
                   and branch_id = pg_temp.id('main') and status = 'completed' and provider = 'manual')
   from public.payments where invoice_id = pg_temp.id('inv1')),
  'each payment records the local day, who took it and the branch');
insert into ids select 'upi380', id from public.payments where reference = 'UPI123';
insert into ids select 'cash500', id from public.payments where invoice_id = pg_temp.id('inv1') and amount = 500;

-- ── Refused ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004301'); end $$;
select throws_ok($$ select pg_temp.pay('n1', '[{"method": "cash", "amount": 1500}]') $$,
  '22023', null, 'never more than the balance');
select throws_ok($$ select pg_temp.pay('inv1', '[{"method": "cash", "amount": 1}]') $$,
  '22023', null, 'nothing more on a paid invoice');
select throws_ok($$ select pg_temp.pay('n1', '[{"method": "cash", "amount": 0}]') $$,
  '22023', null, 'an amount above 0');
select throws_ok($$ select pg_temp.pay('n1', '[{"method": "barter", "amount": 10}]') $$,
  '23514', null, 'a known method');
select throws_ok($$ select pg_temp.pay('n1', '[{"method": "cash", "amount": 10, "tip": 5}]') $$,
  '22023', null, 'unknown fields are refused');
select throws_ok($$ select pg_temp.pay('n1', '[]') $$, '22023', null, 'at least one payment');
select throws_ok($$ select pg_temp.pay('n2', '[{"method": "cash", "amount": 10}]') $$,
  '22023', null, 'not on a cancelled invoice');
select throws_ok(
  $$ insert into public.payments (tenant_id, branch_id, invoice_id, batch_id, method, amount, received_on)
     values (pg_temp.id('t1'), pg_temp.id('north'), pg_temp.id('n1'), gen_random_uuid(), 'cash', 1, current_date) $$,
  '42501', null, 'payments are not written directly');

-- ── Idempotency ────────────────────────────────────────────────────────────
select is(pg_temp.pay('n1', '[{"method": "cash", "amount": 200}]', 'till-7') ->> 'status', 'partially_paid',
  '200 cash with an idempotency key');
select is(pg_temp.pay('n1', '[{"method": "cash", "amount": 200}]', 'till-7') ->> 'amount_paid', '200.00',
  'repeating it records nothing more');
reset role;
select is((select count(*)::int from public.payments where invoice_id = pg_temp.id('n1')), 1,
  'one payment, not two');

-- ── S: staff at North ──────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004304'); end $$;
select lives_ok($$ select pg_temp.pay('n1', '[{"method": "upi", "amount": 100}]') $$,
  'staff take a payment at their branch');
select throws_ok($$ select pg_temp.pay('inv1', '[{"method": "cash", "amount": 1}]') $$,
  '42501', null, '... but not at another branch');
select is(
  (select array_agg(distinct branch_id) from public.payments where tenant_id = pg_temp.id('t1')),
  array[pg_temp.id('north')], 'staff see only their branch''s payments');
select throws_ok($$ select public.reverse_payment(pg_temp.id('upi380'), 'mistake') $$,
  '42501', null, 'staff cannot reverse payments');
select is(
  (public.payment_summary(pg_temp.id('t1'), pg_temp.val('today')::date, pg_temp.val('today')::date) ->> 'total')::numeric,
  300::numeric, 'the till summary covers their branch only: 200 cash + 100 UPI');
reset role;

-- ── Another business ───────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004302'); end $$;
select is((select count(*)::int from public.payments where tenant_id = pg_temp.id('t1')), 0,
  'another business sees none of the payments');
select throws_ok($$ select pg_temp.pay('n1', '[{"method": "cash", "amount": 1}]') $$,
  '42501', null, '... and cannot record any');
select throws_ok(
  $$ select public.payment_summary(pg_temp.id('t1'), current_date, current_date) $$,
  '42501', null, '... nor see the totals');
reset role;

-- ── Reversing ──────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004301'); end $$;
select throws_ok($$ select public.reverse_payment(pg_temp.id('upi380'), '  ') $$,
  '22023', null, 'reversing needs a reason');
select lives_ok($$ select public.reverse_payment(pg_temp.id('upi380'), 'UPI failed') $$,
  'the owner reverses the UPI payment');
reset role;
select ok(
  (select amount_paid = 800 and status = 'partially_paid' from pg_temp.inv('inv1')),
  'the amount is due again: 800 paid');
select ok(
  (select status = 'reversed' and reverse_reason = 'UPI failed' and reversed_at is not null
   from public.payments where id = pg_temp.id('upi380')),
  'the payment stays on record, reversed');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004301'); end $$;
select throws_ok($$ select public.reverse_payment(pg_temp.id('upi380'), 'again') $$,
  '22023', null, 'a payment is reversed once');
select ok(
  (select (s ->> 'total')::numeric = 1100 and (s ->> 'count')::int = 4
          and s -> 'methods' @> '[{"method": "cash", "count": 3, "total": 1000.00}, {"method": "upi", "count": 1, "total": 100.00}]'
   from (select public.payment_summary(pg_temp.id('t1'), pg_temp.val('today')::date, pg_temp.val('today')::date) as s) q),
  'the till summary: 1000 cash + 100 UPI, the reversed 380 left out');
select throws_ok(
  $$ select public.payment_summary(pg_temp.id('t1'), current_date, current_date - 1) $$,
  '22023', null, 'the range must run forwards');

-- Every payment reversed: the invoice is unpaid and can be cancelled.
do $$ begin
  perform public.reverse_payment(p.id, 'refunded at the counter')
  from public.payments p where p.invoice_id = pg_temp.id('n1') and p.status = 'completed';
end $$;
select lives_ok($$ select public.cancel_invoice(pg_temp.id('n1'), 'customer left') $$,
  'with every payment reversed, the invoice can be cancelled');
reset role;
select ok((select status = 'cancelled' and amount_paid = 0 from pg_temp.inv('n1')),
  'n1 is cancelled with nothing paid');

select ok(
  exists (select 1 from audit.logs where action = 'payment.recorded' and entity_id = pg_temp.id('inv1')::text)
  and exists (select 1 from audit.logs where action = 'payment.reversed' and entity_id = pg_temp.id('upi380')::text
              and changes ->> 'reason' = 'UPI failed'),
  'recording and reversing are audited');

select * from finish();
rollback;
