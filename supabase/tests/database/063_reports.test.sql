-- Task 8.3: reports and their downloads (migration 20261209090000_reports).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(34);

-- A owns T1 (Main and North, on Asia/Kolkata) · B owns T2 · M manages Main ·
-- R may only see reports (a role of the business's own: no customers, no
-- downloads).
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000006301', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000006302', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000006303', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000006304', 'r@example.com', now());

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

-- The period asked for: the last 7 days, 6 days ago to today.
create function pg_temp.report(p_report text, p_branch text default null, p_interval text default 'day')
returns jsonb language plpgsql stable as $$
begin
  return case p_report
    when 'sales' then public.report_sales(pg_temp.id('t1'), pg_temp.d(-6), pg_temp.d(0), pg_temp.id(p_branch),
                                          p_interval)
    when 'appointments' then public.report_appointments(pg_temp.id('t1'), pg_temp.d(-6), pg_temp.d(0),
                                                        pg_temp.id(p_branch), p_interval)
    when 'staff' then public.report_staff(pg_temp.id('t1'), pg_temp.d(-6), pg_temp.d(0), pg_temp.id(p_branch))
    when 'services' then public.report_services(pg_temp.id('t1'), pg_temp.d(-6), pg_temp.d(0),
                                                pg_temp.id(p_branch))
    when 'customers' then public.report_customers(pg_temp.id('t1'), pg_temp.d(-6), pg_temp.d(0),
                                                  pg_temp.id(p_branch))
  end;
