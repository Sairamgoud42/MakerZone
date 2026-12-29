-- Task 11.3: staff commissions (migration 20270104090000_commissions).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(72);

-- A owns T1 (Main, North; Professional plan, so Salon) · M manages Main ·
-- S is Asha's login (role Staff, Main) · X is a sales executive ·
-- B owns T2 (Starter plan: no Salon).
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000008501', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000008502', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000008503', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000008504', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000008505', 'x@example.com', now());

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

-- Adds a rule and keeps its id under p_name. p_staff null: everyone. p_for: a
-- kind, or 'service x' / 'category x'.
create function pg_temp.rule(p_name text, p_staff text, p_for text, p_type text, p_rate numeric) returns void
language plpgsql as $$
declare
  v_kind text := split_part(p_for, ' ', 1);
begin
  insert into ids values (p_name, public.create_commission_rule(pg_temp.id('t1'), jsonb_strip_nulls(jsonb_build_object(
    'staff_id', pg_temp.id(p_staff), 'applies_to', v_kind, 'rate_type', p_type, 'rate', p_rate,
    v_kind || '_id', pg_temp.id(nullif(split_part(p_for, ' ', 2), ''))))));
end;
$$;
grant execute on function pg_temp.rule(text, text, text, text, numeric) to authenticated;

-- A bill's line for a service someone did.
create function pg_temp.did(p_staff text, p_service text, p_more jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object('service_id', pg_temp.id(p_service), 'staff_id', pg_temp.id(p_staff))) || p_more
$$;
grant execute on function pg_temp.did(text, text, jsonb) to authenticated;
-- Bills Priya; keeps the invoice's id under p_name.
create function pg_temp.bill(p_name text, p_lines jsonb, p_branch text default 'main') returns void language plpgsql as $$
begin
  insert into ids values (p_name, public.create_invoice(pg_temp.id('t1'), jsonb_build_object(
    'branch_id', pg_temp.id(p_branch), 'customer_id', pg_temp.id('priya'),
    'lines', case jsonb_typeof(p_lines) when 'array' then p_lines else jsonb_build_array(p_lines) end)));
end;
$$;
grant execute on function pg_temp.bill(text, jsonb, text) to authenticated;
-- Pays all that is due (or p_amount), in cash or from a membership.
create function pg_temp.pay(p_invoice text, p_amount numeric default null, p_held text default null) returns void
language plpgsql as $$
begin
  perform public.record_payments(pg_temp.id(p_invoice), jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
    'method', case when p_held is null then 'cash' else 'membership' end,
    'amount', coalesce(p_amount, (select grand_total - amount_paid from public.invoices where id = pg_temp.id(p_invoice))),
    'customer_membership_id', pg_temp.id(p_held)))));
end;
$$;
grant execute on function pg_temp.pay(text, numeric, text) to authenticated;
create function pg_temp.unpay(p_invoice text) returns void language plpgsql as $$
begin
  perform public.reverse_payment((select id from public.payments
    where invoice_id = pg_temp.id(p_invoice) and status = 'completed' limit 1), 'Bounced');
end;
$$;
grant execute on function pg_temp.unpay(text) to authenticated;
-- An invoice's entries: "earned 500.00 at 20.00 percent = 100.00", by line then order.
create function pg_temp.entries(p_invoice text) returns text[] language sql stable as $$
  select coalesce(array_agg(c.entry || ' ' || c.base || ' at ' || c.rate || ' ' || c.rate_type || ' = ' || c.amount
                            order by it.position, c.entry), '{}')
  from public.commission_entries c join public.invoice_items it on it.id = c.invoice_item_id
  where c.invoice_id = pg_temp.id(p_invoice)
$$;
grant execute on function pg_temp.entries(text) to authenticated;
-- Bills and pays in full, then says what was earned.
create function pg_temp.sold(p_name text, p_lines jsonb, p_branch text default 'main') returns text[]
language plpgsql as $$
begin
  perform pg_temp.bill(p_name, p_lines, p_branch);
  perform pg_temp.pay(p_name);
  return pg_temp.entries(p_name);
end;
$$;
grant execute on function pg_temp.sold(text, jsonb, text) to authenticated;
create function pg_temp.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
grant execute on function pg_temp.today() to authenticated;
create function pg_temp.report(p_branch text default null, p_staff text default null, p_limit integer default 0)
returns jsonb language sql stable as $$
  select public.report_commissions(pg_temp.id('t1'), pg_temp.today(), pg_temp.today(), pg_temp.id(p_branch),
                                   pg_temp.id(p_staff), p_limit)
