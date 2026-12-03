-- Task 6.6: invoices (migration 20261203090000_invoices).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(39);

-- A owns T1: Main (GSTIN, Karnataka) and North (no GSTIN) · S is staff at
-- North only · B owns T2
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000004201', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000004202', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000004204', 's@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

-- Ids and values are captured as postgres: RLS and app_private are out of
-- reach once a user is signed in.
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

-- An invoice row, read as postgres.
create function pg_temp.inv(p_name text) returns public.invoices language sql stable as $$
  select * from public.invoices where id = pg_temp.id(p_name)
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004201'); end $$;
insert into ids values ('t1', public.provision_tenant('iv-one', 'One Salon', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004202'); end $$;
insert into ids values ('t2', public.provision_tenant('iv-two', 'Two', 'Two', 'clinic'));
insert into ids values ('t2cust', public.create_customer(pg_temp.id('t2'), '{"full_name": "Theirs"}'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
update public.tenant_branches set gstin = '29ABCDE1234F1Z5', state_code = '29' where id = pg_temp.id('main');
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code, created_at)
values (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH', now() + interval '1 second');
insert into vals values ('fy', app_private.fy_part(app_private.financial_year(pg_temp.id('t1'), now())));

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000d204', pg_temp.id('t1'), '00000000-0000-0000-0000-000000004204', false, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
values (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000d204', pg_temp.id('north'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000d204', r.id
from public.roles r where r.tenant_id = pg_temp.id('t1') and r.key = 'staff';

-- Catalogue, rate, customer and staff of T1.
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004201'); end $$;
insert into ids values ('r18', public.create_tax_rate(pg_temp.id('t1'), '{"name": "GST 18%", "rate": 18}'));
insert into ids values ('cut', public.create_service(pg_temp.id('t1'), jsonb_build_object(
  'name', 'Haircut', 'duration_min', 30, 'price', 1000, 'sac_code', '999721', 'tax_rate_id', pg_temp.id('r18'))));
insert into ids values ('colour', public.create_service(pg_temp.id('t1'), jsonb_build_object(
  'name', 'Colour', 'duration_min', 90, 'price', 2000, 'tax_rate_id', pg_temp.id('r18'),
  'branches', jsonb_build_array(
    jsonb_build_object('branch_id', pg_temp.id('main'), 'is_offered', true, 'price', 2200),
    jsonb_build_object('branch_id', pg_temp.id('north'), 'is_offered', false)))));
insert into ids values ('asha', public.create_customer(pg_temp.id('t1'),
  '{"full_name": "Asha Rao", "phone_e164": "+919876543210", "address": {"city": "Bengaluru"}}'));
insert into ids values ('ravi', public.create_staff(pg_temp.id('t1'),
  jsonb_build_object('display_name', 'Ravi', 'branch_ids', jsonb_build_array(pg_temp.id('main')))));
insert into ids values ('old', public.create_staff(pg_temp.id('t1'),
  jsonb_build_object('display_name', 'Old', 'branch_ids', jsonb_build_array(pg_temp.id('main')))));
do $$ begin perform public.update_staff(pg_temp.id('old'), '{"is_active": false}'); end $$;
reset role;

select function_privs_are('public', 'create_invoice', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot create invoices');

-- ── Creating at Main (registered) ──────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004201'); end $$;
select lives_ok(
  $$ insert into ids values ('inv1', public.create_invoice(pg_temp.id('t1'), jsonb_build_object(
       'branch_id', pg_temp.id('main'), 'customer_id', pg_temp.id('asha'),
       'lines', jsonb_build_array(
         jsonb_build_object('service_id', pg_temp.id('cut'), 'staff_id', pg_temp.id('ravi')),
         jsonb_build_object('description', 'Shampoo bottle', 'unit_price', 300, 'tax_rate_id', pg_temp.id('r18')),
         jsonb_build_object('service_id', pg_temp.id('colour')))))) $$,
  'the owner raises an invoice: a service, a custom item and a service with a branch price');
reset role;

select is((pg_temp.inv('inv1')).invoice_number, 'INV/' || pg_temp.val('fy') || '0001',
  'the first number of the year at Main');
select ok(
  (select doc_type = 'tax_invoice' and supply = 'intra' and place_of_supply = '29' and status = 'unpaid'
          and customer_id = pg_temp.id('asha') and currency = 'INR' and amount_paid = 0
   from pg_temp.inv('inv1')),
  'a tax invoice within the state, unpaid');
select ok(
  (select subtotal = 3500 and cgst_total = 315 and sgst_total = 315 and igst_total = 0
          and tax_total = 630 and grand_total = 4130 and round_off = 0
   from pg_temp.inv('inv1')),
  '1000 + 300 + 2200 at 18%: 315 + 315 GST, 4130 in all');
select ok(
  (select bill_to ->> 'name' = 'Asha Rao' and bill_to ->> 'phone' = '+919876543210'
          and bill_to -> 'address' ->> 'city' = 'Bengaluru'
          and seller ->> 'gstin' = '29ABCDE1234F1Z5' and seller ->> 'branch_name' is not null
          and seller ->> 'legal_name' = 'One Salon'
   from pg_temp.inv('inv1')),
  'buyer and seller are snapshotted');
select results_eq(
  $$ select position::int, item_type, description, hsn_sac, unit_price, taxable_value, tax_rate, cgst, line_total
     from public.invoice_items where invoice_id = pg_temp.id('inv1') order by position $$,
  $$ values (1, 'service', 'Haircut', '999721', 1000.00, 1000.00, 18.00, 90.00, 1180.00),
            (2, 'custom', 'Shampoo bottle', null, 300.00, 300.00, 18.00, 27.00, 354.00),
            (3, 'service', 'Colour', null, 2200.00, 2200.00, 18.00, 198.00, 2596.00) $$,
  'lines keep the description, SAC, the branch price and the GST split');
select is(
  (select staff_id from public.invoice_items where invoice_id = pg_temp.id('inv1') and position = 1),
  pg_temp.id('ravi'), 'who did the work is kept');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004201'); end $$;
-- Created first and checked later: a function in a WHERE clause would run once per row.
select lives_ok(
  $$ insert into ids values ('inv2', public.create_invoice(pg_temp.id('t1'), jsonb_build_object(
       'branch_id', pg_temp.id('main'),
       'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut')))))) $$,
  'a second invoice at Main');

select lives_ok(
  $$ insert into ids values ('k1', public.create_invoice(pg_temp.id('t1'), jsonb_build_object(
       'branch_id', pg_temp.id('main'), 'idempotency_key', 'till-1-0042',
       'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut')))))) $$,
  'an invoice with an idempotency key');
