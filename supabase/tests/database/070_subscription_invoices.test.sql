-- Task 9.5: GST invoices and credit notes for subscription payments
-- (migration 20261219090000_subscription_invoices). The platform's GSTIN is
-- in Karnataka (29): "inter" bills a Maharashtra GSTIN (IGST), "intra" a
-- Karnataka branch without one, "plain" a business with no state at all.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(54);

-- O owns the three businesses · X is not a member of any
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000007001', 'o@example.com', now()),
  ('00000000-0000-0000-0000-000000007002', 'x@example.com', now());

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
create temp table results (name text primary key, r jsonb);
grant select, insert on results to authenticated, service_role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007001', 'aal1'); end $$;
insert into ids values
  ('inter', public.provision_tenant('gst-inter', 'Inter Traders Pvt Ltd', 'Inter', 'salon')),
  ('intra', public.provision_tenant('gst-intra', 'Intra Studio LLP', 'Intra', 'salon')),
  ('plain', public.provision_tenant('gst-plain', 'Plain Salon', 'Plain', 'salon'));
reset role;

create function pg_temp.t(p_name text) returns uuid language sql as $$ select id from ids where name = p_name $$;
create function pg_temp.r(p_name text) returns jsonb language sql as $$ select r from results where name = p_name $$;
grant execute on function pg_temp.t(text), pg_temp.r(text) to authenticated, service_role;
-- The invoice of a payment, by its provider id.
create function pg_temp.inv(p_payment text) returns public.subscription_invoices language sql as $$
  select i.* from public.subscription_invoices i
  join public.subscription_payments p on p.id = i.payment_id
  where p.provider_payment_id = p_payment and i.kind = 'invoice'
$$;
-- A number of this financial year: MZ/26-27/00001, MZCN/26-27/0001.
create function pg_temp.num(p_prefix text, p_digits text) returns text language sql as $$
  select p_prefix || app_private.fy_part(app_private.platform_financial_year(now())) || p_digits
$$;
create function pg_temp.set_setting(p_key text, p_value jsonb) returns void language sql as $$
  update platform.platform_settings set value = p_value where key = p_key
$$;

-- Where the businesses are.
update public.tenant_branches set gstin = '27ABCDE1234F1Z5', state_code = '27',
  address = '{"line1": "1 Linking Road", "city": "Mumbai", "state": "Maharashtra", "pincode": "400050"}'
where tenant_id = pg_temp.t('inter') and is_default;
update public.tenants set address = '{"line1": "9 Head Office Lane", "city": "Pune"}' where id = pg_temp.t('inter');
update public.tenant_branches set state_code = '29' where tenant_id = pg_temp.t('intra') and is_default;
update public.tenants set address = '{"line1": "5 Brigade Road", "city": "Bengaluru"}', email = 'intra@example.com'
where id = pg_temp.t('intra');

-- Each business pays for a plan (paid_at fixes the order of the payments).
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007001'); end $$;
insert into results select 'inter-checkout', public.start_subscription_checkout(pg_temp.t('inter'), 'growth', 'monthly');
insert into results select 'intra-checkout', public.start_subscription_checkout(pg_temp.t('intra'), 'starter', 'monthly');
insert into results select 'plain-checkout', public.start_subscription_checkout(pg_temp.t('plain'), 'starter', 'monthly');
reset role;

do $$ begin
  perform public.attach_checkout_subscription((pg_temp.r('inter-checkout') ->> 'change_id')::uuid, 'plan_G', 'sub_I1');
  perform public.attach_checkout_subscription((pg_temp.r('intra-checkout') ->> 'change_id')::uuid, 'plan_S', 'sub_L1');
  perform public.attach_checkout_subscription((pg_temp.r('plain-checkout') ->> 'change_id')::uuid, 'plan_S', 'sub_P1');
