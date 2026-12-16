-- Task 9.2: checkout and subscription payments (migration 20261216090000_subscription_checkout).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(38);

-- O owns a Starter trial business with the Inventory add-on · X is not a member
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000006701', 'o@example.com', now()),
  ('00000000-0000-0000-0000-000000006702', 'x@example.com', now());

create function pg_temp.login(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated, service_role;
-- What the functions returned, by name (written as the owner or the server).
create temp table results (name text primary key, r jsonb);
grant select, insert on results to authenticated, service_role;
create temp table period as
  select date_trunc('second', now()) as starts, date_trunc('second', now()) + interval '1 year' as ends;
grant select on period to service_role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006701', 'aal1'); end $$;
insert into ids values ('t', public.provision_tenant('checkout-one', 'O', 'O', 'salon'));
reset role;

create function pg_temp.t() returns uuid language sql as $$ select id from ids where name = 't' $$;
create function pg_temp.r(p_name text) returns jsonb language sql as $$ select r from results where name = p_name $$;
create function pg_temp.change(p_name text) returns uuid language sql as $$
  select (r ->> 'change_id')::uuid from results where name = p_name
$$;
grant execute on function pg_temp.t(), pg_temp.r(text), pg_temp.change(text) to authenticated, service_role;
create function pg_temp.sub() returns public.subscriptions language sql as $$
  select * from public.subscriptions where tenant_id = pg_temp.t()
  order by status in ('expired', 'closed'), created_at desc limit 1
$$;

insert into platform.module_prices (module_key, billing_cycle, currency, amount) values
  ('inventory', 'monthly', 'INR', 199.00), ('inventory', 'yearly', 'INR', 1990.00);
insert into public.subscription_items (tenant_id, subscription_id, item_type, ref_key, unit_amount)
values (pg_temp.t(), (pg_temp.sub()).id, 'module', 'inventory', 0);

-- ── Access ─────────────────────────────────────────────────────────────────
select function_privs_are('public', 'apply_subscription_payment', array['text', 'jsonb', 'jsonb'],
  'authenticated', array[]::text[], 'only the server applies payments');
select function_privs_are('public', 'attach_checkout_subscription', array['uuid', 'text', 'text'],
  'authenticated', array[]::text[], 'only the server attaches provider subscriptions');
select function_privs_are('public', 'start_subscription_checkout', array['uuid', 'text', 'text'],
  'anon', array[]::text[], 'anon cannot start a checkout');
select table_privs_are('public', 'subscription_payments', 'authenticated', array['SELECT'],
  'payments are read-only to signed-in users');
select table_privs_are('public', 'subscription_changes', 'authenticated', array['SELECT'],
  'checkouts are read-only to signed-in users');

-- ── Quote ──────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006702'); end $$;
select throws_ok($$ select public.subscription_quote(pg_temp.t(), 'growth', 'monthly') $$,
  '42501', null, 'outsiders cannot see prices for the business');
select throws_ok($$ select public.start_subscription_checkout(pg_temp.t(), 'growth', 'monthly') $$,
  '42501', null, 'or start a checkout');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006701'); end $$;
insert into results select 'quote', public.subscription_quote(pg_temp.t(), 'growth', 'monthly');
select throws_ok($$ select public.subscription_quote(pg_temp.t(), 'enterprise', 'monthly') $$,
  'P0002', null, 'custom plans are not bought online');
select throws_ok($$ select public.subscription_quote(pg_temp.t(), 'growth', 'weekly') $$,
  'MZ011', null, 'monthly or yearly');
reset role;
select results_eq(
  $$ select (r ->> 'subtotal')::numeric, (r ->> 'tax_rate')::numeric, (r ->> 'tax_amount')::numeric,
            (r ->> 'total')::numeric from results where name = 'quote' $$,
  $$ values (1198.00::numeric, 18::numeric, 215.64::numeric, 1413.64::numeric) $$,
  'Growth plus the Inventory add-on, with 18% GST');
select is(
  (select jsonb_agg(e.l ->> 'key' order by e.n)
   from jsonb_array_elements(pg_temp.r('quote') -> 'lines') with ordinality as e (l, n)),
  '["growth", "inventory"]'::jsonb, 'the plan line comes first, then the add-ons');

-- ── Start a checkout ───────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006701'); end $$;
insert into results select 'c1', public.start_subscription_checkout(pg_temp.t(), 'growth', 'monthly');
reset role;
select results_eq(
  $$ select c.status, c.total, (pg_temp.r('c1') ->> 'reused')::boolean, c.provider_subscription_id
     from public.subscription_changes c where c.id = pg_temp.change('c1') $$,
  $$ values ('pending'::text, 1413.64::numeric, false, null::text) $$,
  'a pending checkout, priced in the database');
select ok(exists (select 1 from audit.logs where action = 'subscription.checkout_started'
                  and actor_id = '00000000-0000-0000-0000-000000006701'), 'starting a checkout is audited');

set local role service_role;
select lives_ok($$ select public.attach_checkout_subscription(pg_temp.change('c1'), 'plan_G1', 'sub_T1') $$,
  'the server attaches the Razorpay subscription');
select throws_ok($$ select public.attach_checkout_subscription(pg_temp.change('c1'), 'plan_G1', 'sub_T9') $$,
  'P0002', null, 'only once');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006701'); end $$;
insert into results select 'c2', public.start_subscription_checkout(pg_temp.t(), 'growth', 'monthly');
reset role;
select results_eq(
  $$ select (r ->> 'reused')::boolean, (r ->> 'change_id')::uuid = pg_temp.change('c1'),
            r ->> 'provider_subscription_id' from results where name = 'c2' $$,
  $$ values (true, true, 'sub_T1'::text) $$,
  'the same choice again opens the same checkout');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006701'); end $$;
insert into results select 'c3', public.start_subscription_checkout(pg_temp.t(), 'growth', 'yearly');
reset role;
select results_eq(
  $$ select (r ->> 'reused')::boolean, r -> 'abandoned_provider_subscription_ids', (r ->> 'total')::numeric
     from results where name = 'c3' $$,
  $$ values (false, '["sub_T1"]'::jsonb, 14136.40::numeric) $$,
  'another choice replaces it; its Razorpay subscription is returned to be cancelled');
select is((select status from public.subscription_changes where id = pg_temp.change('c1')),
  'abandoned', 'the first checkout is abandoned');

set local role service_role;
do $$ begin perform public.attach_checkout_subscription(pg_temp.change('c3'), 'plan_G12', 'sub_T2'); end $$;
reset role;

-- ── The first payment ──────────────────────────────────────────────────────
set local role service_role;
insert into results select 'p1', public.apply_subscription_payment('razorpay',
  (select jsonb_build_object('id', 'sub_T2', 'current_start', starts, 'current_end', ends) from period),
  jsonb_build_object('id', 'pay_1', 'amount', 14136.40, 'currency', 'INR', 'method', 'upi',
                     'invoice_id', 'inv_1', 'paid_at', now()));
reset role;
select results_eq($$ select r ->> 'status', r ->> 'kind' from results where name = 'p1' $$,
  $$ values ('applied'::text, 'subscribed'::text) $$, 'the first payment is applied');
select results_eq(
  $$ select s.status, p.key, s.billing_cycle, s.provider, s.provider_subscription_id,
            s.current_period_start, s.current_period_end
     from public.subscriptions s join platform.plans p on p.id = s.plan_id where s.id = (pg_temp.sub()).id $$,
  $$ select 'active'::text, 'growth'::text, 'yearly'::text, 'razorpay'::text, 'sub_T2'::text, starts, ends from period $$,
  'the trial became a Growth subscription, paid for the year Razorpay charged');
select results_eq(
  $$ select item_type, ref_key, unit_amount from public.subscription_items
     where subscription_id = (pg_temp.sub()).id order by item_type, ref_key $$,
  $$ values ('module'::text, 'inventory'::text, 1990.00::numeric), ('plan', 'growth', 9990.00) $$,
  'it pays for the plan and the add-on at the prices in the checkout');
select is((select status from public.subscription_changes where id = pg_temp.change('c3')),
  'paid', 'the checkout is paid');
select ok(exists (select 1 from public.tenant_entitlements where tenant_id = pg_temp.t() and module_key = 'crm'),
  'Growth modules are available at once');
select results_eq(
  $$ select amount, method, provider_invoice_id, change_id = pg_temp.change('c3')
     from public.subscription_payments where provider_payment_id = 'pay_1' $$,
  $$ values (14136.40::numeric, 'upi'::text, 'inv_1'::text, true) $$, 'the payment is recorded');
select ok(exists (select 1 from public.notifications where event_key = 'subscription.payment_received'
                  and recipient_user_id = '00000000-0000-0000-0000-000000006701'
                  and payload ->> 'amount' = '₹14,136.40' and payload ->> 'plan_name' = 'Growth'),
  'the owner is told');
select ok(exists (select 1 from audit.logs where action = 'subscription.payment_received' and actor_type = 'system'),
  'the payment is audited');

set local role service_role;
select is(public.apply_subscription_payment('razorpay',
  (select jsonb_build_object('id', 'sub_T2', 'current_start', starts, 'current_end', ends) from period),
  jsonb_build_object('id', 'pay_1', 'amount', 14136.40, 'currency', 'INR')) ->> 'status',
  'duplicate', 'the same payment twice is recorded once');
reset role;

-- ── Renewals ───────────────────────────────────────────────────────────────
set local role service_role;
select is(public.apply_subscription_payment('razorpay',
  (select jsonb_build_object('id', 'sub_T2', 'current_start', ends, 'current_end', ends + interval '1 year') from period),
  jsonb_build_object('id', 'pay_2', 'amount', 14136.40, 'currency', 'INR')) ->> 'kind',
  'renewed', 'the next charge renews it');
reset role;
select is((pg_temp.sub()).current_period_end, (select ends + interval '1 year' from period),
  'paid for another year');

set local role service_role;
select is(public.apply_subscription_payment('razorpay',
  (select jsonb_build_object('id', 'sub_T2', 'current_start', starts, 'current_end', ends) from period),
  jsonb_build_object('id', 'pay_3', 'amount', 14136.40, 'currency', 'INR')) ->> 'kind',
  'renewed', 'a late, older charge is still recorded');
reset role;
select is((pg_temp.sub()).current_period_end, (select ends + interval '1 year' from period),
  'but never moves the period back');

set local role service_role;
select is(public.apply_subscription_payment('razorpay', '{"id": "sub_NOPE"}',
  '{"id": "pay_9", "amount": 10}') ->> 'status', 'unknown', 'a subscription we did not make is unknown');
select throws_ok($$ select public.apply_subscription_payment('razorpay', '{"id": "sub_T2"}', '{"amount": 10}') $$,
  'MZ011', null, 'the payment id is required');
reset role;
select is((select count(*)::int from public.subscription_payments where tenant_id = pg_temp.t()), 3,
  'three payments recorded');
select is((select count(*)::int from public.subscription_events
           where tenant_id = pg_temp.t() and event_type = 'payment_received'), 3,
  'each payment is in the subscription history');

-- ── Already paying, visibility ─────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006701'); end $$;
select throws_ok($$ select public.start_subscription_checkout(pg_temp.t(), 'growth', 'yearly') $$,
  'MZ008', null, 'a business already paying for the plan does not check out for it again');
select is((select count(*)::int from public.subscription_payments), 3, 'the owner sees the payments');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006702'); end $$;
select is((select count(*)::int from public.subscription_payments)
          + (select count(*)::int from public.subscription_changes), 0, 'outsiders see nothing');
reset role;

select * from finish();
rollback;
