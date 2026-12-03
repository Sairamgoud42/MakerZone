-- Task 6.4: tax rates, tax settings and the GST engine (migration 20261202120000_tax).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(51);

-- A owns T1: Main (GSTIN, Karnataka 29) and East (no GSTIN) · S has the Staff
-- role in T1 · B owns T2
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000004001', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000004002', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000004004', 's@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

-- Every id is captured here, as postgres: RLS hides other businesses' rows later.
create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;

-- One engine line: price, rate name (null = no tax), qty, discount, includes tax.
create function pg_temp.line(
  p_price numeric, p_rate text, p_qty numeric default 1, p_discount numeric default 0,
  p_incl boolean default null
) returns jsonb language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'unit_price', p_price, 'qty', p_qty, 'discount', p_discount,
    'tax_rate_id', pg_temp.id(p_rate), 'price_includes_tax', p_incl))
$$;
grant execute on function pg_temp.line(numeric, text, numeric, numeric, boolean) to authenticated;

-- The engine at a T1 branch (Main by default).
create function pg_temp.calc(p_lines jsonb, p_pos text default null, p_branch text default 'main')
returns jsonb language sql as $$
  select public.calculate_tax(pg_temp.id('t1'), pg_temp.id(p_branch), p_lines, p_pos)
$$;
grant execute on function pg_temp.calc(jsonb, text, text) to authenticated;
create function pg_temp.num(p_value jsonb) returns numeric language sql immutable as $$
  select (p_value #>> '{}')::numeric
$$;
grant execute on function pg_temp.num(jsonb) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004001'); end $$;
insert into ids values ('t1', public.provision_tenant('tx-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004002'); end $$;
insert into ids values ('t2', public.provision_tenant('tx-two', 'Two', 'Two', 'clinic'));
insert into ids values ('t2r18', public.create_tax_rate(pg_temp.id('t2'), '{"name": "GST 18%", "rate": 18}'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids select 't2main', id from public.tenant_branches where tenant_id = pg_temp.id('t2') and is_default;
update public.tenant_branches set gstin = '29ABCDE1234F1Z5', state_code = '29' where id = pg_temp.id('main');
insert into ids values ('east', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code) values (pg_temp.id('east'), pg_temp.id('t1'), 'East', 'EAST');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000b004', pg_temp.id('t1'), '00000000-0000-0000-0000-000000004004', true, now());
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000b004', r.id
from public.roles r where r.tenant_id = pg_temp.id('t1') and r.key = 'staff';

select function_privs_are('public', 'calculate_tax', array['uuid', 'uuid', 'jsonb', 'text', 'jsonb'], 'anon',
  array[]::text[], 'anon cannot use the engine');

-- ── Rates ──────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004001'); end $$;
select lives_ok(
  $$ insert into ids values
       ('r18', public.create_tax_rate(pg_temp.id('t1'), '{"name": "GST 18%", "rate": 18}')),
       ('r5', public.create_tax_rate(pg_temp.id('t1'), '{"name": "GST 5%", "rate": "5"}')),
       ('r28c', public.create_tax_rate(pg_temp.id('t1'), '{"name": "GST 28% + cess", "rate": 28, "cess_rate": 12}')),
       ('exempt', public.create_tax_rate(pg_temp.id('t1'), '{"name": "Exempt", "rate": 0, "kind": "exempt"}')),
       ('old', public.create_tax_rate(pg_temp.id('t1'), '{"name": "GST 12%", "rate": 12}')) $$,
  'the owner adds rates');
select throws_ok(
  $$ select public.create_tax_rate(pg_temp.id('t1'), '{"name": "Zero", "rate": 0}') $$,
  '23514', null, 'a taxable rate is above 0%');
select throws_ok(
  $$ select public.create_tax_rate(pg_temp.id('t1'), '{"name": "Odd", "rate": 5, "kind": "exempt"}') $$,
  '23514', null, 'exempt supplies carry no tax');
select throws_ok(
  $$ select public.create_tax_rate(pg_temp.id('t1'), '{"name": "gst 18%", "rate": 18}') $$,
  '23505', null, 'rate names are unique, ignoring case');
select throws_ok(
  $$ select public.update_tax_rate(pg_temp.id('r18'), '{"rate": 12}') $$,
  '22023', null, 'a rate''s percentage never changes');
select lives_ok(
  $$ select public.update_tax_rate(pg_temp.id('old'), '{"is_active": false}') $$,
  'an unused rate can be deactivated');
select throws_ok(
  $$ select public.update_tax_rate(pg_temp.id('t2r18'), '{"name": "Mine"}') $$,
  '42501', null, 'another business''s rates are out of reach');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004004'); end $$;
select is((select count(*)::int from public.tax_rates where tenant_id = pg_temp.id('t1')),
  5, 'Staff can read the rates (they bill too)');
select throws_ok(
  $$ select public.create_tax_rate(pg_temp.id('t1'), '{"name": "Staff rate", "rate": 3}') $$,
  '42501', null, '... but cannot add any');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004002'); end $$;
select is((select count(*)::int from public.tax_rates where tenant_id = pg_temp.id('t1')),
  0, 'another business sees none of the rates');
reset role;

-- ── Services take a rate ───────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004001'); end $$;
select lives_ok(
  $$ insert into ids values ('cut', public.create_service(pg_temp.id('t1'), jsonb_build_object(
       'name', 'Haircut', 'duration_min', 30, 'price', 500, 'tax_rate_id', pg_temp.id('r18'),
       'price_includes_tax', true))) $$,
  'a service with a tax rate, priced including tax');
select ok(
  (select tax_rate_id = pg_temp.id('r18') and price_includes_tax from public.services where id = pg_temp.id('cut')),
  'the rate and price basis are stored');
select throws_ok(
  $$ select public.update_service(pg_temp.id('cut'), jsonb_build_object('tax_rate_id', pg_temp.id('t2r18'))) $$,
  '22023', null, 'only rates of this business');
select throws_ok(
  $$ select public.update_service(pg_temp.id('cut'), jsonb_build_object('tax_rate_id', pg_temp.id('old'))) $$,
  '22023', null, 'only active rates');
select throws_ok(
  $$ select public.update_tax_rate(pg_temp.id('r18'), '{"is_active": false}') $$,
  'MZ018', null, 'a rate still used by services cannot be deactivated');

-- ── The engine: exclusive prices, within the state ─────────────────────────
select is(
  pg_temp.calc(jsonb_build_array(pg_temp.line(1000, 'r18'))) #>> '{doc_type}',
  'tax_invoice', 'a registered branch issues a tax invoice');
select ok(
  (select pg_temp.num(r -> 'cgst_total') = 90 and pg_temp.num(r -> 'sgst_total') = 90
          and pg_temp.num(r -> 'igst_total') = 0 and pg_temp.num(r -> 'subtotal') = 1000
          and pg_temp.num(r -> 'grand_total') = 1180 and r ->> 'supply' = 'intra'
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(1000, 'r18'))) as r) q),
  '1000 at 18% in the same state: CGST 90 + SGST 90 = 1180');
select ok(
  (select pg_temp.num(r -> 'lines' -> 0 -> 'gross') = 999 and pg_temp.num(r -> 'lines' -> 0 -> 'taxable') = 900
          and pg_temp.num(r -> 'discount_total') = 99 and pg_temp.num(r -> 'cgst_total') = 81
          and pg_temp.num(r -> 'total') = 1062
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(499.50, 'r18', 2, 99))) as r) q),
  'quantity and discount: 2 × 499.50 − 99 = 900 taxable, 81 + 81 tax');