end $$;
do $$ begin
  perform public.apply_subscription_payment('razorpay',
    '{"id": "sub_I1", "current_start": "2026-12-01T10:00:00Z", "current_end": "2027-01-01T10:00:00Z"}',
    jsonb_build_object('id', 'pay_I1', 'amount', pg_temp.r('inter-checkout') -> 'total', 'currency', 'INR',
                       'method', 'upi', 'paid_at', '2026-12-01T10:00:00Z'));
  perform public.apply_subscription_payment('razorpay',
    '{"id": "sub_L1", "current_start": "2026-12-02T10:00:00Z", "current_end": "2027-01-02T10:00:00Z"}',
    jsonb_build_object('id', 'pay_L1', 'amount', pg_temp.r('intra-checkout') -> 'total', 'currency', 'INR',
                       'paid_at', '2026-12-02T10:00:00Z'));
  perform public.apply_subscription_payment('razorpay',
    '{"id": "sub_P1", "current_start": "2026-12-03T10:00:00Z", "current_end": "2027-01-03T10:00:00Z"}',
    jsonb_build_object('id', 'pay_P1', 'amount', pg_temp.r('plain-checkout') -> 'total', 'currency', 'INR',
                       'paid_at', '2026-12-03T10:00:00Z'));
  -- A renewal charged another amount, and one of ₹0.
  perform public.apply_subscription_payment('razorpay',
    '{"id": "sub_L1", "current_start": "2027-01-02T10:00:00Z", "current_end": "2027-02-02T10:00:00Z"}',
    '{"id": "pay_L2", "amount": 500.00, "currency": "INR", "paid_at": "2026-12-04T10:00:00Z"}');
  perform public.apply_subscription_payment('razorpay',
    '{"id": "sub_L1", "current_start": "2027-02-02T10:00:00Z", "current_end": "2027-03-02T10:00:00Z"}',
    '{"id": "pay_L3", "amount": 0, "currency": "INR", "paid_at": "2026-12-05T10:00:00Z"}');
end $$;

-- ── Access ─────────────────────────────────────────────────────────────────
select function_privs_are('public', 'issue_subscription_invoices', array['integer'],
  'authenticated', array[]::text[], 'only the server issues invoices');
select table_privs_are('public', 'subscription_invoices', 'authenticated', array['SELECT'],
  'invoices are read-only to signed-in users');

-- ── Settings ───────────────────────────────────────────────────────────────
select is(
  (select count(*)::int from platform.platform_settings
   where key in ('billing.seller_legal_name', 'billing.seller_gstin', 'billing.seller_address', 'billing.sac_code')
     and value = 'null'::jsonb),
  4, 'the platform''s invoice details start unset');
select lives_ok($$ select app_private.check_setting_value('billing.seller_gstin', '"29AAACM1234A1Z5"') $$,
  'a GSTIN');
select throws_ok($$ select app_private.check_setting_value('billing.seller_gstin', '"29aaacm1234a1z5"') $$,
  'MZ011', null, 'in capitals');
select throws_ok($$ select app_private.check_setting_value('billing.sac_code', '"12345"') $$,
  'MZ011', null, 'a SAC code has 6 digits, starting 99');
select lives_ok($$ select app_private.check_setting_value('billing.sac_code', '"998315"') $$, 'like 998315');
select throws_ok($$ select app_private.check_setting_value('billing.seller_legal_name', '"  "') $$,
  'MZ011', null, 'a name is not blank');
select lives_ok($$ select app_private.check_setting_value('billing.seller_address', 'null') $$,
  'details can be cleared');

-- ── Financial year: India time ─────────────────────────────────────────────
select is(app_private.platform_financial_year('2027-03-31 18:29:59+00'), '2026-27', '31 March 23:59 IST is 2026-27');
select is(app_private.platform_financial_year('2027-03-31 18:30:00+00'), '2027-28', '1 April 00:00 IST is 2027-28');

-- ── Without the platform's details, nothing is issued ──────────────────────
insert into results select 'unset', public.issue_subscription_invoices();
select results_eq(
  $$ select (r ->> 'seller_missing')::boolean, (r ->> 'invoices')::int, (r ->> 'waiting')::int
     from results where name = 'unset' $$,
  $$ values (true, 0, 4) $$,
  'the four payments of more than ₹0 wait for the platform''s details');

do $$ begin
  perform pg_temp.set_setting('billing.seller_legal_name', '"MakerZone Technologies Private Limited"');
  perform pg_temp.set_setting('billing.seller_gstin', '"29AAACM1234A1Z5"');
  perform pg_temp.set_setting('billing.seller_address', '"12 Residency Road, Bengaluru, Karnataka 560025"');
end $$;
insert into results select 'no-sac', public.issue_subscription_invoices();
select is((pg_temp.r('no-sac') ->> 'seller_missing')::boolean, true, 'the SAC code is needed too');
select is((select count(*)::int from public.subscription_invoices), 0, 'so still nothing is issued');

