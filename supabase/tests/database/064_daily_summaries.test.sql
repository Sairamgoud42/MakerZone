-- Task 8.4: daily summary tables (migration 20261209100000_daily_summaries).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(24);

-- A owns T1 (Main and North, on Asia/Kolkata) · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000006401', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000006402', 'b@example.com', now());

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

-- Today on the business's clock, and a local time on a day from it.
create function pg_temp.d(p_days integer default 0) returns date language sql stable as $$
  select (now() at time zone 'Asia/Kolkata')::date + p_days
$$;
grant execute on function pg_temp.d(integer) to authenticated;
create function pg_temp.at(p_days integer, p_time text) returns timestamptz language sql stable as $$
  select (pg_temp.d(p_days) + p_time::time) at time zone 'Asia/Kolkata'
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006401'); end $$;
insert into ids values ('t1', public.provision_tenant('sum-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006402'); end $$;
insert into ids values ('t2', public.provision_tenant('sum-two', 'Two', 'Two', 'salon'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids select 't2main', id from public.tenant_branches where tenant_id = pg_temp.id('t2') and is_default;
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code, is_active) values
  (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH', true);
update public.tenant_branches set timezone = null where tenant_id = pg_temp.id('t1');
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');

insert into ids values ('priya', gen_random_uuid()), ('kiran', gen_random_uuid()), ('asha', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name) values
  (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya'),
  (pg_temp.id('kiran'), pg_temp.id('t1'), 'Kiran');
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha');

create function pg_temp.invoice(p_name text, p_tenant text, p_branch text, p_customer text, p_days integer,
                                p_total numeric, p_discount numeric, p_tax numeric) returns void
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into ids values (p_name, v_id);
  insert into public.invoices (id, tenant_id, branch_id, customer_id, invoice_number, financial_year, invoice_date,
                               doc_type, currency, tax_rounding, subtotal, discount_total, tax_total, grand_total)
  values (v_id, pg_temp.id(p_tenant), pg_temp.id(p_branch), pg_temp.id(p_customer), upper(p_name), '2026-27',
          pg_temp.d(p_days), 'bill_of_supply', 'INR', 'line', p_total - p_tax + p_discount, p_discount, p_tax,
          p_total);
end;
$$;
create function pg_temp.visit(p_name text, p_customer text, p_branch text, p_start timestamptz, p_source text)
returns void language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into ids values (p_name, v_id);
  insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at,
                                   status, source)
  values (v_id, pg_temp.id('t1'), pg_temp.id(p_branch), pg_temp.id(p_customer), pg_temp.id('asha'), p_start,
          p_start + interval '30 minutes', 'booked', p_source);
end;
$$;

-- T1's summary rows as text: branch, day from today, figures.
create function pg_temp.sales() returns text[] language sql as $$
  select coalesce(array_agg(format('%s %s: %s invoices, %s, discount %s, tax %s, due %s; cancelled %s, %s',
                                   b.name, s.day - pg_temp.d(0), s.invoices, s.invoiced, s.discount, s.tax, s.due,
                                   s.cancelled, s.cancelled_amount) order by b.name, s.day), '{}')
  from public.daily_sales_summary s join public.tenant_branches b on b.id = s.branch_id
  where s.tenant_id = pg_temp.id('t1')
$$;
create function pg_temp.payments() returns text[] language sql as $$
  select coalesce(array_agg(format('%s %s %s: %s, %s', b.name, s.day - pg_temp.d(0), s.method, s.payments, s.amount)
                            order by b.name, s.day, s.method), '{}')
  from public.daily_payment_summary s join public.tenant_branches b on b.id = s.branch_id
  where s.tenant_id = pg_temp.id('t1')
$$;
create function pg_temp.appointments() returns text[] language sql as $$
  select coalesce(array_agg(format('%s %s: booked %s, completed %s, cancelled %s, no-shows %s, online %s',
                                   b.name, s.day - pg_temp.d(0), s.booked, s.completed, s.cancelled, s.no_shows,
                                   s.online) order by b.name, s.day), '{}')
  from public.daily_appointment_summary s join public.tenant_branches b on b.id = s.branch_id
  where s.tenant_id = pg_temp.id('t1')
$$;
create function pg_temp.customers() returns text[] language sql as $$
  select coalesce(array_agg(format('%s %s %s: visits %s, invoices %s, spent %s', b.name, s.day - pg_temp.d(0),
                                   c.full_name, s.visits, s.invoices, s.spent) order by b.name, s.day, c.full_name),
                  '{}')
  from public.daily_customer_summary s
  join public.tenant_branches b on b.id = s.branch_id
  join public.customers c on c.id = s.customer_id
  where s.tenant_id = pg_temp.id('t1')
$$;

-- ── Invoices ───────────────────────────────────────────────────────────────
do $$ begin
  perform pg_temp.invoice('inv1', 't1', 'main', 'kiran', 0, 1180, 0, 180);
  perform pg_temp.invoice('inv2', 't1', 'north', null, 0, 500, 50, 0);
  perform pg_temp.invoice('inv3', 't1', 'main', 'priya', -1, 300, 0, 0);
  perform pg_temp.invoice('other', 't2', 't2main', null, 0, 999, 0, 0);
end $$;

select is(pg_temp.sales(), array[
  'Main -1: 1 invoices, 300.00, discount 0.00, tax 0.00, due 300.00; cancelled 0, 0.00',
  'Main 0: 1 invoices, 1180.00, discount 0.00, tax 180.00, due 1180.00; cancelled 0, 0.00',
  'North 0: 1 invoices, 500.00, discount 50.00, tax 0.00, due 500.00; cancelled 0, 0.00'],
  'an invoice counts on its branch and date');
select is(pg_temp.customers(), array[
  'Main -1 Priya: visits 0, invoices 1, spent 300.00',
  'Main 0 Kiran: visits 0, invoices 1, spent 1180.00'],
  'and for its customer (a walk-in for nobody)');

-- ── Payments ───────────────────────────────────────────────────────────────
insert into public.payments (tenant_id, branch_id, invoice_id, batch_id, method, amount, received_on) values
  (pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('inv1'), gen_random_uuid(), 'upi', 1000, pg_temp.d(0)),
  (pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('inv1'), gen_random_uuid(), 'cash', 180, pg_temp.d(0));
update public.invoices set amount_paid = 1180, status = 'paid' where id = pg_temp.id('inv1');

select is(pg_temp.payments(), array['Main 0 cash: 1, 180.00', 'Main 0 upi: 1, 1000.00'],
  'payments count by the day received and method');
select is(pg_temp.sales(), array[
  'Main -1: 1 invoices, 300.00, discount 0.00, tax 0.00, due 300.00; cancelled 0, 0.00',
  'Main 0: 1 invoices, 1180.00, discount 0.00, tax 180.00, due 0.00; cancelled 0, 0.00',
  'North 0: 1 invoices, 500.00, discount 50.00, tax 0.00, due 500.00; cancelled 0, 0.00'],
  'a paid invoice is no longer due');

update public.payments set status = 'reversed', reversed_at = now(), reverse_reason = 'Twice'
where invoice_id = pg_temp.id('inv1') and method = 'cash';
update public.invoices set amount_paid = 1000, status = 'partially_paid' where id = pg_temp.id('inv1');
select is(pg_temp.payments(), array['Main 0 upi: 1, 1000.00'], 'a reversed payment comes out');

-- ── Cancelling ─────────────────────────────────────────────────────────────
update public.invoices set status = 'cancelled', cancelled_at = now(), cancel_reason = 'Wrong'
where id = pg_temp.id('inv3');
select is(pg_temp.sales(), array[
  'Main -1: 0 invoices, 0.00, discount 0.00, tax 0.00, due 0.00; cancelled 1, 300.00',
  'Main 0: 1 invoices, 1180.00, discount 0.00, tax 180.00, due 180.00; cancelled 0, 0.00',
  'North 0: 1 invoices, 500.00, discount 50.00, tax 0.00, due 500.00; cancelled 0, 0.00'],
  'a cancelled invoice moves to cancelled');
select is(pg_temp.customers(), array['Main 0 Kiran: visits 0, invoices 1, spent 1180.00'],
  'and its customer''s day, now nothing, is removed');

-- ── Appointments ───────────────────────────────────────────────────────────
-- Kiran's at North starts at 00:30: the day before in UTC.
do $$ begin
  perform pg_temp.visit('ap1', 'priya', 'main', pg_temp.at(-2, '10:00'), 'staff');
  perform pg_temp.visit('ap2', 'kiran', 'north', pg_temp.at(0, '00:30'), 'online');
end $$;
select is(pg_temp.appointments(), array[
  'Main -2: booked 1, completed 0, cancelled 0, no-shows 0, online 0',
  'North 0: booked 1, completed 0, cancelled 0, no-shows 0, online 1'],
  'appointments count on the day they start on the branch''s clock');

update public.appointments set status = 'completed' where id = pg_temp.id('ap1');
update public.appointments set status = 'cancelled' where id = pg_temp.id('ap2');
select is(pg_temp.appointments(), array[
  'Main -2: booked 1, completed 1, cancelled 0, no-shows 0, online 0',
  'North 0: booked 0, completed 0, cancelled 1, no-shows 0, online 0'],
  'a status change moves them between the counts');
select is(pg_temp.customers(), array[
  'Main -2 Priya: visits 1, invoices 0, spent 0.00',
  'Main 0 Kiran: visits 0, invoices 1, spent 1180.00'],
  'a completed appointment is a visit');

update public.appointments set start_at = pg_temp.at(-3, '11:00'), end_at = pg_temp.at(-3, '11:30')
where id = pg_temp.id('ap1');
select is(pg_temp.appointments(), array[
  'Main -3: booked 1, completed 1, cancelled 0, no-shows 0, online 0',
  'North 0: booked 0, completed 0, cancelled 1, no-shows 0, online 0'],
  'moved to another day, it counts there');
select is(pg_temp.customers(), array[
  'Main -3 Priya: visits 1, invoices 0, spent 0.00',
  'Main 0 Kiran: visits 0, invoices 1, spent 1180.00'],
  'and so does the visit');

-- ── Time zones ─────────────────────────────────────────────────────────────
update public.tenant_settings set timezone = 'UTC' where tenant_id = pg_temp.id('t1');
select is(pg_temp.appointments(), array[
  'Main -3: booked 1, completed 1, cancelled 0, no-shows 0, online 0',
  'North -1: booked 0, completed 0, cancelled 1, no-shows 0, online 0'],
  'on another clock the 00:30 appointment is on the day before');
select is(pg_temp.sales(), array[
  'Main -1: 0 invoices, 0.00, discount 0.00, tax 0.00, due 0.00; cancelled 1, 300.00',
  'Main 0: 1 invoices, 1180.00, discount 0.00, tax 180.00, due 180.00; cancelled 0, 0.00',
  'North 0: 1 invoices, 500.00, discount 50.00, tax 0.00, due 500.00; cancelled 0, 0.00'],
  'invoices keep their dates');
update public.tenant_branches set timezone = 'Asia/Kolkata' where id = pg_temp.id('north');
select is(pg_temp.appointments(), array[
  'Main -3: booked 1, completed 1, cancelled 0, no-shows 0, online 0',
  'North 0: booked 0, completed 0, cancelled 1, no-shows 0, online 0'],
  'a branch''s own clock counts for that branch');
update public.tenant_branches set timezone = null where id = pg_temp.id('north');
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');

-- ── Removing ───────────────────────────────────────────────────────────────
delete from public.invoices where id = pg_temp.id('inv2');
select is(pg_temp.sales(), array[
  'Main -1: 0 invoices, 0.00, discount 0.00, tax 0.00, due 0.00; cancelled 1, 300.00',
  'Main 0: 1 invoices, 1180.00, discount 0.00, tax 180.00, due 180.00; cancelled 0, 0.00'],
  'a removed invoice comes out');

-- ── A recount gives the same ───────────────────────────────────────────────
create temp table kept as
select pg_temp.sales() as sales, pg_temp.payments() as payments, pg_temp.appointments() as appointments,
       pg_temp.customers() as customers;
do $$ begin perform app_private.rebuild_daily_summaries(pg_temp.id('t1')); end $$;
select is(
  (select row(sales, payments, appointments, customers)::text from kept),
  row(pg_temp.sales(), pg_temp.payments(), pg_temp.appointments(), pg_temp.customers())::text,
  'counting again from the tables gives exactly what the triggers kept');
select is((select count(*)::int from public.daily_sales_summary where tenant_id = pg_temp.id('t2')), 1,
  'and leaves other businesses alone');

-- ── The dashboard and reports read them ────────────────────────────────────
update public.daily_sales_summary set invoiced = invoiced + 1
where tenant_id = pg_temp.id('t1') and branch_id = pg_temp.id('main') and day = pg_temp.d(0);
update public.daily_appointment_summary set booked = booked + 1
where tenant_id = pg_temp.id('t1') and branch_id = pg_temp.id('main') and day = pg_temp.d(-3);
insert into public.daily_customer_summary (tenant_id, branch_id, day, customer_id, visits)
values (pg_temp.id('t1'), pg_temp.id('main'), pg_temp.d(-30), pg_temp.id('kiran'), 1);

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006401'); end $$;
select is((public.report_sales(pg_temp.id('t1'), pg_temp.d(-6), pg_temp.d(0)) #>> '{totals,invoiced}')::numeric,
  1181::numeric, 'the sales report reads the sales summary');
select is((public.dashboard_summary(pg_temp.id('t1'), pg_temp.d(0), pg_temp.d(0)) #>> '{sales,invoiced}')::numeric,
  1181::numeric, 'so does the dashboard');
select is((public.report_appointments(pg_temp.id('t1'), pg_temp.d(-6), pg_temp.d(0)) #>> '{totals,booked}')::int,
  2, 'the appointments report reads the appointment summary');
select results_eq(
  $$ select r #>> '{summary,new}', r #>> '{summary,returning}'
     from public.report_customers(pg_temp.id('t1'), pg_temp.d(0), pg_temp.d(0)) r $$,
  $$ values ('0', '1') $$,
  'and the customers report the customer summary (a visit before makes Kiran returning)');

select throws_ok($$ select count(*) from public.daily_sales_summary $$, '42501', null,
  'members can''t read the summaries directly');
select throws_ok($$ select app_private.rebuild_daily_summaries(pg_temp.id('t1')) $$, '42501', null,
  'nor recount them');
reset role;

select * from finish();
rollback;
