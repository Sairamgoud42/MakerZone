-- Task 9.9: Super Admin payments and revenue (migration 20261223090000_admin_revenue):
-- admin_revenue, admin_list_payments, and what admin_dashboard now counts.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(41);

-- S is a Super Admin, H a Support Admin · A, B, C, D own businesses
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000007401', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000007402', 'h@example.com', now()),
  ('00000000-0000-0000-0000-000000007403', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000007404', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000007405', 'c@example.com', now()),
  ('00000000-0000-0000-0000-000000007406', 'd@example.com', now());
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000007401', 'super_admin'),
  ('00000000-0000-0000-0000-000000007402', 'support_admin');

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
-- What the functions returned, by name.
create temp table r (name text primary key, j jsonb);
grant select, insert on r to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007403', 'aal1'); end $$;
insert into ids values ('a', public.provision_tenant('rev-alpha', 'Alpha Pvt Ltd', 'Alpha', 'salon', 'growth'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007404', 'aal1'); end $$;
insert into ids values ('b', public.provision_tenant('rev-beta', 'Beta Pvt Ltd', 'Beta', 'clinic', 'professional'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007405', 'aal1'); end $$;
insert into ids values ('c', public.provision_tenant('rev-gamma', 'Gamma Pvt Ltd', 'Gamma', 'spa'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007406', 'aal1'); end $$;
insert into ids values ('d', public.provision_tenant('rev-delta', 'Delta Pvt Ltd', 'Delta', 'salon'));
reset role;

create function pg_temp.t(p_name text) returns uuid language sql as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.t(text) to authenticated;
create function pg_temp.sub(p_name text) returns uuid language sql as $$
  select id from public.subscriptions where tenant_id = pg_temp.t(p_name)
$$;
-- The start of this month, India time.
create function pg_temp.month_start() returns timestamptz language sql as $$
  select date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'
$$;
grant execute on function pg_temp.month_start() to authenticated;
create function pg_temp.payment(p_provider_id text) returns uuid language sql as $$
  select id from public.subscription_payments where provider_payment_id = p_provider_id
$$;

-- ── The businesses ─────────────────────────────────────────────────────────
-- A: Growth monthly at 999 with a 499 add-on (1,498 a month), paying online.
-- B: Professional yearly at 11,988 (999 a month), paying.
-- C: was on Starter at 499 a month, expired 5 days ago (churned).
-- D: a trial that ended 3 days ago (not churn: it never paid).
update public.subscriptions set status = 'active', billing_cycle = 'monthly', provider = 'razorpay',
                                provider_subscription_id = 'sub_rev_alpha'
where tenant_id = pg_temp.t('a');
update public.subscription_items set unit_amount = 999 where subscription_id = pg_temp.sub('a') and item_type = 'plan';
insert into public.subscription_items (tenant_id, subscription_id, item_type, ref_key, unit_amount)
values (pg_temp.t('a'), pg_temp.sub('a'), 'module', 'inventory', 499);
update public.subscriptions set status = 'active', billing_cycle = 'yearly' where tenant_id = pg_temp.t('b');
update public.subscription_items set unit_amount = 11988 where subscription_id = pg_temp.sub('b') and item_type = 'plan';
update public.subscription_items set unit_amount = 499 where subscription_id = pg_temp.sub('c') and item_type = 'plan';
update public.subscriptions set status = 'expired', status_changed_at = now() - interval '5 days'
where tenant_id = pg_temp.t('c');
update public.subscriptions set status = 'expired', status_changed_at = now() - interval '3 days'
where tenant_id = pg_temp.t('d');

-- A's renewal failed 2 days ago (counted) and once 40 days ago (not).
insert into public.subscription_events
  (tenant_id, subscription_id, event_type, from_status, to_status, created_at)
values
  (pg_temp.t('a'), pg_temp.sub('a'), 'status_changed', 'active', 'past_due', now() - interval '2 days'),
  (pg_temp.t('a'), pg_temp.sub('a'), 'status_changed', 'active', 'past_due', now() - interval '40 days');

-- ── Payments ───────────────────────────────────────────────────────────────
-- A1: A's first payment, last month (its checkout) · A2: A's renewal this month,
-- 100 of it refunded · B1: B's payment two months ago (no checkout recorded).
insert into public.subscription_changes
  (tenant_id, kind, plan_id, billing_cycle, lines, subtotal, tax_rate, tax_amount, total, status,
   provider_subscription_id, subscription_id, paid_at)
select pg_temp.t('a'), 'subscribe', p.id, 'monthly',
       '[{"type": "plan", "key": "growth", "name": "Growth", "amount": 999}]', 1498, 18, 269.64, 1767.64,
       'paid', 'sub_rev_alpha', pg_temp.sub('a'), pg_temp.month_start() - interval '20 days'
from platform.plans p where p.key = 'growth';
insert into public.subscription_payments
  (tenant_id, subscription_id, change_id, provider, provider_payment_id, provider_subscription_id,
   amount, currency, method, period_start, period_end, paid_at)
values
  (pg_temp.t('a'), pg_temp.sub('a'), (select id from public.subscription_changes where provider_subscription_id = 'sub_rev_alpha'),
   'razorpay', 'pay_rev_a1', 'sub_rev_alpha', 1767.64, 'INR', 'upi',
   pg_temp.month_start() - interval '20 days', pg_temp.month_start() + interval '10 days',
   pg_temp.month_start() - interval '20 days'),
  (pg_temp.t('a'), pg_temp.sub('a'), null, 'razorpay', 'pay_rev_a2', 'sub_rev_alpha', 1767.64, 'INR', 'card',
   pg_temp.month_start() + interval '10 days', pg_temp.month_start() + interval '40 days',
   pg_temp.month_start() + interval '1 hour'),
  (pg_temp.t('b'), pg_temp.sub('b'), null, 'razorpay', 'pay_rev_b1', null, 14145.84, 'INR', 'netbanking',
   pg_temp.month_start() - interval '50 days', pg_temp.month_start() + interval '315 days',
   pg_temp.month_start() - interval '50 days');
insert into public.subscription_refunds
  (tenant_id, payment_id, amount, currency, provider, status, provider_refund_id, processed_at, created_at)
values (pg_temp.t('a'), pg_temp.payment('pay_rev_a2'), 100, 'INR', 'razorpay', 'processed', 'rfnd_rev_1',
        pg_temp.month_start() + interval '2 hours', pg_temp.month_start() + interval '2 hours');
-- GST invoices: A1 last month, A2 this month, and the credit note for the refund.
insert into public.subscription_invoices
  (tenant_id, kind, number, financial_year, sequence, issue_date, payment_id, seller, buyer,
   place_of_supply, supply, sac_code, lines, currency, subtotal, tax_rate, cgst, sgst, tax_total, total)
values
  (pg_temp.t('a'), 'invoice', 'MZ/26-27/07401', '2026-27', 7401,
   ((pg_temp.month_start() - interval '20 days') at time zone 'Asia/Kolkata')::date, pg_temp.payment('pay_rev_a1'),
   '{}', '{}', '29', 'intra', '998315', '[{"description": "Growth plan", "amount": 1498}]', 'INR',
   1498, 18, 134.82, 134.82, 269.64, 1767.64),
  (pg_temp.t('a'), 'invoice', 'MZ/26-27/07402', '2026-27', 7402,
   ((pg_temp.month_start() + interval '1 hour') at time zone 'Asia/Kolkata')::date, pg_temp.payment('pay_rev_a2'),
   '{}', '{}', '29', 'intra', '998315', '[{"description": "Growth plan", "amount": 1498}]', 'INR',
   1498, 18, 134.82, 134.82, 269.64, 1767.64);
insert into public.subscription_invoices
  (tenant_id, kind, number, financial_year, sequence, issue_date, payment_id, refund_id, invoice_id, seller, buyer,
   place_of_supply, supply, sac_code, lines, currency, subtotal, tax_rate, cgst, sgst, tax_total, total)
select pg_temp.t('a'), 'credit_note', 'MZCN/26-27/7401', '2026-27', 7401,
       ((pg_temp.month_start() + interval '2 hours') at time zone 'Asia/Kolkata')::date,
       sr.payment_id, sr.id, si.id, '{}', '{}', '29', 'intra', '998315',
       '[{"description": "Unused days", "amount": 84.75}]', 'INR', 84.75, 18, 7.62, 7.63, 15.25, 100
from public.subscription_refunds sr
join public.subscription_invoices si on si.payment_id = sr.payment_id and si.kind = 'invoice'
where sr.provider_refund_id = 'rfnd_rev_1';

-- ── Who may call them ──────────────────────────────────────────────────────
select function_privs_are('public', 'admin_revenue', array['integer'], 'anon', array[]::text[],
  'visitors can''t see revenue');
select function_privs_are('public', 'admin_list_payments', array['text', 'date', 'date', 'integer', 'text'],
  'anon', array[]::text[], 'nor payments');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007403'); end $$;
select throws_ok($$ select public.admin_revenue() $$, '42501', null, 'business owners can''t see revenue');
select throws_ok($$ select public.admin_list_payments() $$, '42501', null, 'nor payments');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007401', 'aal1'); end $$;
select throws_ok($$ select public.admin_list_payments() $$, '42501', null, 'a Super Admin needs MFA first');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007402'); end $$;
select throws_ok($$ select public.admin_revenue() $$, '42501', null, 'revenue is for Super Admins (§15.3)');
insert into r values
  ('support payments', public.admin_list_payments()),
  ('support dashboard', public.admin_dashboard());
reset role;
select is((select (j -> 'summary' ->> 'payments')::int from r where name = 'support payments'), 3,
  'Support Admins see the payments');
select is((select j -> 'revenue' from r where name = 'support dashboard'), 'null'::jsonb,
  'but not the dashboard''s revenue');
select is((select (j -> 'billing' ->> 'failed_payments_30d')::int from r where name = 'support dashboard'), 1,
  'though they see failed payments');

-- ── Revenue (Super Admin) ──────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007401'); end $$;
insert into r values
  ('revenue', public.admin_revenue()),
  ('dashboard', public.admin_dashboard()),
  ('all', public.admin_list_payments()),
  ('alpha', public.admin_list_payments('alpha')),
  ('by id', public.admin_list_payments('pay_rev_b1')),
  ('this month', public.admin_list_payments(null, (pg_temp.month_start() at time zone 'Asia/Kolkata')::date)),
  ('before', public.admin_list_payments(null, null,
     ((pg_temp.month_start() - interval '1 day') at time zone 'Asia/Kolkata')::date)),
  ('page 1', public.admin_list_payments(null, null, null, 2));
insert into r select 'page 2', public.admin_list_payments(null, null, null, 2,
  (select j ->> 'next_cursor' from r where name = 'page 1'));
select throws_ok($$ select public.admin_revenue(0) $$, 'MZ011', null, 'at least one month');
select throws_ok($$ select public.admin_revenue(37) $$, 'MZ011', null, 'at most 36');
select throws_ok($$ select public.admin_list_payments(null, current_date, current_date - 1) $$,
  'MZ011', null, 'the start date can''t be after the end');
select throws_ok($$ select public.admin_list_payments(null, null, null, 50, 'nonsense') $$,
  'MZ011', null, 'nor the cursor be made up');
reset role;

create function pg_temp.v(p_path text[]) returns jsonb language sql as $$
  select j #> p_path from r where name = 'revenue'
$$;

select is((pg_temp.v('{mrr}'))::numeric, 2497::numeric, 'MRR: 1,498 (plan and add-on) + 11,988 / 12');
select is((pg_temp.v('{arr}'))::numeric, 29964::numeric, 'ARR: MRR × 12');
select is((pg_temp.v('{paying}'))::int, 2, 'paying: not the expired ones');
select is((pg_temp.v('{arpu}'))::numeric, 1248.50, 'ARPU: MRR per paying business');
select is(pg_temp.v('{churn}'), '{"churned_30d": 1, "lost_mrr_30d": 499.00, "rate_30d": 0.3333}'::jsonb,
  'churn: the business that paid and stopped, not the trial that ended');
select is((pg_temp.v('{failed_payments_30d}'))::int, 1, 'failed payments: in the last 30 days');
select is((select array_agg(p ->> 'key' order by o) from jsonb_array_elements(pg_temp.v('{plans}')) with ordinality x(p, o)),
  array['growth', 'professional'], 'plan mix, the biggest first');
select is((select (p ->> 'mrr')::numeric from jsonb_array_elements(pg_temp.v('{plans}')) p where p ->> 'key' = 'growth'),
  1498::numeric, 'with what each brings in');
select is(pg_temp.v('{cycles}'),
  '{"monthly": {"paying": 1, "mrr": 1498.00}, "yearly": {"paying": 1, "mrr": 999.00}}'::jsonb, 'and each cycle');

-- The months: twelve, oldest first, ending with this one (India time).
select is(jsonb_array_length(pg_temp.v('{months}')), 12, 'twelve months');
select is(pg_temp.v('{months,11,month}') #>> '{}', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM'),
  'ending with this one');
-- (Whether C's expiry, 5 days ago, falls in this month depends on the date: checked below.)
select is((pg_temp.v('{months,11}') - 'month') - 'churned',
  '{"payments": 1, "collected": 1767.64, "refunded": 100, "revenue": 1413.25, "gst": 254.39,
    "new_paying": 0}'::jsonb,
  'this month: the renewal, its refund, invoices less credit notes');
select is((pg_temp.v('{months,10}') ->> 'new_paying')::int, 1, 'A started paying last month');
select is((pg_temp.v('{months,9}') ->> 'new_paying')::int, 1, 'B the month before');
select is((select sum((m ->> 'churned')::int)::int from jsonb_array_elements(pg_temp.v('{months}')) m), 1,
  'one business stopped paying in the year');

-- The dashboard counts the same way.
select is((select j -> 'revenue' from r where name = 'dashboard'),
  '{"currency": "INR", "mrr": 2497.00, "arr": 29964.00, "paying": 2}'::jsonb, 'the dashboard''s MRR matches');
select is((select (j -> 'growth' ->> 'churned_30d')::int from r where name = 'dashboard'), 1,
  'and its churn leaves the trial out');

-- ── Payments (Super Admin) ─────────────────────────────────────────────────
select is((select j -> 'summary' from r where name = 'all'),
  '{"payments": 3, "collected": 17681.12, "refunded": 100}'::jsonb, 'totals of everything matched');
select is((select array_agg(p ->> 'provider_payment_id' order by o)
           from r, jsonb_array_elements(j -> 'data') with ordinality x(p, o) where name = 'all'),
  array['pay_rev_a2', 'pay_rev_a1', 'pay_rev_b1'], 'newest first');
select is((select jsonb_build_object('kind', p -> 'kind', 'plan', p -> 'plan_name', 'cycle', p -> 'billing_cycle',
                                     'business', p -> 'business' -> 'name', 'invoice', p -> 'invoice' -> 'number',
                                     'refunds', (p -> 'refunds' -> 0) - 'id')
           from r, jsonb_array_elements(j -> 'data') p where name = 'all' and p ->> 'provider_payment_id' = 'pay_rev_a2'),
  '{"kind": "renewal", "cycle": "monthly", "business": "Alpha", "invoice": "MZ/26-27/07402",
    "refunds": {"amount": 100, "status": "processed", "credit_note": "MZCN/26-27/7401"}}'::jsonb
    || jsonb_build_object('plan', (select name from platform.plans where key = 'growth')),
  'a renewal: the plan of the subscription it renews, its invoice and refund');
select is((select p ->> 'kind' from r, jsonb_array_elements(j -> 'data') p
           where name = 'all' and p ->> 'provider_payment_id' = 'pay_rev_a1'),
  'subscribe', 'a first payment: the checkout it paid for');
select is((select (j -> 'summary' ->> 'payments')::int from r where name = 'alpha'), 2, 'search by business');
select is((select j -> 'data' -> 0 ->> 'provider_payment_id' from r where name = 'by id'), 'pay_rev_b1',
  'or by Razorpay payment id');
select is((select array_agg(p ->> 'provider_payment_id')
           from r, jsonb_array_elements(j -> 'data') p where name = 'this month'),
  array['pay_rev_a2'], 'from a date (India time)');
select is((select array_agg(p ->> 'provider_payment_id' order by p ->> 'provider_payment_id')
           from r, jsonb_array_elements(j -> 'data') p where name = 'before'),
  array['pay_rev_a1', 'pay_rev_b1'], 'until a date, that day included');
select is((select array[jsonb_array_length(a.j -> 'data'), jsonb_array_length(b.j -> 'data')]
           from r a, r b where a.name = 'page 1' and b.name = 'page 2'),
  array[2, 1], 'pages');
select is((select b.j -> 'data' -> 0 ->> 'provider_payment_id' from r b where b.name = 'page 2'), 'pay_rev_b1',
  'the next page carries on where the first stopped');
select is((select array[a.j ->> 'next_cursor' is not null, b.j ->> 'next_cursor' is null,
                        a.j -> 'summary' = b.j -> 'summary']
           from r a, r b where a.name = 'page 1' and b.name = 'page 2'),
  array[true, true, true], 'the last page says so, and the totals are of everything matched');

select * from finish();
rollback;