select is(
  public.create_invoice(pg_temp.id('t1'), jsonb_build_object(
    'branch_id', pg_temp.id('main'), 'idempotency_key', 'till-1-0042',
    'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut'))))),
  pg_temp.id('k1'), 'repeating it returns the same invoice');

select lives_ok(
  $$ insert into ids values ('b2b', public.create_invoice(pg_temp.id('t1'), jsonb_build_object(
       'branch_id', pg_temp.id('main'), 'buyer_gstin', '27aaaaa0000a1z5', 'bill_to', '{"name": "Acme Pvt Ltd"}'::jsonb,
       'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut')))))) $$,
  'a B2B invoice to a Maharashtra business');
reset role;
select ok(
  (select supply = 'inter' and place_of_supply = '27' and igst_total = 180 and cgst_total = 0
          and grand_total = 1180 and buyer_gstin = '27AAAAA0000A1Z5' and bill_to ->> 'name' = 'Acme Pvt Ltd'
   from pg_temp.inv('b2b')),
  'the buyer''s state makes it IGST');
select is((select count(*)::int from public.invoices where idempotency_key = 'till-1-0042'), 1,
  'the repeated request made no second invoice');
select is((pg_temp.inv('inv2')).invoice_number, 'INV/' || pg_temp.val('fy') || '0002',
  'the next invoice takes the next number');

-- ── North (no GSTIN) ───────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004201'); end $$;
select lives_ok(
  $$ insert into ids values ('n1', public.create_invoice(pg_temp.id('t1'), jsonb_build_object(
       'branch_id', pg_temp.id('north'),
       'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut')))))) $$,
  'an invoice at North');
reset role;
select ok(
  (select doc_type = 'bill_of_supply' and supply is null and tax_total = 0 and grand_total = 1000
          and invoice_number = 'INV2/' || pg_temp.val('fy') || '0001'
   from pg_temp.inv('n1')),
  'a bill of supply without GST, numbered in North''s own series');

-- ── Refused ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004201'); end $$;
select throws_ok(
  $$ select public.create_invoice(pg_temp.id('t1'), jsonb_build_object('branch_id', pg_temp.id('north'),
       'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('colour'))))) $$,
  '22023', null, 'a service not offered at the branch');
select throws_ok(
  $$ select public.create_invoice(pg_temp.id('t1'), jsonb_build_object('branch_id', pg_temp.id('main'),
       'customer_id', pg_temp.id('t2cust'), 'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut'))))) $$,
  '22023', null, 'another business''s customer');
select throws_ok(
  $$ select public.create_invoice(pg_temp.id('t1'), jsonb_build_object('branch_id', pg_temp.id('main'),
       'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut'), 'staff_id', pg_temp.id('old'))))) $$,
  '22023', null, 'an inactive staff member');
