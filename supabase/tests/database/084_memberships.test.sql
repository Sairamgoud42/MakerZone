-- Task 11.2: memberships (migration 20270103090000_memberships).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(93);

-- A owns T1 (Main, North; Professional plan, so Salon) · M manages Main ·
-- B owns T2 (Starter plan: no Salon).
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000008401', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000008402', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000008403', 'm@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;

-- Sessions as create_membership takes them; p_services: "service*10".
create function pg_temp.sessions(p_name text, p_price numeric, p_services text[], p_more jsonb default '{}')
returns jsonb language sql stable as $$
  select jsonb_build_object('kind', 'sessions', 'name', p_name, 'price', p_price, 'validity_days', 30, 'services', (
    select jsonb_agg(jsonb_build_object('service_id', pg_temp.id(split_part(i, '*', 1)),
                                        'sessions', split_part(i, '*', 2)::integer) order by o)
    from unnest(p_services) with ordinality as t (i, o))) || p_more
$$;
grant execute on function pg_temp.sessions(text, numeric, text[], jsonb) to authenticated;

-- Bills one line at Main to a customer (null: a walk-in); keeps the invoice's id under p_name.
create function pg_temp.bill(p_name text, p_customer text, p_line jsonb) returns void language plpgsql as $$
begin
  insert into ids values (p_name, public.create_invoice(pg_temp.id('t1'), jsonb_strip_nulls(jsonb_build_object(
    'branch_id', pg_temp.id('main'), 'customer_id', pg_temp.id(p_customer), 'lines', jsonb_build_array(p_line)))));
end;
$$;
grant execute on function pg_temp.bill(text, text, jsonb) to authenticated;
create function pg_temp.sell(p_name text, p_customer text, p_membership text) returns void language plpgsql as $$
begin
  perform pg_temp.bill(p_name, p_customer, jsonb_build_object('membership_id', pg_temp.id(p_membership)));
  insert into ids select p_name || ' held', id from public.customer_memberships where invoice_id = pg_temp.id(p_name);
end;
$$;
grant execute on function pg_temp.sell(text, text, text) to authenticated;
-- A line using sessions.
create function pg_temp.use(p_held text, p_service text, p_qty integer default 1) returns jsonb language sql stable as $$
  select jsonb_build_object('customer_membership_id', pg_temp.id(p_held), 'service_id', pg_temp.id(p_service),
                            'qty', p_qty)
$$;
grant execute on function pg_temp.use(text, text, integer) to authenticated;
-- Pays an invoice: in cash, or from a membership.
create function pg_temp.pay(p_invoice text, p_amount numeric, p_held text default null) returns void language plpgsql as $$
begin
  perform public.record_payments(pg_temp.id(p_invoice), jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
    'method', case when p_held is null then 'cash' else 'membership' end, 'amount', p_amount,
    'customer_membership_id', pg_temp.id(p_held)))));
end;
$$;
grant execute on function pg_temp.pay(text, numeric, text) to authenticated;
-- Reverses an invoice's largest payment (all are made at the same now()).
create function pg_temp.unpay(p_invoice text) returns void language plpgsql as $$
begin
  perform public.reverse_payment((select id from public.payments
    where invoice_id = pg_temp.id(p_invoice) and status = 'completed' order by amount desc limit 1), 'Mistake');
end;
$$;
grant execute on function pg_temp.unpay(text) to authenticated;
-- What list_customer_memberships says of one: '' when it isn't listed.
create function pg_temp.held(p_customer text, p_held text, p_usable boolean default false) returns jsonb
language sql stable as $$
  select e from jsonb_array_elements(public.list_customer_memberships(pg_temp.id(p_customer), p_usable)) e
  where e ->> 'id' = pg_temp.id(p_held)::text
$$;
grant execute on function pg_temp.held(text, text, boolean) to authenticated;
create function pg_temp.used(p_held text, p_service text) returns integer language sql stable as $$
  select used::integer from public.customer_membership_services
  where customer_membership_id = pg_temp.id(p_held) and service_id = pg_temp.id(p_service)
$$;
grant execute on function pg_temp.used(text, text) to authenticated;
create function pg_temp.balance(p_held text) returns numeric language sql stable as $$
  select balance from public.customer_memberships where id = pg_temp.id(p_held)