end;
$$;
grant execute on function pg_temp.report(text, text, text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006301'); end $$;
insert into ids values ('t1', public.provision_tenant('rep-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006302'); end $$;
insert into ids values ('t2', public.provision_tenant('rep-two', 'Two', 'Two', 'salon'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code, is_active) values
  (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH', true);
update public.tenant_branches set timezone = null where tenant_id = pg_temp.id('t1');
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');

insert into ids values ('reader', gen_random_uuid());
insert into public.roles (id, tenant_id, key, name) values
  (pg_temp.id('reader'), pg_temp.id('t1'), 'report_reader', 'Report reader');
insert into public.role_permissions (tenant_id, role_id, permission_key) values
  (pg_temp.id('t1'), pg_temp.id('reader'), 'reporting.report.view');
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f633', pg_temp.id('t1'), '00000000-0000-0000-0000-000000006303', false, now()),
  ('00000000-0000-0000-0000-00000000f634', pg_temp.id('t1'), '00000000-0000-0000-0000-000000006304', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f633', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f633'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000f634'::uuid, 'report_reader')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

-- Customers: Priya has been before; Kiran's first time is this week; Ravi
-- was added today and hasn't come.
insert into ids values ('priya', gen_random_uuid()), ('kiran', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name, phone_e164, created_at) values
  (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya', '+919876543210', now() - interval '40 days'),
  (pg_temp.id('kiran'), pg_temp.id('t1'), 'Kiran', null, pg_temp.at(-3, '09:00'));
insert into public.customers (tenant_id, full_name, created_at) values (pg_temp.id('t1'), 'Ravi', now());

-- Staff: Asha works at Main 10:00–18:00 every day (Main is shut on a holiday
-- 4 days ago); Om works at North 09:00–13:00 every day; Dev has left but
-- billed this week; Neha has nothing this week.
insert into ids values ('asha', gen_random_uuid()), ('om', gen_random_uuid()), ('dev', gen_random_uuid()),
  ('neha', gen_random_uuid());
insert into public.staff (id, tenant_id, display_name, is_active) values
  (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha', true),
  (pg_temp.id('om'), pg_temp.id('t1'), 'Om', true),
  (pg_temp.id('dev'), pg_temp.id('t1'), 'Dev', false),
  (pg_temp.id('neha'), pg_temp.id('t1'), 'Neha', true);
insert into public.staff_branches (tenant_id, staff_id, branch_id) values
  (pg_temp.id('t1'), pg_temp.id('asha'), pg_temp.id('main')),
  (pg_temp.id('t1'), pg_temp.id('om'), pg_temp.id('north')),
  (pg_temp.id('t1'), pg_temp.id('neha'), pg_temp.id('main'));
insert into public.staff_availability (tenant_id, staff_id, branch_id, weekday, start_time, end_time)
select pg_temp.id('t1'), pg_temp.id('asha'), pg_temp.id('main'), w, '10:00'::time, '18:00'::time from generate_series(0, 6) w
union all
select pg_temp.id('t1'), pg_temp.id('om'), pg_temp.id('north'), w, '09:00'::time, '13:00'::time from generate_series(0, 6) w;
insert into public.holidays (tenant_id, branch_id, holiday_date, name) values
  (pg_temp.id('t1'), pg_temp.id('main'), pg_temp.d(-4), 'Festival');

insert into ids values ('haircut', gen_random_uuid()), ('colour', gen_random_uuid());
insert into public.services (id, tenant_id, name, duration_min, price) values
  (pg_temp.id('haircut'), pg_temp.id('t1'), 'Haircut', 30, 500),
  (pg_temp.id('colour'), pg_temp.id('t1'), 'Colour', 60, 1000);

-- Appointments (one service each, by Asha). Priya: completed at 23:30 the day
-- before the period, and at 00:30 on its first day (the day before in UTC).
-- Kiran, booked online: a no-show at Main yesterday, cancelled at North 3
-- days ago, completed at North 2 days ago.
create function pg_temp.visit(p_customer text, p_branch text, p_start timestamptz, p_status text, p_source text,
                              p_service text, p_minutes integer) returns void
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at, status,
                                   source)
  values (v_id, pg_temp.id('t1'), pg_temp.id(p_branch), pg_temp.id(p_customer), pg_temp.id('asha'), p_start,
          p_start + make_interval(mins => p_minutes), p_status, p_source);
  insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id, start_at,
                                           end_at, price, is_active)
  values (pg_temp.id('t1'), v_id, 1, pg_temp.id(p_service), pg_temp.id('asha'), p_start,
          p_start + make_interval(mins => p_minutes), 0, p_status not in ('cancelled', 'no_show'));
end;
$$;

-- Invoices: each with its lines (service or typed in, who did it, amount).
create function pg_temp.invoice(p_name text, p_branch text, p_customer text, p_days integer, p_total numeric,
                                p_discount numeric, p_tax numeric, p_paid numeric, p_status text) returns void
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into ids values (p_name, v_id);
  insert into public.invoices (id, tenant_id, branch_id, customer_id, invoice_number, financial_year, invoice_date,
                               doc_type, currency, tax_rounding, subtotal, discount_total, tax_total, grand_total,
                               amount_paid, status, cancelled_at, cancel_reason)
  values (v_id, pg_temp.id('t1'), pg_temp.id(p_branch), pg_temp.id(p_customer), upper(p_name), '2026-27',
          pg_temp.d(p_days), 'bill_of_supply', 'INR', 'line', p_total - p_tax + p_discount, p_discount, p_tax,
          p_total, p_paid, p_status, case when p_status = 'cancelled' then now() end,
          case when p_status = 'cancelled' then 'Wrong' end);
end;
$$;
create function pg_temp.line(p_invoice text, p_position integer, p_service text, p_staff text, p_qty numeric,
                             p_total numeric) returns void
language sql as $$
  insert into public.invoice_items (tenant_id, invoice_id, position, item_type, item_id, description, staff_id, qty,
                                    unit_price, gross, taxable_value, price_includes_tax, line_total)
  values (pg_temp.id('t1'), pg_temp.id(p_invoice), p_position, case when p_service is null then 'custom' else 'service' end,
          pg_temp.id(p_service), coalesce(p_service, 'Shampoo'), pg_temp.id(p_staff), p_qty, p_total / p_qty, p_total,
          p_total, true, p_total)
$$;
create function pg_temp.payment(p_invoice text, p_branch text, p_days integer, p_method text, p_amount numeric,
                                p_reversed boolean default false) returns void
language sql as $$
  insert into public.payments (tenant_id, branch_id, invoice_id, batch_id, method, amount, received_on, status,
                               reversed_at, reverse_reason)
  values (pg_temp.id('t1'), pg_temp.id(p_branch), pg_temp.id(p_invoice), gen_random_uuid(), p_method, p_amount,
          pg_temp.d(p_days), case when p_reversed then 'reversed' else 'completed' end,
          case when p_reversed then now() end, case when p_reversed then 'Twice' end)
$$;

do $$ begin
  perform pg_temp.visit('priya', 'main', pg_temp.at(-7, '23:30'), 'completed', 'staff', 'haircut', 30);
  perform pg_temp.visit('priya', 'main', pg_temp.at(-6, '00:30'), 'completed', 'staff', 'haircut', 30);
  perform pg_temp.visit('kiran', 'main', pg_temp.at(-1, '11:00'), 'no_show', 'online', 'colour', 60);
  perform pg_temp.visit('kiran', 'north', pg_temp.at(-3, '12:00'), 'cancelled', 'online', 'haircut', 30);
  perform pg_temp.visit('kiran', 'north', pg_temp.at(-2, '15:00'), 'completed', 'online', 'colour', 60);

  -- Main today, Kiran: 1,180 with 180 tax, paid by UPI 1,000 and cash 180 (a
  -- card payment of 50 reversed). Asha did both lines.
  perform pg_temp.invoice('inv1', 'main', 'kiran', 0, 1180, 0, 180, 1180, 'paid');
  perform pg_temp.line('inv1', 1, 'haircut', 'asha', 1, 590);
  perform pg_temp.line('inv1', 2, 'colour', 'asha', 1, 590);
  perform pg_temp.payment('inv1', 'main', 0, 'upi', 1000);
  perform pg_temp.payment('inv1', 'main', 0, 'cash', 180);
  perform pg_temp.payment('inv1', 'main', 0, 'card', 50, true);
  -- North 2 days ago, Kiran: 500 after 50 off, two shampoos typed in by Dev; 300 paid yesterday.
  perform pg_temp.invoice('inv2', 'north', 'kiran', -2, 500, 50, 0, 300, 'partially_paid');
  perform pg_temp.line('inv2', 1, null, 'dev', 2, 500);
  perform pg_temp.payment('inv2', 'north', -1, 'cash', 300);
  -- Main yesterday, Priya: 300, cancelled.
  perform pg_temp.invoice('inv3', 'main', 'priya', -1, 300, 0, 0, 0, 'cancelled');
  perform pg_temp.line('inv3', 1, 'haircut', 'asha', 1, 300);
  -- Main 8 days ago, Priya: 1,000, paid then (before the period).
  perform pg_temp.invoice('inv4', 'main', 'priya', -8, 1000, 0, 0, 1000, 'paid');
  perform pg_temp.line('inv4', 1, 'colour', 'asha', 1, 1000);
  perform pg_temp.payment('inv4', 'main', -8, 'cash', 1000);
  -- Main 5 days ago, a walk-in: 200 by Dev, unpaid.
  perform pg_temp.invoice('inv5', 'main', null, -5, 200, 0, 0, 0, 'unpaid');
  perform pg_temp.line('inv5', 1, 'haircut', 'dev', 1, 200);
end $$;

select function_privs_are('public', 'report_sales', array['uuid', 'date', 'date', 'uuid', 'text'], 'anon',
  array[]::text[], 'anon cannot read reports');
select function_privs_are('public', 'record_report_export',
  array['uuid', 'text', 'text', 'date', 'date', 'integer', 'uuid'], 'anon', array[]::text[],
  'nor record downloads');

-- ── The owner: every branch ────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006301'); end $$;

-- Sales.
select results_eq(
  $$ select (t ->> 'invoices')::int, (t ->> 'invoiced')::numeric, (t ->> 'discount')::numeric,
            (t ->> 'tax')::numeric, (t ->> 'collected')::numeric, (t ->> 'due')::numeric,
            (t ->> 'cancelled')::int, (t ->> 'cancelled_amount')::numeric
     from (select pg_temp.report('sales') -> 'totals' as t) x $$,
  $$ values (3, 1880::numeric, 50::numeric, 180::numeric, 1480::numeric, 400::numeric, 1, 300::numeric) $$,
  'sales: invoiced leaves out the cancelled (counted apart), collected the reversed');
select results_eq(
  $$ select (p ->> 'period')::date, (p ->> 'invoices')::int, (p ->> 'invoiced')::numeric,
            (p ->> 'discount')::numeric, (p ->> 'tax')::numeric, (p ->> 'collected')::numeric
     from jsonb_array_elements(pg_temp.report('sales') -> 'periods') p
     where (p ->> 'invoiced')::numeric > 0 or (p ->> 'collected')::numeric > 0
     union all
     select null, jsonb_array_length(pg_temp.report('sales') -> 'periods'), null, null, null, null
     order by 1 nulls last $$,
  $$ values (pg_temp.d(-5), 1, 200::numeric, 0::numeric, 0::numeric, 0::numeric),
            (pg_temp.d(-2), 1, 500::numeric, 50::numeric, 0::numeric, 0::numeric),
            (pg_temp.d(-1), 0, 0::numeric, 0::numeric, 0::numeric, 300::numeric),
            (pg_temp.d(0), 1, 1180::numeric, 0::numeric, 180::numeric, 1180::numeric),
            (null, 7, null, null, null, null) $$,
  'each of the 7 days has what was invoiced on it and collected on it');
select results_eq(
  $$ select m ->> 'method', (m ->> 'payments')::int, (m ->> 'amount')::numeric
     from jsonb_array_elements(pg_temp.report('sales') -> 'methods') with ordinality as x (m, n) order by n $$,
  $$ values ('upi', 1, 1000::numeric), ('cash', 2, 480::numeric) $$,
  'payments by method, most first, the reversed left out');
select results_eq(
  $$ select (b ->> 'branch_id')::uuid = pg_temp.id('main'), (b ->> 'invoices')::int, (b ->> 'invoiced')::numeric,
            (b ->> 'collected')::numeric, (b ->> 'due')::numeric
     from jsonb_array_elements(pg_temp.report('sales') -> 'branches') b order by 1 desc $$,
  $$ values (true, 2, 1380::numeric, 1180::numeric, 200::numeric),
            (false, 1, 500::numeric, 300::numeric, 200::numeric) $$,
  'and each branch');
select results_eq(
  $$ select jsonb_array_length(r -> 'periods'), (r #>> '{periods,0,period}')::date,
            (select sum((p ->> 'invoiced')::numeric) from jsonb_array_elements(r -> 'periods') p)
     from (select pg_temp.report('sales', null, 'month') r) x $$,
  $$ values (case when date_trunc('month', pg_temp.d(-6)) = date_trunc('month', pg_temp.d(0)) then 1 else 2 end,
             date_trunc('month', pg_temp.d(-6))::date, 1880::numeric) $$,
  'month by month, each month starting on its first');

-- Appointments.
select results_eq(
  $$ select (t ->> 'booked')::int, (t ->> 'completed')::int, (t ->> 'cancelled')::int, (t ->> 'no_shows')::int,
            (t ->> 'online')::int
     from (select pg_temp.report('appointments') -> 'totals' as t) x $$,
  $$ values (3, 2, 1, 1, 2) $$,
  'appointments: booked is all but the cancelled; online leaves out the cancelled');
select results_eq(
  $$ select (p ->> 'period')::date, (p ->> 'booked')::int, (p ->> 'completed')::int, (p ->> 'cancelled')::int,
            (p ->> 'no_shows')::int, (p ->> 'online')::int
     from jsonb_array_elements(pg_temp.report('appointments') -> 'periods') p
     where (p ->> 'booked')::int + (p ->> 'cancelled')::int > 0 order by 1 $$,
  $$ values (pg_temp.d(-6), 1, 1, 0, 0, 0), (pg_temp.d(-3), 0, 0, 1, 0, 0), (pg_temp.d(-2), 1, 1, 0, 0, 1),
            (pg_temp.d(-1), 1, 0, 0, 1, 1) $$,
  'by the day they start on the branch''s clock: 00:30 counts on its own day, 23:30 the day before doesn''t');
select results_eq(
  $$ select (b ->> 'branch_id')::uuid = pg_temp.id('main'), (b ->> 'booked')::int, (b ->> 'completed')::int,
            (b ->> 'cancelled')::int, (b ->> 'no_shows')::int, (b ->> 'online')::int
     from jsonb_array_elements(pg_temp.report('appointments') -> 'branches') b order by 1 desc $$,
  $$ values (true, 2, 1, 0, 1, 1), (false, 1, 1, 1, 0, 1) $$,
  'and each branch');

-- Staff.
select results_eq(
  $$ select r ->> 'name', (r ->> 'is_active')::boolean, (r ->> 'appointments')::int, (r ->> 'services')::int,
            (r ->> 'no_shows')::int, (r ->> 'billed')::numeric, (r ->> 'booked_minutes')::int,
            (r ->> 'working_minutes')::int
     from jsonb_array_elements(pg_temp.report('staff') -> 'rows') with ordinality as x (r, n) order by n $$,
  $$ values ('Asha', true, 3, 2, 1, 1180::numeric, 90, 2880), ('Dev', false, 0, 0, 0, 700::numeric, 0, 0),
            ('Om', true, 0, 0, 0, 0::numeric, 0, 1680) $$,
  'staff, most billed first: booked time leaves out the cancelled and missed, working hours the holiday');

-- Services.
select results_eq(
  $$ select r ->> 'name', (r ->> 'booked')::int, (r ->> 'done')::int, (r ->> 'sold')::numeric,
            (r ->> 'billed')::numeric
     from jsonb_array_elements(pg_temp.report('services') -> 'rows') with ordinality as x (r, n) order by n $$,
  $$ values ('Haircut', 1, 1, 2::numeric, 790::numeric), ('Colour', 2, 1, 1::numeric, 590::numeric),
            (null, 0, 0, 2::numeric, 500::numeric) $$,
  'services, most billed first; items typed in on invoices are one row without a name');

-- Customers.
select results_eq(
  $$ select (s ->> 'added')::int, (s ->> 'visiting')::int, (s ->> 'new')::int, (s ->> 'returning')::int
     from (select pg_temp.report('customers') -> 'summary' as s) x $$,
  $$ values (2, 2, 1, 1) $$,
  'customers: Kiran is new, Priya returning; Ravi was added but hasn''t come');
select results_eq(
  $$ select t ->> 'name', t ->> 'phone', (t ->> 'visits')::int, (t ->> 'invoices')::int, (t ->> 'spent')::numeric,
            (t ->> 'last_at')::date
     from jsonb_array_elements(pg_temp.report('customers') -> 'top') with ordinality as x (t, n) order by n $$,
  $$ values ('Kiran', null, 1, 2, 1680::numeric, pg_temp.d(0)),
            ('Priya', '+919876543210', 1, 0, 0::numeric, pg_temp.d(-6)) $$,
  'the top customers by spend in the period');
select is(
  jsonb_array_length(public.report_customers(pg_temp.id('t1'), pg_temp.d(-6), pg_temp.d(0), null, 1) -> 'top'), 1,
  'as many as asked for');

select throws_ok(
  $$ select public.report_sales(pg_temp.id('t1'), pg_temp.d(0), pg_temp.d(-1)) $$,
  '22023', 'to: on or after from', 'a period ends on or after it starts');
select throws_ok(
  $$ select public.report_appointments(pg_temp.id('t1'), pg_temp.d(-6), pg_temp.d(0), null, 'week') $$,
  '22023', 'interval: day or month', 'and splits by day or month');
select throws_ok(
  $$ select public.report_services(pg_temp.id('t1'), pg_temp.d(0), pg_temp.d(0), pg_temp.id('t2')) $$,
  '42501', null, 'a branch that isn''t the business''s is refused');

-- Downloads.
select lives_ok(
  $$ select public.record_report_export(pg_temp.id('t1'), 'sales', 'xlsx', pg_temp.d(-6), pg_temp.d(0), 7) $$,
  'the owner may download a report');
select throws_ok(
  $$ select public.record_report_export(pg_temp.id('t1'), 'payroll', 'xlsx', pg_temp.d(-6), pg_temp.d(0), 7) $$,
  '22023', 'report: unknown report', 'a report we have');
select lives_ok(
  $$ select public.record_report_export(pg_temp.id('t1'), 'sales', 'pdf', pg_temp.d(-6), pg_temp.d(0), 7) $$,
  'or as a PDF (FR-RPT-07)');
select throws_ok(
  $$ select public.record_report_export(pg_temp.id('t1'), 'sales', 'docx', pg_temp.d(-6), pg_temp.d(0), 7) $$,
  '22023', 'format: csv, xlsx or pdf', 'as Excel, CSV or PDF');
reset role;
select results_eq(
  $$ select entity_type, entity_id, changes from audit.logs
     where tenant_id = pg_temp.id('t1') and action = 'report.exported'
     order by changes ->> 'format' $$,
  $$ values ('report', 'sales', jsonb_build_object('format', 'pdf', 'from', pg_temp.d(-6), 'to', pg_temp.d(0),
                                                   'branch_id', null, 'rows', 7)),
            ('report', 'sales', jsonb_build_object('format', 'xlsx', 'from', pg_temp.d(-6), 'to', pg_temp.d(0),
                                                   'branch_id', null, 'rows', 7)) $$,
  'downloads are audited: which report, how, for when and where');

-- ── Main's manager: their branch only ──────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006303'); end $$;
select results_eq(
  $$ select (t ->> 'invoices')::int, (t ->> 'invoiced')::numeric, (t ->> 'collected')::numeric,
            (t ->> 'due')::numeric, jsonb_array_length(r -> 'branches')
     from (select r, r -> 'totals' as t from pg_temp.report('sales') r) x $$,
  $$ values (2, 1380::numeric, 1180::numeric, 200::numeric, 1) $$,
  'a branch manager''s sales cover their branch');
select results_eq(
  $$ select r ->> 'name', (r ->> 'appointments')::int, (r ->> 'services')::int, (r ->> 'no_shows')::int,
            (r ->> 'billed')::numeric, (r ->> 'booked_minutes')::int, (r ->> 'working_minutes')::int
     from jsonb_array_elements(pg_temp.report('staff') -> 'rows') with ordinality as x (r, n) order by n $$,
  $$ values ('Asha', 2, 1, 1, 1180::numeric, 30, 2880), ('Dev', 0, 0, 0, 200::numeric, 0, 0) $$,
  'and so does the staff report (Om works at North)');
select results_eq(
  $$ select r #>> '{summary,new}', r #>> '{summary,returning}', r #>> '{top,0,name}', r #>> '{top,0,visits}',
            r #>> '{top,0,spent}'
     from pg_temp.report('customers') r $$,
  $$ values ('1', '1', 'Kiran', '0', '1180.00') $$,
  'customers count what happened at their branch: Kiran''s visit to North doesn''t');
select throws_ok(
  $$ select pg_temp.report('staff', 'north') $$,
  '42501', 'you may not see reports for that branch', 'and not another branch');
select throws_ok(
  $$ select public.record_report_export(pg_temp.id('t1'), 'staff', 'csv', pg_temp.d(-6), pg_temp.d(0), 2,
                                        pg_temp.id('north')) $$,
  '42501', 'you may not see reports for that branch', 'nor download it');
reset role;

-- ── Reports only ───────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006304'); end $$;
select is(jsonb_array_length(pg_temp.report('services') -> 'rows'), 3, 'reports alone show the services report');
select throws_ok($$ select pg_temp.report('customers') $$, '42501', null, 'but not customers without seeing them');
select throws_ok(
  $$ select public.record_report_export(pg_temp.id('t1'), 'services', 'csv', pg_temp.d(-6), pg_temp.d(0), 3) $$,
  '42501', null, 'nor downloads without reporting.report.export');
reset role;

-- ── Another business ───────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006302'); end $$;
select throws_ok($$ select pg_temp.report('sales') $$, '42501', null, 'another business sees none of it');
select is(
  public.report_sales(pg_temp.id('t2'), pg_temp.d(0), pg_temp.d(0)) #>> '{totals,invoices}', '0',
  'and only its own: nothing yet');
reset role;

select is(
  (select count(*)::int from pg_proc
   where oid in ('public.report_sales(uuid, date, date, uuid, text)'::regprocedure,
                 'public.report_appointments(uuid, date, date, uuid, text)'::regprocedure,
                 'public.report_staff(uuid, date, date, uuid)'::regprocedure,
                 'public.report_services(uuid, date, date, uuid)'::regprocedure,
                 'public.report_customers(uuid, date, date, uuid, integer)'::regprocedure)
     and provolatile = 's'),
  5, 'the reports only read');

select * from finish();
rollback;