-- ── Issued oldest first, numbered without gaps ─────────────────────────────
do $$ begin perform pg_temp.set_setting('billing.sac_code', '"998315"'); end $$;
insert into results select 'one', public.issue_subscription_invoices(1);
select results_eq(
  $$ select (r ->> 'seller_missing')::boolean, (r ->> 'invoices')::int, (r ->> 'waiting')::int
     from results where name = 'one' $$,
  $$ values (false, 1, 3) $$,
  'a limit of 1 issues one invoice; three wait');
select is((pg_temp.inv('pay_I1')).number, pg_temp.num('MZ/', '00001'), 'the oldest payment is invoice 1');

insert into results select 'rest', public.issue_subscription_invoices();
select results_eq(
  $$ select (r ->> 'invoices')::int, (r ->> 'credit_notes')::int, (r ->> 'waiting')::int from results where name = 'rest' $$,
  $$ values (3, 0, 0) $$,
  'the rest are issued');
select is(
  array(select p.provider_payment_id || ' ' || i.number
        from public.subscription_invoices i join public.subscription_payments p on p.id = i.payment_id
        where i.kind = 'invoice' order by i.sequence),
  array['pay_I1 ' || pg_temp.num('MZ/', '00001'), 'pay_L1 ' || pg_temp.num('MZ/', '00002'),
        'pay_P1 ' || pg_temp.num('MZ/', '00003'), 'pay_L2 ' || pg_temp.num('MZ/', '00004')],
  'one consecutive series, in the order the payments were made');
select is((pg_temp.inv('pay_L3')).id, null, 'a payment of ₹0 gets no invoice');
select results_eq(
  $$ select financial_year, issue_date, char_length(number) <= 16 from public.subscription_invoices
     where payment_id = (pg_temp.inv('pay_I1')).payment_id $$,
  $$ values (app_private.platform_financial_year(now()), (now() at time zone 'Asia/Kolkata')::date, true) $$,
  'dated today in India, in this financial year, within GST''s 16 characters');

-- ── inter: a Maharashtra GSTIN → IGST ──────────────────────────────────────
select results_eq(
  $$ select supply, place_of_supply, buyer_gstin, cgst, sgst, igst, tax_total, subtotal, total
     from public.subscription_invoices where id = (pg_temp.inv('pay_I1')).id $$,
  $$ select 'inter'::text, '27'::text, '27ABCDE1234F1Z5'::text, 0::numeric, 0::numeric,
            (r ->> 'tax_amount')::numeric, (r ->> 'tax_amount')::numeric, (r ->> 'subtotal')::numeric,
            (r ->> 'total')::numeric
     from results where name = 'inter-checkout' $$,
  'billed at its GSTIN in another state: IGST on the amounts priced at checkout');
select is((pg_temp.inv('pay_I1')).lines -> 0,
  '{"description": "Growth plan, monthly subscription", "amount": 999}'::jsonb,
  'the plan is the first line, GST-exclusive');
select is(jsonb_array_length((pg_temp.inv('pay_I1')).lines),
  jsonb_array_length(pg_temp.r('inter-checkout') -> 'lines'), 'one line per priced line');
select is((pg_temp.inv('pay_I1')).buyer,
  '{"name": "Inter Traders Pvt Ltd", "address": {"line1": "1 Linking Road", "city": "Mumbai", "state": "Maharashtra", "pincode": "400050"}}'::jsonb,
  'the buyer is the business at its GSTIN''s address');
select is((pg_temp.inv('pay_I1')).seller,
  '{"legal_name": "MakerZone Technologies Private Limited", "gstin": "29AAACM1234A1Z5", "state_code": "29", "address": "12 Residency Road, Bengaluru, Karnataka 560025"}'::jsonb,
  'the seller is the platform as set');
select is((pg_temp.inv('pay_I1')).sac_code, '998315', 'with the SAC code');
select results_eq(
  $$ select i.period_start, i.period_end from public.subscription_invoices i where i.id = (pg_temp.inv('pay_I1')).id $$,
  $$ select p.period_start, p.period_end from public.subscription_payments p where p.provider_payment_id = 'pay_I1' $$,
  'for the period paid');

-- ── intra: a Karnataka branch without a GSTIN → CGST + SGST ────────────────
select results_eq(
  $$ select supply, place_of_supply, buyer_gstin, cgst, sgst, igst, total
     from public.subscription_invoices where id = (pg_temp.inv('pay_L1')).id $$,
  $$ select 'intra'::text, '29'::text, null::text, round((r ->> 'tax_amount')::numeric / 2, 2),
            (r ->> 'tax_amount')::numeric - round((r ->> 'tax_amount')::numeric / 2, 2), 0::numeric,
            (r ->> 'total')::numeric
     from results where name = 'intra-checkout' $$,
  'the branch''s state is the platform''s: GST split into CGST and SGST');
