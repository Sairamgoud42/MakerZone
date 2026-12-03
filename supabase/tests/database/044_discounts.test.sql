-- Task 6.8: discounts and approval (migration 20261203110000_discounts).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(37);

-- A owns T1: Main (GSTIN, Karnataka) and North · M manages Main only · S is
-- staff at Main · B owns T2
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000004401', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000004402', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000004403', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000004404', 's@example.com', now());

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
create temp table vals (name text primary key, v text);
grant select, insert on vals to authenticated;
create function pg_temp.val(p_name text) returns text language sql stable as $$
  select v from vals where name = p_name
$$;
grant execute on function pg_temp.val(text) to authenticated;

-- The engine at Main.
create function pg_temp.calc(p_lines jsonb, p_discount jsonb default null) returns jsonb language sql as $$
  select public.calculate_tax(pg_temp.id('t1'), pg_temp.id('main'), p_lines, null, p_discount)
$$;
grant execute on function pg_temp.calc(jsonb, jsonb) to authenticated;
create function pg_temp.num(p_value jsonb) returns numeric language sql immutable as $$
  select (p_value #>> '{}')::numeric
$$;
grant execute on function pg_temp.num(jsonb) to authenticated;
-- A 1000 haircut bill at Main with a bill discount and maybe a code.
create function pg_temp.bill(p_percent numeric, p_code text default null) returns uuid language sql as $$
  select public.create_invoice(pg_temp.id('t1'), jsonb_strip_nulls(jsonb_build_object(
    'branch_id', pg_temp.id('main'),
    'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut'))),
    'discount', jsonb_build_object('percent', p_percent),
    'discount_approval_code', p_code)))