-- ── Another state: IGST ────────────────────────────────────────────────────
select ok(
  (select pg_temp.num(r -> 'igst_total') = 180 and pg_temp.num(r -> 'cgst_total') = 0
          and r ->> 'supply' = 'inter' and r ->> 'place_of_supply' = '27'
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(1000, 'r18')), '27') as r) q),
  'a customer in Maharashtra: IGST 180');
select ok(
  (select r ->> 'supply' = 'intra' from (select pg_temp.calc(jsonb_build_array(pg_temp.line(1000, 'r18')), '29') as r) q),
  'the branch''s own state code is intra-state');

-- ── Inclusive prices ───────────────────────────────────────────────────────
select ok(
  (select pg_temp.num(r -> 'lines' -> 0 -> 'taxable') = 1000 and pg_temp.num(r -> 'cgst_total') = 90
          and pg_temp.num(r -> 'total') = 1180
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(1180, 'r18', p_incl => true))) as r) q),
  '1180 including 18%: 1000 taxable + 90 + 90, the price unchanged');
select ok(
  (select pg_temp.num(r -> 'lines' -> 0 -> 'taxable') = 423.72 and pg_temp.num(r -> 'cgst_total') = 38.14
          and pg_temp.num(r -> 'sgst_total') = 38.14 and pg_temp.num(r -> 'total') = 500
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(500, 'r18', p_incl => true))) as r) q),
  '500 including 18%: halves of 38.14, taxable 423.72, total still 500');