select is((pg_temp.inv('pay_L1')).buyer,
  '{"name": "Intra Studio LLP", "address": {"line1": "5 Brigade Road", "city": "Bengaluru"}, "email": "intra@example.com"}'::jsonb,
  'without a GSTIN the business''s own address');

-- ── plain: no state known → the platform's ─────────────────────────────────
select results_eq(
  $$ select supply, place_of_supply from public.subscription_invoices where id = (pg_temp.inv('pay_P1')).id $$,
  $$ values ('intra'::text, '29'::text) $$,
  'no state on record: the place of supply is the platform''s own');

-- ── Another amount: one line, GST worked back ──────────────────────────────
select results_eq(
  $$ select lines, subtotal, tax_rate, cgst, sgst, tax_total, total
     from public.subscription_invoices where id = (pg_temp.inv('pay_L2')).id $$,
  $$ values ('[{"description": "Starter plan, monthly subscription", "amount": 423.73}]'::jsonb,
             423.73::numeric, 18::numeric, 38.14::numeric, 38.13::numeric, 76.27::numeric, 500.00::numeric) $$,
  '₹500 is ₹423.73 + 18% GST, split to the paisa');

-- ── Repeating changes nothing ──────────────────────────────────────────────
insert into results select 'again', public.issue_subscription_invoices();
select results_eq(
  $$ select (r ->> 'invoices')::int, (r ->> 'credit_notes')::int, (r ->> 'waiting')::int from results where name = 'again' $$,
  $$ values (0, 0, 0) $$,
  'nothing left to issue');
select throws_ok($$
  insert into public.subscription_invoices (tenant_id, kind, number, financial_year, sequence, issue_date, payment_id,
    seller, buyer, place_of_supply, supply, sac_code, lines, currency, subtotal, tax_rate, cgst, sgst, igst,
    tax_total, total)
  select tenant_id, kind, 'MZ/99-00/00001', '1999-00', 1, issue_date, payment_id, seller, buyer, place_of_supply,
    supply, sac_code, lines, currency, subtotal, tax_rate, cgst, sgst, igst, tax_total, total
  from public.subscription_invoices where id = (pg_temp.inv('pay_I1')).id $$,
  '23505', null, 'a payment is invoiced once');
select throws_ok($$
  insert into public.subscription_invoices (tenant_id, kind, number, financial_year, sequence, issue_date, payment_id,
    seller, buyer, place_of_supply, supply, sac_code, lines, currency, subtotal, tax_rate, cgst, sgst, igst,
    tax_total, total)
  select tenant_id, 'credit_note', 'MZCN/99-00/0001', '1999-00', 1, issue_date, payment_id, seller, buyer,
    place_of_supply, supply, sac_code, lines, currency, subtotal, tax_rate, cgst, sgst, igst, tax_total, total
  from public.subscription_invoices where id = (pg_temp.inv('pay_I1')).id $$,
  '23514', null, 'a credit note names its refund and invoice');

-- ── Snapshots ──────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.set_setting('billing.seller_legal_name', '"MakerZone Renamed Limited"'); end $$;
select is((pg_temp.inv('pay_I1')).seller ->> 'legal_name', 'MakerZone Technologies Private Limited',
  'an issued invoice keeps the seller it was issued by');
update public.tenants set legal_name = 'Inter Renamed' where id = pg_temp.t('inter');
select is((pg_temp.inv('pay_I1')).buyer ->> 'name', 'Inter Traders Pvt Ltd', 'and the buyer');

-- ── Credit notes for refunds sent ──────────────────────────────────────────
with r as (
  insert into public.subscription_refunds (tenant_id, payment_id, amount, currency, provider)
  select tenant_id, id, 118.00, 'INR', 'razorpay' from public.subscription_payments where provider_payment_id = 'pay_I1'
  returning id
)
insert into ids select 'refund', r.id from r;
insert into results select 'pending-refund', public.issue_subscription_invoices();
select is((pg_temp.r('pending-refund') ->> 'credit_notes')::int, 0, 'a refund not yet sent gets no credit note');

select is(public.finish_subscription_refund(pg_temp.t('refund'), 'rfnd_1') ->> 'status', 'processed',
  'the refund is sent');