$$;
grant execute on function pg_temp.bill(numeric, text) to authenticated;
create function pg_temp.inv(p_id uuid) returns public.invoices language sql stable as $$
  select * from public.invoices where id = p_id
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004401'); end $$;
insert into ids values ('t1', public.provision_tenant('ds-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004402'); end $$;
insert into ids values ('t2', public.provision_tenant('ds-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
update public.tenant_branches set gstin = '29ABCDE1234F1Z5', state_code = '29' where id = pg_temp.id('main');
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code, created_at)
values (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH', now() + interval '1 second');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f403', pg_temp.id('t1'), '00000000-0000-0000-0000-000000004403', false, now()),
  ('00000000-0000-0000-0000-00000000f404', pg_temp.id('t1'), '00000000-0000-0000-0000-000000004404', false, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f403', pg_temp.id('main')),
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f404', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f403'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000f404'::uuid, 'staff')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004401'); end $$;
insert into ids values ('r18', public.create_tax_rate(pg_temp.id('t1'), '{"name": "GST 18%", "rate": 18}'));
insert into ids values ('cut', public.create_service(pg_temp.id('t1'), jsonb_build_object(
  'name', 'Haircut', 'duration_min', 30, 'price', 1000, 'tax_rate_id', pg_temp.id('r18'))));
reset role;

select function_privs_are('public', 'issue_discount_approval', array['uuid', 'uuid', 'numeric'], 'anon',
  array[]::text[], 'anon cannot issue approval codes');

-- ── The engine ─────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004401'); end $$;
select ok(
  (select pg_temp.num(r -> 'lines' -> 0 -> 'discount') = 100 and pg_temp.num(r -> 'subtotal') = 900
          and pg_temp.num(r -> 'cgst_total') = 81 and pg_temp.num(r -> 'grand_total') = 1062
          and pg_temp.num(r -> 'discount_percent') = 10 and pg_temp.num(r -> 'gross_total') = 1000
   from (select pg_temp.calc(jsonb_build_array(jsonb_build_object(
           'unit_price', 1000, 'discount_percent', 10, 'tax_rate_id', pg_temp.id('r18')))) as r) q),
  'a 10% line discount: 900 taxable, GST on the discounted value');
select throws_ok(
  $$ select pg_temp.calc('[{"unit_price": 1000, "discount": 50, "discount_percent": 10}]') $$,
  '22023', null, 'a line discount is an amount or a percentage, not both');
select ok(
  (select pg_temp.num(r -> 'lines' -> 0 -> 'discount') = 100 and pg_temp.num(r -> 'lines' -> 1 -> 'discount') = 50
          and pg_temp.num(r -> 'invoice_discount') = 150 and pg_temp.num(r -> 'discount_total') = 150
          and pg_temp.num(r -> 'discount_percent') = 10
   from (select pg_temp.calc('[{"unit_price": 1000}, {"unit_price": 500}]', '{"percent": 10}') as r) q),
  'a 10% bill discount is shared in proportion: 100 and 50');
select ok(
  (select array(select pg_temp.num(l -> 'discount') from jsonb_array_elements(r -> 'lines') l)
          = array[33.34, 33.33, 33.33]::numeric[]
          and pg_temp.num(r -> 'discount_total') = 100
   from (select pg_temp.calc('[{"unit_price": 100}, {"unit_price": 100}, {"unit_price": 100}]', '{"amount": 100}') as r) q),
  '100 off three 100s: 33.34 + 33.33 + 33.33, exactly 100');
select ok(
  (select pg_temp.num(r -> 'discount_total') = 190 and pg_temp.num(r -> 'invoice_discount') = 90
          and pg_temp.num(r -> 'discount_percent') = 19
   from (select pg_temp.calc('[{"unit_price": 1000, "discount_percent": 10}]', '{"percent": 10}') as r) q),
  'line and bill discounts combine: 100 + 10% of the remaining 900 = 19%');
select throws_ok($$ select pg_temp.calc('[{"unit_price": 100}]', '{"amount": 101}') $$,
  '22023', null, 'a bill discount is at most the bill');
select throws_ok($$ select pg_temp.calc('[{"unit_price": 100}]', '{"amount": 10, "percent": 5}') $$,
  '22023', null, 'a bill discount is an amount or a percentage');
select throws_ok($$ select pg_temp.calc('[{"unit_price": 100}]', '{"percent": 101}') $$,
  '22023', null, 'a percentage is at most 100');

-- ── The threshold ──────────────────────────────────────────────────────────
select lives_ok(
  $$ select public.update_discount_settings(pg_temp.id('t1'), '{"discount_approval_percent": 10}') $$,
  'the owner sets a 10% approval threshold');
select throws_ok(
  $$ select public.update_discount_settings(pg_temp.id('t1'), '{"discount_approval_percent": 150}') $$,
  '23514', null, 'a threshold is 0 to 100%');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004404'); end $$;
select lives_ok($$ insert into ids values ('s5', pg_temp.bill(5)) $$, 'staff bill 5% off without approval');
select throws_ok($$ select pg_temp.bill(15) $$, 'MZ021', null, '... but 15% needs approval');
select throws_ok(
  $$ select public.issue_discount_approval(pg_temp.id('t1'), pg_temp.id('main'), 20) $$,
  '42501', null, 'staff cannot issue approval codes');
select throws_ok(
  $$ select public.update_discount_settings(pg_temp.id('t1'), '{"discount_approval_percent": 50}') $$,
  '42501', null, '... nor change the threshold');
select throws_ok($$ select * from public.discount_approval_codes $$, '42501', null,
  'approval codes cannot be read');
reset role;
select ok(
  (select discount_percent = 5 and invoice_discount = 50 and discount_approved_by is null and grand_total = 1121
   from pg_temp.inv(pg_temp.id('s5'))),
  'the invoice records 5% off, unapproved: 950 + 18% = 1121');

-- ── Approval codes ─────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004403'); end $$;
select lives_ok(
  $$ insert into vals values ('code20', public.issue_discount_approval(pg_temp.id('t1'), pg_temp.id('main'), 20) ->> 'code') $$,
  'the Main manager issues a code for up to 20%');
select ok(pg_temp.val('code20') ~ '^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$', 'shown as ABCD-EFGH, no ambiguous characters');
select lives_ok(
  $$ insert into vals values ('code12', public.issue_discount_approval(pg_temp.id('t1'), pg_temp.id('main'), 12) ->> 'code') $$,
  '... and one for up to 12%');
select throws_ok(
  $$ select public.issue_discount_approval(pg_temp.id('t1'), pg_temp.id('north'), 20) $$,
  '42501', null, '... but none for North, which they don''t manage');
select lives_ok($$ insert into ids values ('m25', pg_temp.bill(25)) $$,
  'a manager bills 25% off: approved by themselves');
reset role;
select is((pg_temp.inv(pg_temp.id('m25'))).discount_approved_by, '00000000-0000-0000-0000-000000004403'::uuid,
  'the manager is recorded as the approver');
select is((select count(*)::int from public.discount_approval_codes where tenant_id = pg_temp.id('t1')), 2,
  'codes are stored (hashed)');
select ok(
  not exists (select 1 from public.discount_approval_codes where code_hash in (pg_temp.val('code20'), pg_temp.val('code12'))),
  '... never in plain text');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004401'); end $$;
insert into vals values ('north20', public.issue_discount_approval(pg_temp.id('t1'), pg_temp.id('north'), 20) ->> 'code');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004404'); end $$;
select throws_ok($$ select pg_temp.bill(15, pg_temp.val('code12')) $$, 'MZ021', null,
  'a code for up to 12% does not cover 15%');
select throws_ok($$ select pg_temp.bill(15, pg_temp.val('north20')) $$, 'MZ021', null,
  'a North code does not work at Main');
select throws_ok($$ select pg_temp.bill(15, 'ZZZZ-ZZZZ') $$, 'MZ021', null, 'a wrong code is refused');
select lives_ok($$ insert into ids values ('s15', pg_temp.bill(15, lower(replace(pg_temp.val('code20'), '-', ' ')))) $$,
  'staff bill 15% off with the manager''s code (typed any way)');
select throws_ok($$ select pg_temp.bill(15, pg_temp.val('code20')) $$, 'MZ021', null,
  'a code works once');
reset role;
select ok(
  (select discount_approved_by = '00000000-0000-0000-0000-000000004403' and discount_percent = 15
   from pg_temp.inv(pg_temp.id('s15'))),
  'the code''s issuer is recorded as the approver');
select ok(
  (select used_by = '00000000-0000-0000-0000-000000004404' and invoice_id = pg_temp.id('s15')
   from public.discount_approval_codes where code_hash = app_private.approval_code_hash(pg_temp.val('code20'))),
  'the code is marked used, with the invoice');

-- An expired code.
update public.discount_approval_codes set expires_at = now() - interval '1 minute'
where code_hash = app_private.approval_code_hash(pg_temp.val('code12'));
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004404'); end $$;
select throws_ok($$ select pg_temp.bill(11, pg_temp.val('code12')) $$, 'MZ021', null, 'an expired code is refused');
reset role;

-- No limit: no approval.
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004401'); end $$;
select lives_ok(
  $$ select public.update_discount_settings(pg_temp.id('t1'), '{"discount_approval_percent": null}') $$,
  'the owner removes the threshold');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004404'); end $$;
select lives_ok($$ select pg_temp.bill(50) $$, 'without a threshold, staff discount freely');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004402'); end $$;
select throws_ok(
  $$ select public.issue_discount_approval(pg_temp.id('t1'), pg_temp.id('main'), 20) $$,
  '42501', null, 'another business cannot issue codes for T1');
reset role;

select ok(
  exists (select 1 from audit.logs where action = 'discount_approval.issued' and entity_id = pg_temp.id('main')::text)
  and exists (select 1 from audit.logs where action = 'invoice.created' and entity_id = pg_temp.id('s15')::text
              and changes ->> 'approval_code_id' is not null),
  'issuing codes and approved invoices are audited');

select * from finish();
rollback;