$$;
grant execute on function pg_temp.balance(text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008401'); end $$;
insert into ids values ('t1', public.provision_tenant('memb-one', 'One', 'One', 'salon', p_plan_key => 'professional'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008402'); end $$;
insert into ids values ('t2', public.provision_tenant('memb-two', 'Two', 'Two', 'salon'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
-- Registered for GST, so tax is charged.
update public.tenant_branches set gstin = '29ABCDE1234F1Z5', state_code = '29' where id = pg_temp.id('main');
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f843', pg_temp.id('t1'), '00000000-0000-0000-0000-000000008403', false, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f843', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000f843', r.id
from public.roles r where r.tenant_id = pg_temp.id('t1') and r.key = 'branch_manager';

insert into ids values ('facial', gen_random_uuid()), ('cut', gen_random_uuid()), ('nails', gen_random_uuid()),
  ('theirs', gen_random_uuid()), ('asha', gen_random_uuid()), ('priya', gen_random_uuid()),
  ('ravi', gen_random_uuid()), ('gst', gen_random_uuid());
insert into public.tax_rates (id, tenant_id, name, rate) values (pg_temp.id('gst'), pg_temp.id('t1'), 'Salon 18', 18);
insert into public.services (id, tenant_id, name, duration_min, price, sac_code, tax_rate_id, price_includes_tax) values
  (pg_temp.id('facial'), pg_temp.id('t1'), 'Facial', 60, 1200, '999721', pg_temp.id('gst'), false),
  (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 500, null, null, null),
  (pg_temp.id('nails'), pg_temp.id('t1'), 'Nails', 30, 400, null, null, null),
  (pg_temp.id('theirs'), pg_temp.id('t2'), 'Theirs', 30, 100, null, null, null);
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha');
insert into public.customers (id, tenant_id, full_name) values
  (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya'), (pg_temp.id('ravi'), pg_temp.id('t1'), 'Ravi');

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'create_membership', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot add memberships');
select function_privs_are('public', 'update_membership', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot change memberships');
select function_privs_are('public', 'delete_membership', array['uuid'], 'anon', array[]::text[],
  'anon cannot remove memberships');
select function_privs_are('public', 'list_customer_memberships', array['uuid', 'boolean'], 'anon', array[]::text[],
  'anon cannot see what customers hold');
select table_privs_are('public', t, 'authenticated', array['SELECT'], 'members only read ' || t)
from unnest(array['memberships', 'membership_services', 'customer_memberships', 'customer_membership_services',
                  'membership_redemptions']) t;

-- ── What is sold ───────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008402'); end $$;
select throws_ok($$ select public.create_membership(pg_temp.id('t2'), pg_temp.sessions('Ten', 1, '{theirs*10}')) $$,
  '22023', 'this needs the Salon Management module', 'memberships come with the Salon module');
select throws_ok($$ select public.create_membership(pg_temp.id('t1'), pg_temp.sessions('Ten', 1, '{cut*10}')) $$,
  '42501', null, 'not in someone else''s business');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008403'); end $$;
select throws_ok($$ select public.create_membership(pg_temp.id('t1'), pg_temp.sessions('Ten', 1, '{cut*10}')) $$,
  '42501', null, 'a branch manager can''t add one');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008401'); end $$;
insert into ids select 'glow', public.create_membership(pg_temp.id('t1'), pg_temp.sessions(' Glow club ', 2000,
  '{facial*3,cut*1}', jsonb_build_object('tax_rate_id', pg_temp.id('gst'), 'price_includes_tax', false,
                                         'sac_code', '999721')));
insert into ids select 'gold', public.create_membership(pg_temp.id('t1'),
  '{"kind": "value", "name": "Gold card", "price": 5000, "credit": 6000, "validity_days": 365}');
select results_eq(
  $$ select m.name, m.kind, m.price, m.validity_days, s.name, ms.sessions::int
     from public.memberships m join public.membership_services ms on ms.membership_id = m.id
     join public.services s on s.id = ms.service_id
     where m.id = pg_temp.id('glow') order by ms.position $$,
  $$ values ('Glow club', 'sessions', 2000.00::numeric, 30, 'Facial', 3),
            ('Glow club', 'sessions', 2000.00::numeric, 30, 'Cut', 1) $$,
  'the owner adds sessions of services, in order');
select throws_ok($$ select public.create_membership(pg_temp.id('t1'), pg_temp.sessions('glow CLUB', 1, '{cut*1}')) $$,
  '23505', null, 'names are unique, in any case');
select throws_ok($$ select public.create_membership(pg_temp.id('t1'), pg_temp.sessions('X', 1, '{cut*1}') - 'kind') $$,
  '22023', 'kind: choose sessions or value', 'it has a kind');
select throws_ok($$ select public.create_membership(pg_temp.id('t1'), pg_temp.sessions('X', 1, '{cut*1}') - 'services') $$,
  '22023', 'services: choose 1 to 20 services', 'sessions are of services');
select throws_ok($$ select public.create_membership(pg_temp.id('t1'), pg_temp.sessions('X', 1, '{cut*101}')) $$,
  '22023', 'services: give 1 to 100 sessions of each (service 1)', 'up to 100 of each');
select throws_ok($$ select public.create_membership(pg_temp.id('t1'), pg_temp.sessions('X', 1, '{cut*1,cut*2}')) $$,
  '22023', 'services: list each service once, with its sessions', 'each service is listed once');
select throws_ok($$ select public.create_membership(pg_temp.id('t1'), pg_temp.sessions('X', 1, '{theirs*1}')) $$,
  '22023', 'services: choose a service of this business (service 1)', 'only the business''s services');
select throws_ok($$ select public.create_membership(pg_temp.id('t1'), pg_temp.sessions('X', 1, '{cut*1}', '{"credit": 5}')) $$,
  '22023', 'credit: only a balance membership has an amount to spend', 'sessions have no balance');
select throws_ok($$ select public.create_membership(pg_temp.id('t1'), pg_temp.sessions('X', 1, '{cut*1}', '{"validity_days": 0}')) $$,
  '22023', 'validity_days: use 1 to 3650 days', 'it is valid for some days');
select throws_ok($$ select public.create_membership(pg_temp.id('t1'),
    '{"kind": "value", "name": "X", "price": 1, "validity_days": 5}') $$,
  '22023', 'credit: enter what the customer can spend, up to 1,00,00,000', 'a balance has an amount');
select throws_ok($$ select public.create_membership(pg_temp.id('t1'), jsonb_build_object('kind', 'value', 'name', 'X',
    'price', 1, 'credit', 5, 'validity_days', 5, 'tax_rate_id', pg_temp.id('gst'))) $$,
  '22023', 'a balance is sold without tax; the bills it pays are taxed', 'a balance is not taxed twice');

-- ── Selling ────────────────────────────────────────────────────────────────
select throws_ok($$ select pg_temp.sell('x', null, 'glow') $$,
  '22023', 'line 1: choose the customer who is buying Glow club', 'sold to a customer');
select throws_ok($$ select pg_temp.bill('x', 'priya', jsonb_build_object('membership_id', pg_temp.id('glow'), 'qty', 2)) $$,
  '22023', 'line 1: sell one membership per line', 'one per line');
select throws_ok($$ select pg_temp.bill('x', 'priya', jsonb_build_object('membership_id', pg_temp.id('glow'), 'unit_price', 2)) $$,
  '22023', 'unknown field: unit_price', 'at its own price');
do $$ begin perform pg_temp.sell('s1', 'priya', 'glow'); end $$;
select results_eq(
  $$ select it.item_type, it.description, it.membership_id, it.hsn_sac, it.taxable_value, it.line_total, i.grand_total
     from public.invoice_items it join public.invoices i on i.id = it.invoice_id where i.id = pg_temp.id('s1') $$,
  $$ values ('membership', 'Glow club', pg_temp.id('glow'), '999721', 2000.00::numeric, 2360.00::numeric,
             2360.00::numeric) $$,
  'sessions are taxed when sold');
select results_eq(
  $$ select cm.customer_id, cm.name, cm.expires_on - cm.starts_on, cs.service_id, cs.sessions::int, cs.used::int
     from public.customer_memberships cm
     join public.customer_membership_services cs on cs.customer_membership_id = cm.id
     where cm.invoice_id = pg_temp.id('s1') order by cs.position $$,
  $$ values (pg_temp.id('priya'), 'Glow club', 30, pg_temp.id('facial'), 3, 0),
            (pg_temp.id('priya'), 'Glow club', 30, pg_temp.id('cut'), 1, 0) $$,
  'the customer gets a copy of what was sold');
select is(pg_temp.held('priya', 's1 held') ->> 'status', 'unpaid', 'not usable until it is paid for');
select throws_ok($$ select pg_temp.bill('x', 'priya', pg_temp.use('s1 held', 'facial')) $$,
  '22023', 'line 1: Glow club is not paid for yet', 'so no session can be used');
do $$ begin perform pg_temp.pay('s1', 1000); end $$;
select is(pg_temp.held('priya', 's1 held') ->> 'status', 'unpaid', 'nor when part is paid');
do $$ begin perform pg_temp.pay('s1', 1360); end $$;
select is(pg_temp.held('priya', 's1 held') ->> 'status', 'active', 'paid in full, it can be used');

-- ── Using sessions ─────────────────────────────────────────────────────────
select lives_ok($$ select pg_temp.bill('u1', 'priya', pg_temp.use('s1 held', 'facial', 2)
    || jsonb_build_object('staff_id', pg_temp.id('asha'))) $$, 'two sessions on a bill');
select results_eq(
  $$ select it.item_type, it.item_id, it.description, it.qty::int, it.staff_id, it.line_total, i.grand_total, i.status,
            i.discount_total
     from public.invoice_items it join public.invoices i on i.id = it.invoice_id where i.id = pg_temp.id('u1') $$,
  $$ values ('service', pg_temp.id('facial'), 'Facial (Glow club)', 2, pg_temp.id('asha'), 0.00::numeric,
             0.00::numeric, 'paid', 0.00::numeric) $$,
  'billed at zero, not as a discount, with who did it');
select is(pg_temp.used('s1 held', 'facial'), 2, 'and taken from the membership');
select results_eq(
  $$ select entry, service_id, sessions::int, amount, invoice_id from public.membership_redemptions
     where customer_membership_id = pg_temp.id('s1 held') $$,
  $$ values ('redeemed', pg_temp.id('facial'), 2, null::numeric, pg_temp.id('u1')) $$, 'the ledger says so');
select throws_ok($$ select pg_temp.bill('x', 'priya', pg_temp.use('s1 held', 'facial', 2)) $$,
  '22023', 'line 1: Glow club has 1 session left of this service', 'no more than are left');
select throws_ok($$ select pg_temp.bill('x', 'priya', pg_temp.use('s1 held', 'nails')) $$,
  '22023', 'line 1: Glow club has no sessions left of this service', 'only of its services');
select throws_ok($$ select public.create_invoice(pg_temp.id('t1'), jsonb_build_object('branch_id', pg_temp.id('main'),
    'customer_id', pg_temp.id('priya'), 'lines', jsonb_build_array(pg_temp.use('s1 held', 'facial'),
                                                                   pg_temp.use('s1 held', 'facial')))) $$,
  '22023', 'line 2: Glow club has no sessions left of this service', 'counted over the whole bill');
select is(pg_temp.used('s1 held', 'facial'), 2, 'a refused bill takes nothing');
select throws_ok($$ select pg_temp.bill('x', 'ravi', pg_temp.use('s1 held', 'facial')) $$,
  '22023', 'line 1: choose a membership of the customer being billed', 'only on its customer''s bills');
select throws_ok($$ select pg_temp.bill('x', null, pg_temp.use('s1 held', 'facial')) $$,
  '22023', 'line 1: choose a membership of the customer being billed', 'not on a walk-in''s');
select throws_ok($$ select pg_temp.bill('x', 'priya', pg_temp.use('s1 held', 'facial') || '{"unit_price": 5}') $$,
  '22023', 'unknown field: unit_price', 'a session has no price');
select throws_ok($$ select pg_temp.bill('x', 'priya', pg_temp.use('s1 held', 'facial') - 'service_id') $$,
  '22023', 'line 1: choose the service to use a session for', 'it is for a service');

-- ── Undoing ────────────────────────────────────────────────────────────────
select throws_ok($$ select pg_temp.unpay('s1') $$,
  'MZ027', 'Glow club was sold on this invoice and has been used', 'once used, its payment can''t be reversed');
do $$ begin perform public.cancel_invoice(pg_temp.id('u1'), 'Wrong customer'); end $$;
select is(pg_temp.used('s1 held', 'facial'), 0, 'cancelling the bill gives the sessions back');
select results_eq(
  $$ select entry, sessions::int from public.membership_redemptions
     where customer_membership_id = pg_temp.id('s1 held') order by entry $$,
  $$ values ('redeemed', 2), ('restored', 2) $$, 'with an entry of its own');
select lives_ok($$ select pg_temp.unpay('s1') $$, 'unused again, the payment can be reversed');
select is(pg_temp.held('priya', 's1 held') ->> 'status', 'unpaid', 'and it can''t be used until it is paid again');
do $$ begin perform pg_temp.pay('s1', 1360); end $$;

do $$ begin perform pg_temp.sell('s2', 'priya', 'glow'); end $$;
do $$ begin perform public.cancel_invoice(pg_temp.id('s2'), 'Changed their mind'); end $$;
select is(pg_temp.held('priya', 's2 held') ->> 'status', 'cancelled', 'cancelling the sale ends it');
select throws_ok($$ select pg_temp.bill('x', 'priya', pg_temp.use('s2 held', 'facial')) $$,
  '22023', 'line 1: Glow club was cancelled', 'for good');

-- Sold for nothing: its bill has no payment to reverse, so cancelling is what's refused.
insert into ids select 'free', public.create_membership(pg_temp.id('t1'), pg_temp.sessions('Trial', 0, '{cut*1}'));
do $$ begin perform pg_temp.sell('s3', 'ravi', 'free'); end $$;
do $$ begin perform pg_temp.bill('u2', 'ravi', pg_temp.use('s3 held', 'cut')); end $$;
select is(pg_temp.held('ravi', 's3 held') ->> 'status', 'used', 'a free one works at once; nothing is left');
select throws_ok($$ select public.cancel_invoice(pg_temp.id('s3'), 'Oops') $$,
  'MZ027', null, 'a used one''s sale can''t be cancelled');

-- ── A balance ──────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.sell('g1', 'priya', 'gold'); end $$;
select is((select tax_total from public.invoices where id = pg_temp.id('g1')), 0.00, 'a balance is sold without tax');
do $$ begin perform pg_temp.pay('g1', 5000); end $$;
do $$ begin perform pg_temp.bill('b1', 'priya', jsonb_build_object('service_id', pg_temp.id('facial'))); end $$;
select is((select grand_total from public.invoices where id = pg_temp.id('b1')), 1416.00, 'the bill it pays is taxed');
select throws_ok($$ select pg_temp.pay('b1', 100, 's1 held') $$,
  '22023', 'payment 1: Glow club is for sessions, not a balance to pay with', 'sessions don''t pay');
select throws_ok($$ select public.record_payments(pg_temp.id('b1'), '[{"method": "membership", "amount": 5}]') $$,
  '22023', 'payment 1: choose a membership of the customer being billed', 'it says which membership');
select throws_ok($$ select public.record_payments(pg_temp.id('b1'), jsonb_build_array(jsonb_build_object(
    'method', 'cash', 'amount', 5, 'customer_membership_id', pg_temp.id('g1 held')))) $$,
  '22023', 'payment 1: only a membership payment names a membership', 'cash doesn''t');
select lives_ok($$ select pg_temp.pay('b1', 1416, 'g1 held') $$, 'paid from the balance');
select results_eq(
  $$ select i.status, i.amount_paid, pg_temp.balance('g1 held'), p.method
     from public.invoices i join public.payments p on p.invoice_id = i.id where i.id = pg_temp.id('b1') $$,
  $$ values ('paid', 1416.00::numeric, 4584.00::numeric, 'membership') $$, 'the bill is paid, the balance is less');
select throws_ok($$ select pg_temp.unpay('g1') $$, 'MZ027', null, 'a spent balance''s sale stays paid');

do $$ begin perform pg_temp.bill('b2', 'priya', jsonb_build_object('service_id', pg_temp.id('cut'), 'qty', 10)); end $$;
select throws_ok($$ select pg_temp.pay('b2', 5000, 'g1 held') $$,
  '22023', 'payment 1: Gold card has 4584.00 left', 'no more than is left');
select throws_ok($$ select public.record_payments(pg_temp.id('b2'), (select jsonb_agg(jsonb_build_object(
    'method', 'membership', 'amount', 2500, 'customer_membership_id', pg_temp.id('g1 held'))) from generate_series(1, 2))) $$,
  '22023', 'payment 2: Gold card has 2084.00 left', 'counted over a split payment');
do $$ begin perform public.record_payments(pg_temp.id('b2'), jsonb_build_array(
  jsonb_build_object('method', 'membership', 'amount', 4584, 'customer_membership_id', pg_temp.id('g1 held')),
  '{"method": "cash", "amount": 416}'::jsonb)); end $$;
select results_eq($$ select status, pg_temp.balance('g1 held') from public.invoices where id = pg_temp.id('b2') $$,
  $$ values ('paid', 0.00::numeric) $$, 'split with cash');
select is(pg_temp.held('priya', 'g1 held') ->> 'status', 'used', 'nothing is left');

do $$ begin perform pg_temp.sell('g2', 'priya', 'gold'); end $$;
select throws_ok($$ select pg_temp.pay('g2', 10, 'g1 held') $$,
  '22023', 'payment 1: a membership can''t pay for a membership', 'a balance doesn''t buy another');

do $$ begin perform pg_temp.unpay('b1'); end $$;
select is(pg_temp.balance('g1 held'), 1416.00, 'reversing the payment gives the balance back');
select results_eq(
  $$ select entry, count(*)::int, sum(amount) from public.membership_redemptions
     where customer_membership_id = pg_temp.id('g1 held') group by entry order by entry $$,
  $$ values ('redeemed', 2, 6000.00::numeric), ('restored', 1, 1416.00::numeric) $$, 'the ledger keeps both');

-- ── What was collected ─────────────────────────────────────────────────────
-- Cash: 2360 for Glow club, 5000 for Gold, 416 on a bill.
select is((public.payment_summary(pg_temp.id('t1'), current_date - 1, current_date + 1) ->> 'total')::numeric, 7776.00,
  'money spent from a balance isn''t collected again');
reset role;
select is((select sum(amount) from public.daily_payment_summary where tenant_id = pg_temp.id('t1')), 7776.00,
  'nor counted in the daily summaries');
do $$ begin perform app_private.rebuild_daily_summaries(pg_temp.id('t1')); end $$;
select is((select sum(amount) from public.daily_payment_summary where tenant_id = pg_temp.id('t1')), 7776.00,
  'rebuilt, they say the same');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008401'); end $$;
select results_eq(
  $$ select r ->> 'name', (r ->> 'service_id') is null, (r ->> 'sold')::numeric::int
     from jsonb_array_elements(public.report_services(pg_temp.id('t1'), current_date - 1, current_date + 1) -> 'rows') r
     where r ->> 'name' in ('Memberships', 'Cut') order by 1 $$,
  $$ values ('Cut', false, 11), ('Memberships', true, 4) $$,
  'the services report counts sessions used, and memberships sold as a row');

-- ── Its last day ───────────────────────────────────────────────────────────
reset role;
update public.customer_memberships
set starts_on = app_private.business_today(tenant_id) - 30, expires_on = app_private.business_today(tenant_id)
where id = pg_temp.id('s1 held');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008401'); end $$;
select lives_ok($$ select pg_temp.bill('u3', 'priya', pg_temp.use('s1 held', 'facial')) $$, 'usable on its last day');
reset role;
update public.customer_memberships
set starts_on = '2026-01-01', expires_on = '2026-01-31' where id = pg_temp.id('s1 held');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008401'); end $$;
select throws_ok($$ select pg_temp.bill('x', 'priya', pg_temp.use('s1 held', 'facial')) $$,
  '22023', 'line 1: Glow club ended on 31 Jan 2026', 'not after it');
select is(pg_temp.held('priya', 's1 held') ->> 'status', 'expired', 'it says it expired');
select is(pg_temp.held('priya', 's1 held', true), null, 'and isn''t offered at the counter');
select is(jsonb_array_length(pg_temp.held('priya', 's1 held') -> 'uses'), 3, 'its uses stay listed');

-- ── Billing an appointment ─────────────────────────────────────────────────
do $$ begin perform pg_temp.sell('s4', 'ravi', 'glow'); end $$;
do $$ begin perform pg_temp.pay('s4', 2360); end $$;
reset role;
-- Ravi's visit an hour ago: two cuts (one session is left of it) and a facial.
insert into ids values ('visit', gen_random_uuid());
insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at)
values (pg_temp.id('visit'), pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('ravi'), pg_temp.id('asha'),
        now() - interval '1 hour', now() - interval '15 minutes');
insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id, start_at, end_at,
                                         blocked_start, blocked_end, price)
select pg_temp.id('t1'), pg_temp.id('visit'), n, pg_temp.id(s), pg_temp.id('asha'), at, at + interval '15 minutes', at,
       at + interval '15 minutes', p
from (values (1, 'cut', 450), (2, 'cut', 450), (3, 'facial', 1000)) as v (n, s, p)
cross join lateral (select now() - interval '1 hour' + (n - 1) * interval '15 minutes' as at) t;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008401'); end $$;
select throws_ok($$ select public.invoice_appointment(pg_temp.id('visit'), '{"version": 1, "use_memberships": 1}') $$,
  '22023', 'use_memberships must be true or false', 'use_memberships is a yes or no');
insert into ids select 'visit bill', (public.invoice_appointment(pg_temp.id('visit'),
  jsonb_build_object('version', a.version, 'use_memberships', true)) ->> 'id')::uuid
from public.appointments a where a.id = pg_temp.id('visit');
select results_eq(
  $$ select description, unit_price from public.invoice_items where invoice_id = pg_temp.id('visit bill') order by position $$,
  $$ values ('Cut (Glow club)', 0.00::numeric), ('Cut', 450.00::numeric), ('Facial (Glow club)', 0.00::numeric) $$,
  'an appointment uses the sessions there are, and bills the rest');
select is(pg_temp.used('s4 held', 'cut'), 1, 'they are taken from the membership');

-- ── Changing and removing what is sold ─────────────────────────────────────
do $$ begin perform public.update_membership(pg_temp.id('glow'), jsonb_build_object('name', 'Glow plus', 'price', 3000,
  'services', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('nails'), 'sessions', 5)))); end $$;
select results_eq(
  $$ select m.name, m.price, m.validity_days, ms.service_id, ms.sessions::int
     from public.memberships m join public.membership_services ms on ms.membership_id = m.id where m.id = pg_temp.id('glow') $$,
  $$ values ('Glow plus', 3000.00::numeric, 30, pg_temp.id('nails'), 5) $$, 'the owner changes what is sold');
select results_eq(
  $$ select cm.name, count(*)::int from public.customer_memberships cm
     join public.customer_membership_services cs on cs.customer_membership_id = cm.id
     where cm.id = pg_temp.id('s4 held') group by cm.name $$,
  $$ values ('Glow club', 2) $$, 'not what was sold already');
select throws_ok($$ select public.update_membership(pg_temp.id('glow'), '{"kind": "value"}') $$,
  '22023', 'unknown field: kind', 'the kind stays');
do $$ begin perform public.delete_membership(pg_temp.id('glow')); end $$;
select is((select count(*)::int from public.memberships where id = pg_temp.id('glow')), 0, 'a removed one is gone');
select throws_ok($$ select pg_temp.sell('x', 'priya', 'glow') $$,
  '22023', 'line 1: choose a membership of this business that is on sale', 'and no longer sold');
select lives_ok($$ select pg_temp.bill('u4', 'ravi', pg_temp.use('s4 held', 'facial')) $$, 'customers keep theirs');
do $$ begin perform public.delete_service(pg_temp.id('cut')); end $$;
select throws_ok($$ select pg_temp.sell('x', 'priya', 'free') $$,
  '22023', 'line 1: Trial can''t be sold: Cut is no longer in the catalogue', 'not with a removed service');
reset role;

-- ── Who sees what ──────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008403'); end $$;
select throws_ok($$ select public.update_membership(pg_temp.id('gold'), '{"price": 1}') $$,
  '42501', 'this needs access to all branches', 'a branch manager can''t change what is sold');
select isnt(pg_temp.held('ravi', 's4 held'), null, 'but sees what a customer holds');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008402'); end $$;
select throws_ok($$ select public.list_customer_memberships(pg_temp.id('priya')) $$,
  'P0002', 'customer not found', 'another business can''t find the customer');
select throws_ok($$ select public.update_membership(pg_temp.id('gold'), '{"price": 1}') $$,
  'P0002', 'membership not found', 'nor the membership');
select is((select count(*)::int from public.customer_memberships) + (select count(*)::int from public.membership_redemptions),
  0, 'nor anything customers hold');
reset role;
select results_eq(
  $$ select action, count(*)::int from audit.logs
     where tenant_id = pg_temp.id('t1') and entity_type in ('membership', 'customer_membership')
     group by action order by action $$,
  $$ values ('membership.created', 3), ('membership.deleted', 1), ('membership.sold', 6), ('membership.updated', 1) $$,
  'every change and sale is in the audit log');

select * from finish();
rollback;