insert into results select 'sent-refund', public.issue_subscription_invoices();
select is((pg_temp.r('sent-refund') ->> 'credit_notes')::int, 1, 'a refund sent gets a credit note');

create function pg_temp.note() returns public.subscription_invoices language sql as $$
  select * from public.subscription_invoices where refund_id = pg_temp.t('refund')
$$;
select results_eq(
  $$ select kind, number, invoice_id, payment_id, supply, place_of_supply, buyer_gstin
     from public.subscription_invoices where id = (pg_temp.note()).id $$,
  $$ select 'credit_note'::text, pg_temp.num('MZCN/', '0001'), i.id, i.payment_id, 'inter'::text, '27'::text,
            '27ABCDE1234F1Z5'::text
     from public.subscription_invoices i where i.id = (pg_temp.inv('pay_I1')).id $$,
  'credit note 1 of its own series, against the payment''s invoice, at the same place of supply');
select results_eq(
  $$ select subtotal, tax_rate, cgst, sgst, igst, tax_total, total
     from public.subscription_invoices where id = (pg_temp.note()).id $$,
  $$ values (100.00::numeric, 18::numeric, 0::numeric, 0::numeric, 18.00::numeric, 18.00::numeric, 118.00::numeric) $$,
  '₹118 back is ₹100 + ₹18 IGST');
select is((pg_temp.note()).lines -> 0 ->> 'description',
  'Refund for the unused days of the plan billed in invoice ' || pg_temp.num('MZ/', '00001'),
  'naming the invoice it reduces');
select is((pg_temp.note()).seller, (pg_temp.inv('pay_I1')).seller, 'issued by the seller of the invoice');
select is((pg_temp.note()).buyer, (pg_temp.inv('pay_I1')).buyer, 'to its buyer');
insert into results select 'after-note', public.issue_subscription_invoices();
select is((pg_temp.r('after-note') ->> 'credit_notes')::int, 0, 'a refund is credited once');

-- ── Who reads them ─────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007001'); end $$;
select is((select count(*)::int from public.subscription_invoices where tenant_id = pg_temp.t('inter')), 2,
  'the owner reads the business''s invoice and credit note');
select is((select count(*)::int from public.subscription_invoices), 5, 'and those of the other businesses they own');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007002'); end $$;
select is((select count(*)::int from public.subscription_invoices), 0, 'someone else reads none');
select throws_ok($$
  insert into public.subscription_invoices (tenant_id, kind, number, financial_year, sequence, issue_date, payment_id,
    seller, buyer, place_of_supply, supply, sac_code, lines, currency, subtotal, tax_rate, tax_total, total)
  values (pg_temp.t('inter'), 'invoice', 'MZ/99-00/00009', '1999-00', 9, current_date, gen_random_uuid(), '{}', '{}',
    '29', 'intra', '998315', '[{}]', 'INR', 1, 18, 0, 1) $$,
  '42501', null, 'or writes any');
reset role;

-- ── Business details printed later don't rewrite history ───────────────────
update public.tenant_branches set gstin = null where tenant_id = pg_temp.t('inter');
select is((pg_temp.inv('pay_I1')).buyer_gstin, '27ABCDE1234F1Z5', 'a GSTIN removed later stays on its invoices');

-- ── New payments carry on the series ───────────────────────────────────────
do $$ begin
  perform public.apply_subscription_payment('razorpay',
    '{"id": "sub_I1", "current_start": "2027-01-01T10:00:00Z", "current_end": "2027-02-01T10:00:00Z"}',
    jsonb_build_object('id', 'pay_I2', 'amount', pg_temp.r('inter-checkout') -> 'total', 'currency', 'INR',
                       'paid_at', '2026-12-06T10:00:00Z'));
end $$;
select is((public.issue_subscription_invoices() ->> 'invoices')::int, 1, 'a renewal is invoiced');
select is((pg_temp.inv('pay_I2')).number, pg_temp.num('MZ/', '00005'), 'as number 5');
select results_eq(
  $$ select supply, place_of_supply, buyer_gstin, buyer ->> 'name' from public.subscription_invoices
     where id = (pg_temp.inv('pay_I2')).id $$,
  $$ values ('inter'::text, '27'::text, null::text, 'Inter Renamed'::text) $$,
  'billed as the business is now: renamed, without a GSTIN, at its branch''s state');
select is((pg_temp.inv('pay_I2')).seller ->> 'legal_name', 'MakerZone Renamed Limited',
  'by the platform as it is now');

select * from finish();
rollback;
