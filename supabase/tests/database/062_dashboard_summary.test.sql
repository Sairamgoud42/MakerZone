-- Task 8.2: the business dashboard's figures (migration 20261208120000_dashboard_summary).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(21);

-- A owns T1 (Main and North, on Asia/Kolkata) · B owns T2 · M manages Main ·
-- S is Staff at Main (no reports).
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000006201', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000006202', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000006203', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000006204', 's@example.com', now());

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

-- The period asked for: 14 days, from 6 days ago to a week ahead; compared
-- with the 14 days before (20 to 7 days ago).
create function pg_temp.summary(p_branch text default null) returns jsonb language sql stable as $$
  select public.dashboard_summary(pg_temp.id('t1'), pg_temp.d(-6), pg_temp.d(7), pg_temp.id(p_branch))
$$;
grant execute on function pg_temp.summary(text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006201'); end $$;
insert into ids values ('t1', public.provision_tenant('dash-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006202'); end $$;
insert into ids values ('t2', public.provision_tenant('dash-two', 'Two', 'Two', 'salon'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code, is_active) values
  (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH', true);
update public.tenant_branches set timezone = null where tenant_id = pg_temp.id('t1');
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f623', pg_temp.id('t1'), '00000000-0000-0000-0000-000000006203', false, now()),
  ('00000000-0000-0000-0000-00000000f624', pg_temp.id('t1'), '00000000-0000-0000-0000-000000006204', false, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f623', pg_temp.id('main')),
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f624', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f623'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000f624'::uuid, 'staff')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

-- Customers: two added this period (one at 00:30 on its first day, still the
-- day before in UTC), one the period before, one long ago, one deleted.
insert into ids values ('priya', gen_random_uuid()), ('asha', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name, created_at) values
  (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya', now() - interval '40 days');
insert into public.customers (tenant_id, full_name, created_at, deleted_at) values
  (pg_temp.id('t1'), 'Ravi', now(), null),
  (pg_temp.id('t1'), 'Kiran', pg_temp.at(-6, '00:30'), null),
  (pg_temp.id('t1'), 'Lina', pg_temp.at(-10, '12:00'), null),
  (pg_temp.id('t1'), 'Gone', now(), now());
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha');

-- Invoices (Main unless said): 1,770 today (1,000 paid); North 500 yesterday
-- (300 paid); 300 two days ago, cancelled; 1,000 eight days ago (200 paid);
-- 400 a month ago, unpaid.
create function pg_temp.invoice(p_name text, p_branch text, p_days integer, p_total numeric, p_paid numeric,
                                p_status text) returns void
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into ids values (p_name, v_id);
  insert into public.invoices (id, tenant_id, branch_id, customer_id, invoice_number, financial_year, invoice_date,
                               doc_type, currency, tax_rounding, subtotal, grand_total, amount_paid, status,
                               cancelled_at, cancel_reason)
  values (v_id, pg_temp.id('t1'), pg_temp.id(p_branch), pg_temp.id('priya'), upper(p_name), '2026-27',
          pg_temp.d(p_days), 'bill_of_supply', 'INR', 'line', p_total, p_total, p_paid, p_status,
          case when p_status = 'cancelled' then now() end, case when p_status = 'cancelled' then 'Wrong' end);
end;
$$;
create function pg_temp.payment(p_invoice text, p_branch text, p_days integer, p_amount numeric,
                                p_reversed boolean default false) returns void
language sql as $$
  insert into public.payments (tenant_id, branch_id, invoice_id, batch_id, method, amount, received_on, status,
                               reversed_at, reverse_reason)
  values (pg_temp.id('t1'), pg_temp.id(p_branch), pg_temp.id(p_invoice), gen_random_uuid(), 'cash', p_amount,
          pg_temp.d(p_days), case when p_reversed then 'reversed' else 'completed' end,
          case when p_reversed then now() end, case when p_reversed then 'Twice' end)
$$;
-- Appointments: completed at 00:30 on the period's first day (the day
-- before in UTC) and at 23:30 the day before it; a no-show yesterday; North
-- cancelled two days ago and completed three days ago; one booked tomorrow.
create function pg_temp.visit(p_branch text, p_start timestamptz, p_status text) returns void
language sql as $$
  insert into public.appointments (tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at, status)
  values (pg_temp.id('t1'), pg_temp.id(p_branch), pg_temp.id('priya'), pg_temp.id('asha'), p_start,
          p_start + interval '30 minutes', p_status)
$$;
do $$ begin
  perform pg_temp.invoice('inv1', 'main', 0, 1770, 1000, 'partially_paid');
  perform pg_temp.invoice('inv2', 'north', -1, 500, 300, 'partially_paid');
  perform pg_temp.invoice('inv3', 'main', -2, 300, 0, 'cancelled');
  perform pg_temp.invoice('inv4', 'main', -8, 1000, 200, 'partially_paid');
  perform pg_temp.invoice('inv5', 'main', -30, 400, 0, 'unpaid');
  perform pg_temp.payment('inv1', 'main', 0, 1000);
  perform pg_temp.payment('inv1', 'main', 0, 50, true);
  perform pg_temp.payment('inv2', 'north', -1, 300);
  perform pg_temp.payment('inv4', 'main', -8, 200);
  perform pg_temp.visit('main', pg_temp.at(-6, '00:30'), 'completed');
  perform pg_temp.visit('main', pg_temp.at(-7, '23:30'), 'completed');
  perform pg_temp.visit('main', pg_temp.at(-1, '10:00'), 'no_show');
  perform pg_temp.visit('north', pg_temp.at(-2, '10:00'), 'cancelled');
  perform pg_temp.visit('north', pg_temp.at(-3, '11:00'), 'completed');
  perform pg_temp.visit('main', now() + interval '1 day', 'booked');
end $$;

select function_privs_are('public', 'dashboard_summary', array['uuid', 'date', 'date', 'uuid'], 'anon',
  array[]::text[], 'anon cannot read the figures');

-- ── The owner: every branch ────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006201'); end $$;
select results_eq(
  $$ select (s ->> 'from')::date, (s ->> 'to')::date, (s ->> 'previous_from')::date, (s ->> 'previous_to')::date
     from pg_temp.summary() s $$,
  $$ values (pg_temp.d(-6), pg_temp.d(7), pg_temp.d(-20), pg_temp.d(-7)) $$,
  'the period is compared with the one of the same length just before');
select results_eq(
  $$ select (s #>> '{sales,invoiced}')::numeric, (s #>> '{sales,invoices}')::int,
            (s #>> '{sales,collected}')::numeric, (s #>> '{sales,due}')::numeric,
            (s #>> '{sales,due_invoices}')::int
     from pg_temp.summary() s $$,
  $$ values (2270::numeric, 2, 1300::numeric, 2170::numeric, 4) $$,
  'sales: invoiced leaves out the cancelled, collected the reversed; due is all still owed now');
select results_eq(
  $$ select (s #>> '{sales,previous,invoiced}')::numeric, (s #>> '{sales,previous,invoices}')::int,
            (s #>> '{sales,previous,collected}')::numeric
     from pg_temp.summary() s $$,
  $$ values (1000::numeric, 1, 200::numeric) $$,
  'and the same for the period before');
select is(jsonb_array_length(pg_temp.summary() #> '{sales,days}'), 14, 'every day of the period is listed');
select results_eq(
  $$ select (d ->> 'date')::date, (d ->> 'invoiced')::numeric, (d ->> 'collected')::numeric
     from jsonb_array_elements(pg_temp.summary() #> '{sales,days}') d
     where (d ->> 'invoiced')::numeric > 0 or (d ->> 'collected')::numeric > 0 or (d ->> 'date')::date = pg_temp.d(-6)
     order by 1 $$,
  $$ values (pg_temp.d(-6), 0::numeric, 0::numeric), (pg_temp.d(-1), 500::numeric, 300::numeric),
            (pg_temp.d(0), 1770::numeric, 1000::numeric) $$,
  'each day has what was invoiced and collected on it, nothing on quiet days');
select results_eq(
  $$ select (s #>> '{appointments,booked}')::int, (s #>> '{appointments,completed}')::int,
            (s #>> '{appointments,no_shows}')::int, (s #>> '{appointments,cancelled}')::int,
            (s #>> '{appointments,upcoming}')::int
     from pg_temp.summary() s $$,
  $$ values (4, 2, 1, 1, 1) $$,
  'appointments by the day they start on the branch''s clock: 00:30 counts on its own day');
select results_eq(
  $$ select (s #>> '{appointments,previous,booked}')::int, (s #>> '{appointments,previous,completed}')::int,
            (s #>> '{appointments,previous,no_shows}')::int, (s #>> '{appointments,previous,cancelled}')::int
     from pg_temp.summary() s $$,
  $$ values (1, 1, 0, 0) $$,
  'and 23:30 the day before is the period before');
select results_eq(
  $$ select (s #>> '{customers,added}')::int, (s #>> '{customers,previous,added}')::int,
            (s #>> '{customers,total}')::int
     from pg_temp.summary() s $$,
  $$ values (2, 1, 4) $$,
  'customers added on the business''s clock; deleted ones don''t count');

-- One branch.
select results_eq(
  $$ select (s #>> '{sales,invoiced}')::numeric, (s #>> '{sales,collected}')::numeric,
            (s #>> '{sales,due}')::numeric, (s #>> '{appointments,booked}')::int,
            (s #>> '{customers,added}')::int
     from pg_temp.summary('main') s $$,
  $$ values (1770::numeric, 1000::numeric, 1970::numeric, 3, 2) $$,
  'a branch counts its own sales and appointments; customers stay the whole business''s');

-- A single day: today against yesterday.
select results_eq(
  $$ select (s #>> '{sales,invoiced}')::numeric, (s #>> '{sales,previous,invoiced}')::numeric,
            (s ->> 'previous_from')::date, jsonb_array_length(s #> '{sales,days}')
     from public.dashboard_summary(pg_temp.id('t1'), pg_temp.d(0), pg_temp.d(0)) s $$,
  $$ values (1770::numeric, 500::numeric, pg_temp.d(-1), 1) $$,
  'today is compared with yesterday');

select throws_ok(
  $$ select public.dashboard_summary(pg_temp.id('t1'), pg_temp.d(0), pg_temp.d(-1)) $$,
  '22023', 'to: on or after from', 'a period ends on or after it starts');
select throws_ok(
  $$ select public.dashboard_summary(pg_temp.id('t1'), pg_temp.d(-366), pg_temp.d(0)) $$,
  '22023', 'to: at most 366 days from from', 'and is at most 366 days long');
select lives_ok(
  $$ select public.dashboard_summary(pg_temp.id('t1'), pg_temp.d(-365), pg_temp.d(0)) $$,
  '366 days is fine');
select throws_ok(
  $$ select public.dashboard_summary(pg_temp.id('t1'), pg_temp.d(0), pg_temp.d(0), pg_temp.id('t2')) $$,
  '42501', null, 'a branch that isn''t the business''s is refused');
reset role;

-- ── Main's manager: their branch only ──────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006203'); end $$;
select results_eq(
  $$ select (s #>> '{sales,invoiced}')::numeric, (s #>> '{sales,due}')::numeric,
            (s #>> '{appointments,booked}')::int
     from pg_temp.summary() s $$,
  $$ values (1770::numeric, 1970::numeric, 3) $$,
  'a branch manager''s figures cover their branch');
select throws_ok(
  $$ select pg_temp.summary('north') $$,
  '42501', 'you may not see reports for that branch', 'and not another');
reset role;

-- ── Without reports ────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006204'); end $$;
select throws_ok($$ select pg_temp.summary() $$, '42501', null, 'Staff don''t see reports');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006202'); end $$;
select throws_ok($$ select pg_temp.summary() $$, '42501', null, 'nor does another business');
select is(
  public.dashboard_summary(pg_temp.id('t2'), pg_temp.d(0), pg_temp.d(0)) #>> '{sales,invoiced}', '0',
  'which sees only its own: nothing yet');
reset role;

select is(
  (select provolatile::text from pg_proc where oid = 'public.dashboard_summary(uuid, date, date, uuid)'::regprocedure),
  's', 'the figures only read');

select * from finish();
rollback;