$$;
grant execute on function pg_temp.report(text, text, integer) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008501'); end $$;
insert into ids values ('t1', public.provision_tenant('comm-one', 'One', 'One', 'salon', p_plan_key => 'professional'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008502'); end $$;
insert into ids values ('t2', public.provision_tenant('comm-two', 'Two', 'Two', 'salon'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('north', gen_random_uuid());
-- Registered for GST, so tax is charged.
update public.tenant_branches set gstin = '29ABCDE1234F1Z5', state_code = '29' where id = pg_temp.id('main');
insert into public.tenant_branches (id, tenant_id, name, code) values (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH');
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f853', pg_temp.id('t1'), '00000000-0000-0000-0000-000000008503', false, now()),
  ('00000000-0000-0000-0000-00000000f854', pg_temp.id('t1'), '00000000-0000-0000-0000-000000008504', false, now()),
  ('00000000-0000-0000-0000-00000000f855', pg_temp.id('t1'), '00000000-0000-0000-0000-000000008505', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f853', pg_temp.id('main')),
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f854', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('branch_manager', '00000000-0000-0000-0000-00000000f853'::uuid),
             ('staff', '00000000-0000-0000-0000-00000000f854'),
             ('sales_executive', '00000000-0000-0000-0000-00000000f855')) m (key, id) on m.key = r.key
where r.tenant_id = pg_temp.id('t1');

insert into ids select n, gen_random_uuid()
from unnest(array['hair', 'cut', 'facial', 'spa', 'theirs', 'asha', 'bina', 'gone', 'priya', 'gst']) n;
insert into public.tax_rates (id, tenant_id, name, rate) values (pg_temp.id('gst'), pg_temp.id('t1'), 'Salon 18', 18);
insert into public.service_categories (id, tenant_id, name) values (pg_temp.id('hair'), pg_temp.id('t1'), 'Hair');
insert into public.services (id, tenant_id, category_id, name, duration_min, price, tax_rate_id, price_includes_tax) values
  (pg_temp.id('cut'), pg_temp.id('t1'), pg_temp.id('hair'), 'Cut', 30, 500, null, null),
  (pg_temp.id('facial'), pg_temp.id('t1'), null, 'Facial', 60, 1200, null, null),
  (pg_temp.id('spa'), pg_temp.id('t1'), null, 'Spa', 60, 1180, pg_temp.id('gst'), true),
  (pg_temp.id('theirs'), pg_temp.id('t2'), null, 'Theirs', 30, 100, null, null);
insert into public.staff (id, tenant_id, display_name, tenant_user_id, is_active) values
  (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha', '00000000-0000-0000-0000-00000000f854', true),
  (pg_temp.id('bina'), pg_temp.id('t1'), 'Bina', null, true),
  (pg_temp.id('gone'), pg_temp.id('t1'), 'Gone', null, false);
insert into public.customers (id, tenant_id, full_name) values (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya');

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', f, a, 'anon', array[]::text[], 'anon cannot call ' || f)
from (values ('create_commission_rule', array['uuid', 'jsonb']),
             ('update_commission_rule', array['uuid', 'jsonb']),
             ('delete_commission_rule', array['uuid']),
             ('report_commissions', array['uuid', 'date', 'date', 'uuid', 'uuid', 'integer']),
             ('record_commission_export', array['uuid', 'text', 'date', 'date', 'integer', 'uuid', 'uuid'])) t (f, a);
select table_privs_are('public', t, 'authenticated', array['SELECT'], 'members only read ' || t)
from unnest(array['commission_rules', 'commission_entries']) t;
select results_eq(
  $$ select r.key, string_agg(split_part(rp.permission_key, '.', 3) || ' ' || rp.scope, ', ' order by rp.permission_key)
     from public.roles r join public.role_permissions rp on rp.role_id = r.id
     where r.tenant_id = pg_temp.id('t1') and rp.permission_key like 'salon.commission.%' group by r.key order by r.key $$,
  $$ values ('accountant', 'export all, view all'), ('branch_manager', 'export all, view all'),
            ('business_admin', 'export all, manage all, view all'), ('owner', 'export all, manage all, view all'),
            ('staff', 'view own') $$,
  'who may see, download and set commission');

-- ── Rules ──────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008502'); end $$;
select throws_ok($$ select public.create_commission_rule(pg_temp.id('t2'),
    '{"applies_to": "services", "rate_type": "percent", "rate": 10}') $$,
  '22023', 'this needs the Salon Management module', 'commissions come with the Salon module');
select throws_ok($$ select pg_temp.rule('x', null, 'services', 'percent', 10) $$,
  '42501', null, 'not in someone else''s business');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008503'); end $$;
select throws_ok($$ select pg_temp.rule('x', null, 'services', 'percent', 10) $$,
  '42501', null, 'a branch manager can''t set commission');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008501'); end $$;
select throws_ok($$ select pg_temp.rule('x', null, 'services', 'share', 10) $$,
  '22023', 'rate_type: choose percent or amount', 'a rate is a percentage or an amount');
select throws_ok($$ select pg_temp.rule('x', null, 'services', 'percent', 100.5) $$,
  '22023', 'rate: use at most 100%', 'at most all of it');
select throws_ok($$ select pg_temp.rule('x', null, 'services', 'amount', -1) $$,
  '22023', 'rate: enter 0 or more', 'not below 0');
select throws_ok($$ select pg_temp.rule('x', null, 'products', 'percent', 10) $$,
  '22023', 'applies_to: choose what it is for', 'it is for something');
select throws_ok($$ select pg_temp.rule('x', null, 'service theirs', 'percent', 10) $$,
  '22023', 'service_id: choose a service of this business', 'only the business''s services');
select throws_ok($$ select pg_temp.rule('x', null, 'category cut', 'percent', 10) $$,
  '22023', 'category_id: choose a category of this business', 'only its categories');
select throws_ok($$ select pg_temp.rule('x', 'gone', 'services', 'percent', 10) $$,
  '22023', 'staff_id: choose an active staff member', 'only active staff');
select throws_ok($$ select public.create_commission_rule(pg_temp.id('t1'), jsonb_build_object('applies_to', 'services',
    'service_id', pg_temp.id('cut'), 'rate_type', 'percent', 'rate', 10)) $$,
  '22023', 'service_id: only a rule for one service names it', 'all services names none');

-- Before any rule.
select is(pg_temp.sold('none', pg_temp.did('bina', 'cut')), '{}', 'nothing is earned without a rule');

select lives_ok($$ select pg_temp.rule('all', null, 'services', 'percent', 10) $$, 'everyone: 10% of services');
select throws_ok($$ select pg_temp.rule('x', null, 'services', 'amount', 5) $$,
  '23505', null, 'one rule for each person and thing');
select lives_ok($$ select pg_temp.rule('hair rule', null, 'category hair', 'percent', 20) $$, 'everyone: 20% of hair');
select lives_ok($$ select pg_temp.rule('facial rule', null, 'service facial', 'amount', 100) $$, 'everyone: 100 a facial');
select lives_ok($$ select pg_temp.rule('asha rule', 'asha', 'services', 'percent', 15) $$, 'Asha: 15% of services');
select is(pg_temp.entries('none'), '{}', 'a new rule doesn''t reach back');

-- ── Which rule, and of what ────────────────────────────────────────────────
select is(pg_temp.sold('spa bill', pg_temp.did('bina', 'spa')), '{earned 1000.00 at 10.00 percent = 100.00}',
  'all services, of the price before GST');
select is(pg_temp.sold('cut bill', pg_temp.did('bina', 'cut')), '{earned 500.00 at 20.00 percent = 100.00}',
  'its category''s rule before all services''');
select is(pg_temp.sold('two', pg_temp.did('bina', 'facial', '{"qty": 2}')),
  '{earned 2400.00 at 100.00 amount = 200.00}', 'its own rule before those; an amount for each');
select is(pg_temp.sold('asha cut', pg_temp.did('asha', 'cut')), '{earned 500.00 at 15.00 percent = 75.00}',
  'her own rule before everyone''s, even for one category');
select is(pg_temp.sold('less', pg_temp.did('bina', 'cut', '{"discount": 100}')),
  '{earned 400.00 at 20.00 percent = 80.00}', 'after discounts');
select is(pg_temp.sold('split', jsonb_build_array(pg_temp.did('asha', 'cut'), pg_temp.did('bina', 'cut'),
                                                  pg_temp.did(null, 'cut'))),
  '{earned 500.00 at 15.00 percent = 75.00,earned 500.00 at 20.00 percent = 100.00}',
  'each line for who did it; nothing for no one');
select is(pg_temp.sold('typed', jsonb_build_object('description', 'Pins', 'unit_price', 200, 'staff_id', pg_temp.id('bina'))),
  '{}', 'items typed in have a rule of their own');
select lives_ok($$ select pg_temp.rule('typed rule', null, 'other', 'percent', 50) $$, 'everyone: half of those');
select is(pg_temp.sold('typed 2', jsonb_build_object('description', 'Pins', 'unit_price', 200, 'staff_id', pg_temp.id('bina'))),
  '{earned 200.00 at 50.00 percent = 100.00}', 'and earn by it');
select lives_ok($$ select pg_temp.rule('asha spa', 'asha', 'service spa', 'percent', 0) $$, 'a rate can be 0');
select is(pg_temp.sold('free spa', pg_temp.did('asha', 'spa')), '{}', 'which earns nothing');

-- ── When ───────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.bill('part', pg_temp.did('bina', 'cut')); perform pg_temp.pay('part', 499); end $$;
select is(pg_temp.entries('part'), '{}', 'nothing until the bill is paid in full');
do $$ begin perform pg_temp.pay('part'); end $$;
select is(pg_temp.entries('part'), '{earned 500.00 at 20.00 percent = 100.00}', 'then all of it');
select is((select entry_date from public.commission_entries where invoice_id = pg_temp.id('part')), pg_temp.today(),
  'dated that day');

select lives_ok($$ select public.update_commission_rule(pg_temp.id('hair rule'), '{"rate": 30}') $$, 'a rate changes');
select is(pg_temp.entries('cut bill'), '{earned 500.00 at 20.00 percent = 100.00}', 'what was earned keeps its rate');
do $$ begin perform pg_temp.unpay('cut bill'); end $$;
select is(pg_temp.entries('cut bill'),
  '{earned 500.00 at 20.00 percent = 100.00,reversed -500.00 at 20.00 percent = -100.00}',
  'a reversed payment takes the same amount back');
do $$ begin perform pg_temp.pay('cut bill'); end $$;
select is((select sum(amount) from public.commission_entries where invoice_id = pg_temp.id('cut bill')), 150.00,
  'paid again, it earns by the rule of today');
do $$ begin perform pg_temp.unpay('cut bill'); end $$;
select is((select array[count(*), sum(amount)] from public.commission_entries where invoice_id = pg_temp.id('cut bill')),
  array[4, 0]::numeric[], 'and only that is taken back the second time');

-- ── Memberships ────────────────────────────────────────────────────────────
select lives_ok($$ select pg_temp.rule('selling', null, 'memberships', 'percent', 5) $$, 'everyone: 5% for selling one');
insert into ids select 'glow', public.create_membership(pg_temp.id('t1'), jsonb_build_object('kind', 'sessions',
  'name', 'Glow', 'price', 2000, 'validity_days', 30, 'tax_rate_id', pg_temp.id('gst'), 'price_includes_tax', false,
  'services', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('facial'), 'sessions', 3),
                                jsonb_build_object('service_id', pg_temp.id('cut'), 'sessions', 1))));
insert into ids select 'gold', public.create_membership(pg_temp.id('t1'),
  '{"kind": "value", "name": "Gold", "price": 5000, "credit": 6000, "validity_days": 365}');
select is(pg_temp.sold('glow sale', jsonb_build_object('membership_id', pg_temp.id('glow'), 'staff_id', pg_temp.id('bina'))),
  '{earned 2000.00 at 5.00 percent = 100.00}', 'who sold one earns by its rule');
do $$ begin perform pg_temp.bill('gold sale', jsonb_build_object('membership_id', pg_temp.id('gold'))); perform pg_temp.pay('gold sale'); end $$;
insert into ids select 'glow held', id from public.customer_memberships where invoice_id = pg_temp.id('glow sale');
insert into ids select 'gold held', id from public.customer_memberships where invoice_id = pg_temp.id('gold sale');

-- 2000 over 3 × 1200 + 1 × 500: a facial is 585.37 of it.
do $$ begin perform pg_temp.bill('session', pg_temp.did('asha', 'facial',
  jsonb_build_object('customer_membership_id', pg_temp.id('glow held')))); end $$;
select is(pg_temp.entries('session'), '{earned 585.37 at 15.00 percent = 87.81}',
  'a session earns on its share of the membership''s price, though it is billed at 0');
do $$ begin perform pg_temp.bill('sessions', pg_temp.did('bina', 'facial',
  jsonb_build_object('customer_membership_id', pg_temp.id('glow held'), 'qty', 2))); end $$;
select is(pg_temp.entries('sessions'), '{earned 1170.73 at 100.00 amount = 200.00}', 'an amount for each session');
do $$ begin perform public.cancel_invoice(pg_temp.id('session'), 'Mistake'); end $$;
select is(pg_temp.entries('session'),
  '{earned 585.37 at 15.00 percent = 87.81,reversed -585.37 at 15.00 percent = -87.81}',
  'cancelling its bill takes it back');
do $$ begin perform pg_temp.bill('from gold', pg_temp.did('bina', 'spa')); perform pg_temp.pay('from gold', null, 'gold held'); end $$;
select is(pg_temp.entries('from gold'), '{earned 1000.00 at 10.00 percent = 100.00}',
  'a bill paid from a balance earns as any other');

-- ── The report ─────────────────────────────────────────────────────────────
select is(pg_temp.sold('north bill', pg_temp.did('asha', 'cut'), 'north'), '{earned 500.00 at 15.00 percent = 75.00}',
  'at another branch too');
-- Bina: spa 100, two 200, less 80, split 100, typed 100, part 100, cut 100 - 100 + 150 - 150,
--       glow sale 100, sessions 200, from gold 100. Asha: 75 + 75 + 87.81 - 87.81 + 75.
select is((select jsonb_agg(r - 'staff_id' - 'base' - 'is_active') from jsonb_array_elements(pg_temp.report() -> 'rows') r),
  '[{"name": "Bina", "items": 9, "earned": 1330.00, "reversed": 250.00, "amount": 1080.00},
    {"name": "Asha", "items": 3, "earned": 312.81, "reversed": 87.81, "amount": 225.00}]'::jsonb,
  'each person''s total, most first');
select is(pg_temp.report() -> 'totals' ->> 'amount', '1305.00', 'and everyone''s');
select is(pg_temp.report() -> 'lines', '[]'::jsonb, 'no lines unless asked for');
select is(pg_temp.report('north', null, 10) -> 'lines' -> 0 ->> 'description', 'Cut', 'lines say what was done');
select is(jsonb_array_length(pg_temp.report(null, 'asha', 100) -> 'lines'), 5, 'for one person');
select is(public.report_commissions(pg_temp.id('t1'), '2020-01-01', '2020-01-31') -> 'totals' ->> 'amount', '0',
  'a period with nothing is 0');
select throws_ok($$ select public.report_commissions(pg_temp.id('t1'), '2026-01-01', '2027-06-01') $$,
  '22023', 'to: at most 366 days from from', 'up to a year');
select lives_ok($$ select public.record_commission_export(pg_temp.id('t1'), 'xlsx', '2026-12-01', '2026-12-31', 3) $$,
  'the owner downloads it');
reset role;

-- ── Who sees what ──────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008503'); end $$;
select is(pg_temp.report() -> 'totals' ->> 'amount', '1230.00', 'a branch manager sees their branch');
select throws_ok($$ select pg_temp.report('north') $$, '42501', 'you may not see commissions for that branch',
  'and no other');
select is((select array[count(*) filter (where branch_id = pg_temp.id('north')), least(count(*), 1)] from public.commission_entries),
  array[0, 1]::bigint[], 'in the table too');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008504'); end $$;
select is((select array_agg(r ->> 'name') from jsonb_array_elements(pg_temp.report() -> 'rows') r), '{Asha}',
  'staff see only what they earned');
select is((select array[count(distinct staff_id), count(*)] from public.commission_entries), array[1, 5]::bigint[],
  'at every branch, and no one else''s entries');
select is((select count(*) from public.commission_rules), 0::bigint, 'nor the rules');
select throws_ok($$ select public.record_commission_export(pg_temp.id('t1'), 'csv', '2026-12-01', '2026-12-31', 3) $$,
  '42501', null, 'nor download it');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008505'); end $$;
select throws_ok($$ select pg_temp.report() $$, '42501', null, 'a sales executive sees none');
reset role;

-- ── Removing rules, and the module off ─────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008501'); end $$;
select lives_ok($$ select public.delete_commission_rule(pg_temp.id('hair rule')) $$, 'a rule is removed');
select is(pg_temp.sold('after', pg_temp.did('bina', 'cut')), '{earned 500.00 at 10.00 percent = 50.00}',
  'and the next one that fits applies');
reset role;
update public.tenant_modules set is_enabled = false where tenant_id = pg_temp.id('t1') and module_key = 'salon';
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008501'); end $$;
select is(pg_temp.sold('off', pg_temp.did('bina', 'cut')), '{}', 'nothing is earned while the module is off');
do $$ begin perform pg_temp.unpay('after'); end $$;
select is((select sum(amount) from public.commission_entries where invoice_id = pg_temp.id('after')), 0.00,
  'but what was earned can still be taken back');
reset role;

select * from finish();
rollback;