select ok(
  (select pg_temp.num(r -> 'igst_total') = 76.27 and pg_temp.num(r -> 'lines' -> 0 -> 'taxable') = 423.73
          and pg_temp.num(r -> 'total') = 500
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(500, 'r18', p_incl => true)), '27') as r) q),
  '500 including 18% to another state: IGST 76.27, taxable 423.73');

-- ── Cess ───────────────────────────────────────────────────────────────────
select ok(
  (select pg_temp.num(r -> 'cgst_total') = 140 and pg_temp.num(r -> 'cess_total') = 120
          and pg_temp.num(r -> 'total') = 1400
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(1000, 'r28c'))) as r) q),
  '1000 at 28% + 12% cess: 140 + 140 + 120 = 1400');
select ok(
  (select pg_temp.num(r -> 'lines' -> 0 -> 'taxable') = 1000 and pg_temp.num(r -> 'cess_total') = 120
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(1400, 'r28c', p_incl => true))) as r) q),
  '... and 1400 including both: 1000 taxable');

-- ── No tax ─────────────────────────────────────────────────────────────────
select ok(
  (select pg_temp.num(r -> 'tax_total') = 0 and pg_temp.num(r -> 'total') = 500
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(500, 'exempt'), pg_temp.line(0, null))) as r) q),
  'exempt and untaxed lines carry no tax');
select ok(
  (select r ->> 'doc_type' = 'bill_of_supply' and r -> 'supply' = 'null'::jsonb
          and pg_temp.num(r -> 'tax_total') = 0 and pg_temp.num(r -> 'total') = 1000
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(1000, 'r18')), null, 'east') as r) q),
  'a branch without a GSTIN: bill of supply, no GST');
select ok(
  (select pg_temp.num(r -> 'lines' -> 0 -> 'taxable') = 1180
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(1180, 'r18', p_incl => true)), null, 'east') as r) q),
  '... and nothing is taken out of an inclusive price');

-- ── Rounding: per line vs per invoice ──────────────────────────────────────
-- 3 × 10.10 at 5%: each half is 0.2525 exactly.
select ok(
  (select pg_temp.num(r -> 'cgst_total') = 0.75 and pg_temp.num(r -> 'total') = 31.80
          and pg_temp.num(r -> 'round_off') = 0.20 and pg_temp.num(r -> 'grand_total') = 32
          and r ->> 'rounding' = 'line'
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(10.10, 'r5'), pg_temp.line(10.10, 'r5'),
                                                pg_temp.line(10.10, 'r5'))) as r) q),
  'per line: 0.25 × 3 = 0.75 each half; 31.80 rounds off to 32');
select lives_ok(
  $$ select public.update_tax_settings(pg_temp.id('t1'), '{"tax_rounding": "invoice", "round_off_total": false}') $$,
  'the owner switches to per-invoice rounding, no round-off');
select ok(
  (select pg_temp.num(r -> 'cgst_total') = 0.76 and pg_temp.num(r -> 'sgst_total') = 0.76
          and pg_temp.num(r -> 'lines' -> 0 -> 'cgst') = 0.26 and pg_temp.num(r -> 'lines' -> 1 -> 'cgst') = 0.25
          and pg_temp.num(r -> 'total') = 31.82 and pg_temp.num(r -> 'round_off') = 0
          and pg_temp.num(r -> 'grand_total') = 31.82
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(10.10, 'r5'), pg_temp.line(10.10, 'r5'),
                                                pg_temp.line(10.10, 'r5'))) as r) q),
  'per invoice: 0.7575 rounds to 0.76, the extra paisa goes to the first line');