select throws_ok(
  $$ select public.create_invoice(pg_temp.id('t1'), jsonb_build_object('branch_id', pg_temp.id('main'),
       'lines', jsonb_build_array(jsonb_build_object('unit_price', 100)))) $$,
  '22023', null, 'a custom item needs a description');
select throws_ok(
  $$ select public.create_invoice(pg_temp.id('t1'), jsonb_build_object('branch_id', pg_temp.id('main'),
       'lines', jsonb_build_array(jsonb_build_object('description', 'Something')))) $$,
  '22023', null, '... and a price');
select throws_ok(
  $$ select public.create_invoice(pg_temp.id('t1'), jsonb_build_object('branch_id', pg_temp.id('main'), 'lines', '[]'::jsonb)) $$,
  '22023', null, 'at least one line');
select throws_ok(
  $$ select public.create_invoice(pg_temp.id('t1'), jsonb_build_object('branch_id', pg_temp.id('main'),
       'buyer_gstin', 'NOT-A-GSTIN', 'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut'))))) $$,
  '22023', null, 'a GSTIN must be valid (its state is the place of supply)');
select throws_ok(
  $$ insert into public.invoices (tenant_id, branch_id, invoice_number, financial_year, invoice_date, doc_type,
       supply, currency, tax_rounding, subtotal, grand_total)
     values (pg_temp.id('t1'), pg_temp.id('main'), 'FAKE-1', '2026-27', current_date, 'tax_invoice', 'intra',
       'INR', 'line', 1, 1) $$,
  '42501', null, 'invoices are not written directly');
reset role;

-- ── S: staff at North only ─────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004204'); end $$;
select lives_ok(
  $$ insert into ids values ('n2', public.create_invoice(pg_temp.id('t1'), jsonb_build_object(
       'branch_id', pg_temp.id('north'),
       'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut')))))) $$,
  'staff bill at their own branch');
select throws_ok(
  $$ select public.create_invoice(pg_temp.id('t1'), jsonb_build_object('branch_id', pg_temp.id('main'),
       'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut'))))) $$,
  '42501', null, '... but not at another branch');
select is(
  (select array_agg(distinct branch_id) from public.invoices where tenant_id = pg_temp.id('t1')),
  array[pg_temp.id('north')], 'staff see only their branch''s invoices');
select is(
  (select count(*)::int from public.invoice_items where invoice_id = pg_temp.id('inv1')),
  0, '... and not the lines of Main''s invoices');
select throws_ok(
  $$ select public.cancel_invoice(pg_temp.id('n2'), 'mistake') $$,
  '42501', null, 'staff cannot cancel invoices');
reset role;
select is((pg_temp.inv('n2')).invoice_number, 'INV2/' || pg_temp.val('fy') || '0002',
  'refused attempts used no numbers: North continues at 0002');

-- ── Another business ───────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004202'); end $$;
select is((select count(*)::int from public.invoices where tenant_id = pg_temp.id('t1')), 0,
  'another business sees none of the invoices');
select throws_ok(
  $$ select public.create_invoice(pg_temp.id('t1'), jsonb_build_object('branch_id', pg_temp.id('main'),
       'lines', jsonb_build_array(jsonb_build_object('description', 'x', 'unit_price', 1)))) $$,
  '42501', null, '... and cannot invoice in its name');
reset role;

-- ── Cancelling ─────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004201'); end $$;
select throws_ok(
  $$ select public.cancel_invoice(pg_temp.id('n1'), '  ') $$,
  '22023', null, 'cancelling needs a reason');
select lives_ok(
  $$ select public.cancel_invoice(pg_temp.id('n1'), 'Billed twice') $$,
  'the owner cancels an invoice');
reset role;
select ok(
  (select status = 'cancelled' and cancel_reason = 'Billed twice' and cancelled_at is not null
          and invoice_number = 'INV2/' || pg_temp.val('fy') || '0001'
   from pg_temp.inv('n1')),
  'it stays on record, number and all');

-- A payment (6.7) blocks cancelling.
update public.invoices set amount_paid = 100, status = 'partially_paid' where id = pg_temp.id('b2b');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004201'); end $$;
select throws_ok(
  $$ select public.cancel_invoice(pg_temp.id('n1'), 'again') $$,
  '22023', null, 'an invoice is cancelled once');
select throws_ok(
  $$ select public.cancel_invoice(pg_temp.id('b2b'), 'wrong') $$,
  'MZ020', null, 'an invoice with payments cannot be cancelled');
reset role;

select ok(
  exists (select 1 from audit.logs where action = 'invoice.created' and entity_id = pg_temp.id('inv1')::text
          and changes ->> 'invoice_number' = 'INV/' || pg_temp.val('fy') || '0001')
  and exists (select 1 from audit.logs where action = 'invoice.cancelled' and entity_id = pg_temp.id('n1')::text),
  'creating and cancelling are audited');

select * from finish();
rollback;