select ok(
  (select (select sum(pg_temp.num(l -> 'cgst')) from jsonb_array_elements(r -> 'lines') l) = pg_temp.num(r -> 'cgst_total')
          and (select sum(pg_temp.num(l -> 'total')) from jsonb_array_elements(r -> 'lines') l) = pg_temp.num(r -> 'total')
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(10.10, 'r5'), pg_temp.line(33.33, 'r18'),
                                                pg_temp.line(10.10, 'r5'), pg_temp.line(33.33, 'r18', 3))) as r) q),
  'lines always add up to the totals');
select ok(
  (select jsonb_array_length(r -> 'breakup') = 2
          and pg_temp.num(r -> 'breakup' -> 0 -> 'rate') = 5 and pg_temp.num(r -> 'breakup' -> 1 -> 'rate') = 18
          and pg_temp.num(r -> 'breakup' -> 0 -> 'taxable') = 20.20
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(10.10, 'r5'), pg_temp.line(33.33, 'r18'),
                                                pg_temp.line(10.10, 'r5'))) as r) q),
  'the breakup has one row per rate');
select lives_ok(
  $$ select public.update_tax_settings(pg_temp.id('t1'), '{"tax_mode": "inclusive"}') $$,
  'prices include tax by default now');
select ok(
  (select pg_temp.num(r -> 'total') = 1180 and (r -> 'lines' -> 0 -> 'price_includes_tax')::boolean
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(1180, 'r18'))) as r) q),
  'the business default applies when a line says nothing');
select ok(
  (select pg_temp.num(r -> 'total') = 1392.40
   from (select pg_temp.calc(jsonb_build_array(pg_temp.line(1180, 'r18', p_incl => false))) as r) q),
  '... and a line can override it');
select throws_ok(
  $$ select public.update_tax_settings(pg_temp.id('t1'), '{"tax_rounding": "bankers"}') $$,
  '23514', null, 'rounding is per line or per invoice');

-- ── Refused input ──────────────────────────────────────────────────────────
select throws_ok($$ select pg_temp.calc('[]') $$, '22023', null, 'at least one line');
select throws_ok(
  $$ select pg_temp.calc(jsonb_build_array(pg_temp.line(100, 'r18', 1, 101))) $$,
  '22023', null, 'the discount is at most the line amount');
select throws_ok(
  $$ select pg_temp.calc(jsonb_build_array(pg_temp.line(100, 'r18', 0))) $$,
  '22023', null, 'the quantity is above 0');
select throws_ok(
  $$ select pg_temp.calc(jsonb_build_array(pg_temp.line(100, 'r18', 1.2345))) $$,
  '22023', null, 'at most 3 decimals of quantity');
select throws_ok(
  $$ select pg_temp.calc(jsonb_build_array(pg_temp.line(100, 'old'))) $$,
  '22023', null, 'an inactive rate is refused');
select throws_ok(
  $$ select pg_temp.calc(jsonb_build_array(pg_temp.line(100, 't2r18'))) $$,
  '22023', null, 'another business''s rate is refused');
select throws_ok(
  $$ select pg_temp.calc(jsonb_build_array(pg_temp.line(100, 'r18')), 'KA') $$,
  '22023', null, 'the place of supply is a 2-digit code');
select throws_ok(
  $$ select pg_temp.calc(jsonb_build_array(pg_temp.line(100, 'r18')), null, 't2main') $$,
  '22023', null, 'only branches of this business');
select throws_ok(
  $$ select pg_temp.calc('[{"unit_price": 100, "colour": "red"}]') $$,
  '22023', null, 'unknown line fields are refused');
reset role;

-- ── Who may use the engine ─────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004004'); end $$;
select lives_ok(
  $$ select pg_temp.calc(jsonb_build_array(pg_temp.line(100, 'r18'))) $$,
  'Staff can preview totals');
select throws_ok(
  $$ select public.update_tax_settings(pg_temp.id('t1'), '{"round_off_total": true}') $$,
  '42501', null, '... but cannot change the tax settings');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004002'); end $$;
select throws_ok(
  $$ select pg_temp.calc(jsonb_build_array(pg_temp.line(100, null))) $$,
  '42501', null, 'another business cannot use T1''s engine');
reset role;

select results_eq(
  $$ select action from audit.logs where entity_type = 'tax_rate' and entity_id = pg_temp.id('old')::text order by action $$,
  array['tax_rate.created', 'tax_rate.updated'],
  'rate changes are audited');

select * from finish();
rollback;
