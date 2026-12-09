-- Task 8.4: daily summary tables for the dashboard and reports (§25.7).
--
-- One row per branch and day (the business's date), kept by triggers in the
-- same transaction as the change, so the figures are never behind:
--   daily_sales_summary        invoices by invoice date: how many, invoiced,
--                              discounts, tax and still due; the cancelled apart
--   daily_payment_summary      payments not reversed, by the day received and method
--   daily_appointment_summary  appointments by the day they start on their branch's
--                              clock: booked (all but the cancelled), completed,
--                              cancelled, no-shows, online (not cancelled)
--   daily_customer_summary     each customer's visits (completed appointments),
--                              invoices (not cancelled) and spend at a branch on a day
-- A change takes away the row's old figures and adds its new ones; a summary
-- row that comes to nothing is removed. app_private.rebuild_daily_summaries
-- counts a business's rows again from the tables: for the data already there
-- (below) and when a time zone changes (appointments move to another day).
-- Writers share a per-business lock that a rebuild takes alone, so a rebuild
-- never misses or double-counts a change made at the same time.
--
-- dashboard_summary, report_sales, report_appointments and report_customers
-- now read them (results unchanged). The staff and services reports still
-- read appointment and invoice lines for the period, through their indexes.
-- Service-only: read through those functions.

-- ── Tables ───────────────────────────────────────────────────────────────────
create table public.daily_sales_summary (
  tenant_id        uuid not null,
  branch_id        uuid not null,
  day              date not null,
  invoices         integer not null default 0,
  invoiced         numeric(14, 2) not null default 0,
  discount         numeric(14, 2) not null default 0,
  tax              numeric(14, 2) not null default 0,
  due              numeric(14, 2) not null default 0,
  cancelled        integer not null default 0,
  cancelled_amount numeric(14, 2) not null default 0,

  primary key (tenant_id, branch_id, day),
  constraint daily_sales_summary_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete cascade
);

create table public.daily_payment_summary (
  tenant_id uuid not null,
  branch_id uuid not null,
  day       date not null,
  method    text not null,
  payments  integer not null default 0,
  amount    numeric(14, 2) not null default 0,

  primary key (tenant_id, branch_id, day, method),
  constraint daily_payment_summary_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete cascade
);

create table public.daily_appointment_summary (
  tenant_id uuid not null,
  branch_id uuid not null,
  day       date not null,
  booked    integer not null default 0,
  completed integer not null default 0,
  cancelled integer not null default 0,
  no_shows  integer not null default 0,
  online    integer not null default 0,

  primary key (tenant_id, branch_id, day),
  constraint daily_appointment_summary_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete cascade
);

create table public.daily_customer_summary (
  tenant_id   uuid not null,
  branch_id   uuid not null,
  day         date not null,
  customer_id uuid not null,
  visits      integer not null default 0,
  invoices    integer not null default 0,
  spent       numeric(14, 2) not null default 0,

  primary key (tenant_id, branch_id, day, customer_id),
  constraint daily_customer_summary_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete cascade,
  constraint daily_customer_summary_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete cascade
);

-- A customer's days: whether they came before a period (new or returning).
create index daily_customer_summary_customer_idx on public.daily_customer_summary (tenant_id, customer_id, day);

comment on table public.daily_sales_summary is
  'Invoices per branch and invoice date (§25.7). Kept by triggers; service-only, read through report functions.';
comment on table public.daily_payment_summary is
  'Payments not reversed per branch, day received and method (§25.7). Kept by triggers; service-only.';
comment on table public.daily_appointment_summary is
  'Appointments per branch and local start day (§25.7). Kept by triggers; service-only.';
comment on table public.daily_customer_summary is
  'Each customer''s visits, invoices and spend per branch and day (§25.7). Kept by triggers; service-only.';

alter table public.daily_sales_summary enable row level security;
alter table public.daily_payment_summary enable row level security;
alter table public.daily_appointment_summary enable row level security;
alter table public.daily_customer_summary enable row level security;
revoke all on public.daily_sales_summary, public.daily_payment_summary, public.daily_appointment_summary,
              public.daily_customer_summary
  from authenticated, anon;
grant select, insert, update, delete on public.daily_sales_summary, public.daily_payment_summary,
                                        public.daily_appointment_summary, public.daily_customer_summary
  to service_role;

-- ── Lock ─────────────────────────────────────────────────────────────────────
-- Writers take the business's summary lock shared (they never wait for each
-- other); a rebuild takes it alone, so it counts with no change in flight.
create or replace function app_private.lock_daily_summaries(p_tenant_id uuid, p_rebuild boolean)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_rebuild then
    perform pg_advisory_xact_lock(hashtextextended('daily_summaries ' || p_tenant_id::text, 0));
  else
    perform pg_advisory_xact_lock_shared(hashtextextended('daily_summaries ' || p_tenant_id::text, 0));
  end if;
end;
$$;

revoke all on function app_private.lock_daily_summaries(uuid, boolean) from public;

-- ── Adding to a day ──────────────────────────────────────────────────────────
-- Each adds (or, negative, takes away) figures on one row and removes the row
-- when it comes to nothing.
create or replace function app_private.add_daily_sales(
  p_tenant_id uuid, p_branch_id uuid, p_day date, p_invoices integer, p_invoiced numeric, p_discount numeric,
  p_tax numeric, p_due numeric, p_cancelled integer, p_cancelled_amount numeric
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_invoices  integer;
  v_cancelled integer;
begin
  insert into public.daily_sales_summary as s
    (tenant_id, branch_id, day, invoices, invoiced, discount, tax, due, cancelled, cancelled_amount)
  values (p_tenant_id, p_branch_id, p_day, p_invoices, p_invoiced, p_discount, p_tax, p_due, p_cancelled,
          p_cancelled_amount)
  on conflict (tenant_id, branch_id, day) do update set
    invoices = s.invoices + excluded.invoices,
    invoiced = s.invoiced + excluded.invoiced,
    discount = s.discount + excluded.discount,
    tax = s.tax + excluded.tax,
    due = s.due + excluded.due,
    cancelled = s.cancelled + excluded.cancelled,
    cancelled_amount = s.cancelled_amount + excluded.cancelled_amount
  returning s.invoices, s.cancelled into v_invoices, v_cancelled;

  if v_invoices = 0 and v_cancelled = 0 then
    delete from public.daily_sales_summary s
    where s.tenant_id = p_tenant_id and s.branch_id = p_branch_id and s.day = p_day;
  end if;
end;
$$;

create or replace function app_private.add_daily_payments(
  p_tenant_id uuid, p_branch_id uuid, p_day date, p_method text, p_payments integer, p_amount numeric
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_payments integer;
begin
  insert into public.daily_payment_summary as s (tenant_id, branch_id, day, method, payments, amount)
  values (p_tenant_id, p_branch_id, p_day, p_method, p_payments, p_amount)
  on conflict (tenant_id, branch_id, day, method) do update set
    payments = s.payments + excluded.payments,
    amount = s.amount + excluded.amount
  returning s.payments into v_payments;

  if v_payments = 0 then
    delete from public.daily_payment_summary s
    where s.tenant_id = p_tenant_id and s.branch_id = p_branch_id and s.day = p_day and s.method = p_method;
  end if;
end;
$$;

create or replace function app_private.add_daily_appointments(
  p_tenant_id uuid, p_branch_id uuid, p_day date, p_booked integer, p_completed integer, p_cancelled integer,
  p_no_shows integer, p_online integer
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_booked    integer;
  v_cancelled integer;
begin
  insert into public.daily_appointment_summary as s
    (tenant_id, branch_id, day, booked, completed, cancelled, no_shows, online)
  values (p_tenant_id, p_branch_id, p_day, p_booked, p_completed, p_cancelled, p_no_shows, p_online)
  on conflict (tenant_id, branch_id, day) do update set
    booked = s.booked + excluded.booked,
    completed = s.completed + excluded.completed,
    cancelled = s.cancelled + excluded.cancelled,
    no_shows = s.no_shows + excluded.no_shows,
    online = s.online + excluded.online
  returning s.booked, s.cancelled into v_booked, v_cancelled;

  if v_booked = 0 and v_cancelled = 0 then
    delete from public.daily_appointment_summary s
    where s.tenant_id = p_tenant_id and s.branch_id = p_branch_id and s.day = p_day;
  end if;
end;
$$;

create or replace function app_private.add_daily_customer(
  p_tenant_id uuid, p_branch_id uuid, p_day date, p_customer_id uuid, p_visits integer, p_invoices integer,
  p_spent numeric
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_visits   integer;
  v_invoices integer;
begin
  insert into public.daily_customer_summary as s (tenant_id, branch_id, day, customer_id, visits, invoices, spent)
  values (p_tenant_id, p_branch_id, p_day, p_customer_id, p_visits, p_invoices, p_spent)
  on conflict (tenant_id, branch_id, day, customer_id) do update set
    visits = s.visits + excluded.visits,
    invoices = s.invoices + excluded.invoices,
    spent = s.spent + excluded.spent
  returning s.visits, s.invoices into v_visits, v_invoices;

  if v_visits = 0 and v_invoices = 0 then
    delete from public.daily_customer_summary s
    where s.tenant_id = p_tenant_id and s.branch_id = p_branch_id and s.day = p_day
      and s.customer_id = p_customer_id;
  end if;
end;
$$;

revoke all on function app_private.add_daily_sales(uuid, uuid, date, integer, numeric, numeric, numeric, numeric,
                                                   integer, numeric) from public;
revoke all on function app_private.add_daily_payments(uuid, uuid, date, text, integer, numeric) from public;
revoke all on function app_private.add_daily_appointments(uuid, uuid, date, integer, integer, integer, integer,
                                                          integer) from public;
revoke all on function app_private.add_daily_customer(uuid, uuid, date, uuid, integer, integer, numeric) from public;

-- ── What a row counts for ────────────────────────────────────────────────────
-- p_sign 1 adds the row's figures, -1 takes them away.
create or replace function app_private.count_invoice(p_invoice public.invoices, p_sign integer)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_invoice.status = 'cancelled' then
    perform app_private.add_daily_sales(p_invoice.tenant_id, p_invoice.branch_id, p_invoice.invoice_date,
      0, 0, 0, 0, 0, p_sign, p_sign * p_invoice.grand_total);
    return;
  end if;
  perform app_private.add_daily_sales(p_invoice.tenant_id, p_invoice.branch_id, p_invoice.invoice_date,
    p_sign, p_sign * p_invoice.grand_total, p_sign * p_invoice.discount_total, p_sign * p_invoice.tax_total,
    p_sign * (p_invoice.grand_total - p_invoice.amount_paid), 0, 0);
  if p_invoice.customer_id is not null then
    perform app_private.add_daily_customer(p_invoice.tenant_id, p_invoice.branch_id, p_invoice.invoice_date,
      p_invoice.customer_id, 0, p_sign, p_sign * p_invoice.grand_total);
  end if;
end;
$$;

create or replace function app_private.count_payment(p_payment public.payments, p_sign integer)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_payment.status = 'completed' then
    perform app_private.add_daily_payments(p_payment.tenant_id, p_payment.branch_id, p_payment.received_on,
      p_payment.method, p_sign, p_sign * p_payment.amount);
  end if;
end;
$$;

create or replace function app_private.count_appointment(p_appointment public.appointments, p_sign integer)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_day       date := (p_appointment.start_at at time zone
                       app_private.branch_time_zone(p_appointment.tenant_id, p_appointment.branch_id))::date;
  v_cancelled boolean := p_appointment.status = 'cancelled';
begin
  perform app_private.add_daily_appointments(p_appointment.tenant_id, p_appointment.branch_id, v_day,
    case when v_cancelled then 0 else p_sign end,
    case when p_appointment.status = 'completed' then p_sign else 0 end,
    case when v_cancelled then p_sign else 0 end,
    case when p_appointment.status = 'no_show' then p_sign else 0 end,
    case when not v_cancelled and p_appointment.source = 'online' then p_sign else 0 end);
  if p_appointment.status = 'completed' then
    perform app_private.add_daily_customer(p_appointment.tenant_id, p_appointment.branch_id, v_day,
      p_appointment.customer_id, p_sign, 0, 0);
  end if;
end;
$$;

revoke all on function app_private.count_invoice(public.invoices, integer) from public;
revoke all on function app_private.count_payment(public.payments, integer) from public;
revoke all on function app_private.count_appointment(public.appointments, integer) from public;

-- ── Triggers ─────────────────────────────────────────────────────────────────
-- An update that changes none of what is counted is skipped. The new figures
-- go in before the old come out, so a row that stays on its day (an invoice
-- paid, say) is updated in place rather than removed and added back.
create or replace function app_private.daily_summaries_on_invoice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (old.tenant_id, old.branch_id, old.invoice_date, old.customer_id, old.status,
                           old.grand_total, old.discount_total, old.tax_total, old.amount_paid)
                          is not distinct from
                          (new.tenant_id, new.branch_id, new.invoice_date, new.customer_id, new.status,
                           new.grand_total, new.discount_total, new.tax_total, new.amount_paid) then
    return null;
  end if;
  if tg_op = 'DELETE' then
    perform app_private.lock_daily_summaries(old.tenant_id, false);
  else
    perform app_private.lock_daily_summaries(new.tenant_id, false);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform app_private.count_invoice(new, 1);
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    perform app_private.count_invoice(old, -1);
  end if;
  return null;
end;
$$;

create or replace function app_private.daily_summaries_on_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (old.tenant_id, old.branch_id, old.received_on, old.method, old.status, old.amount)
                          is not distinct from
                          (new.tenant_id, new.branch_id, new.received_on, new.method, new.status, new.amount) then
    return null;
  end if;
  if tg_op = 'DELETE' then
    perform app_private.lock_daily_summaries(old.tenant_id, false);
  else
    perform app_private.lock_daily_summaries(new.tenant_id, false);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform app_private.count_payment(new, 1);
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    perform app_private.count_payment(old, -1);
  end if;
  return null;
end;
$$;

create or replace function app_private.daily_summaries_on_appointment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (old.tenant_id, old.branch_id, old.customer_id, old.start_at, old.status, old.source)
                          is not distinct from
                          (new.tenant_id, new.branch_id, new.customer_id, new.start_at, new.status, new.source) then
    return null;
  end if;
  if tg_op = 'DELETE' then
    perform app_private.lock_daily_summaries(old.tenant_id, false);
  else
    perform app_private.lock_daily_summaries(new.tenant_id, false);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform app_private.count_appointment(new, 1);
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    perform app_private.count_appointment(old, -1);
  end if;
  return null;
end;
$$;

revoke all on function app_private.daily_summaries_on_invoice() from public;
revoke all on function app_private.daily_summaries_on_payment() from public;
revoke all on function app_private.daily_summaries_on_appointment() from public;

create trigger daily_summaries
  after insert or update or delete on public.invoices
  for each row execute function app_private.daily_summaries_on_invoice();
create trigger daily_summaries
  after insert or update or delete on public.payments
  for each row execute function app_private.daily_summaries_on_payment();
create trigger daily_summaries
  after insert or update or delete on public.appointments
  for each row execute function app_private.daily_summaries_on_appointment();

-- ── Rebuild ──────────────────────────────────────────────────────────────────
-- Counts a business's summaries again from the tables (p_branch_id: one
-- branch). Run for existing data, after a time zone change, or to repair.
create or replace function app_private.rebuild_daily_summaries(p_tenant_id uuid, p_branch_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.lock_daily_summaries(p_tenant_id, true);

  delete from public.daily_sales_summary s
  where s.tenant_id = p_tenant_id and (p_branch_id is null or s.branch_id = p_branch_id);
  insert into public.daily_sales_summary
    (tenant_id, branch_id, day, invoices, invoiced, discount, tax, due, cancelled, cancelled_amount)
  select i.tenant_id, i.branch_id, i.invoice_date,
         count(*) filter (where i.status <> 'cancelled'),
         coalesce(sum(i.grand_total) filter (where i.status <> 'cancelled'), 0),
         coalesce(sum(i.discount_total) filter (where i.status <> 'cancelled'), 0),
         coalesce(sum(i.tax_total) filter (where i.status <> 'cancelled'), 0),
         coalesce(sum(i.grand_total - i.amount_paid) filter (where i.status <> 'cancelled'), 0),
         count(*) filter (where i.status = 'cancelled'),
         coalesce(sum(i.grand_total) filter (where i.status = 'cancelled'), 0)
  from public.invoices i
  where i.tenant_id = p_tenant_id and (p_branch_id is null or i.branch_id = p_branch_id)
  group by i.tenant_id, i.branch_id, i.invoice_date;

  delete from public.daily_payment_summary s
  where s.tenant_id = p_tenant_id and (p_branch_id is null or s.branch_id = p_branch_id);
  insert into public.daily_payment_summary (tenant_id, branch_id, day, method, payments, amount)
  select p.tenant_id, p.branch_id, p.received_on, p.method, count(*), sum(p.amount)
  from public.payments p
  where p.tenant_id = p_tenant_id and (p_branch_id is null or p.branch_id = p_branch_id)
    and p.status = 'completed'
  group by p.tenant_id, p.branch_id, p.received_on, p.method;

  delete from public.daily_appointment_summary s
  where s.tenant_id = p_tenant_id and (p_branch_id is null or s.branch_id = p_branch_id);
  insert into public.daily_appointment_summary
    (tenant_id, branch_id, day, booked, completed, cancelled, no_shows, online)
  select a.tenant_id, a.branch_id, (a.start_at at time zone z.zone)::date,
         count(*) filter (where a.status <> 'cancelled'),
         count(*) filter (where a.status = 'completed'),
         count(*) filter (where a.status = 'cancelled'),
         count(*) filter (where a.status = 'no_show'),
         count(*) filter (where a.status <> 'cancelled' and a.source = 'online')
  from public.appointments a
  join (select b.id, app_private.branch_time_zone(b.tenant_id, b.id) as zone
        from public.tenant_branches b where b.tenant_id = p_tenant_id) z on z.id = a.branch_id
  where a.tenant_id = p_tenant_id and (p_branch_id is null or a.branch_id = p_branch_id)
  group by a.tenant_id, a.branch_id, (a.start_at at time zone z.zone)::date;

  delete from public.daily_customer_summary s
  where s.tenant_id = p_tenant_id and (p_branch_id is null or s.branch_id = p_branch_id);
  insert into public.daily_customer_summary (tenant_id, branch_id, day, customer_id, visits, invoices, spent)
  select x.tenant_id, x.branch_id, x.day, x.customer_id, sum(x.visits), sum(x.invoices), sum(x.spent)
  from (
    select a.tenant_id, a.branch_id, (a.start_at at time zone z.zone)::date as day, a.customer_id,
           1 as visits, 0 as invoices, 0::numeric as spent
    from public.appointments a
    join (select b.id, app_private.branch_time_zone(b.tenant_id, b.id) as zone
          from public.tenant_branches b where b.tenant_id = p_tenant_id) z on z.id = a.branch_id
    where a.tenant_id = p_tenant_id and (p_branch_id is null or a.branch_id = p_branch_id)
      and a.status = 'completed'
    union all
    select i.tenant_id, i.branch_id, i.invoice_date, i.customer_id, 0, 1, i.grand_total
    from public.invoices i
    where i.tenant_id = p_tenant_id and (p_branch_id is null or i.branch_id = p_branch_id)
      and i.status <> 'cancelled' and i.customer_id is not null
  ) x
  group by x.tenant_id, x.branch_id, x.day, x.customer_id;
end;
$$;

revoke all on function app_private.rebuild_daily_summaries(uuid, uuid) from public;

-- A time zone change moves appointments to other local days: count again.
create or replace function app_private.daily_summaries_on_time_zone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'tenant_branches' then
    perform app_private.rebuild_daily_summaries(new.tenant_id, new.id);
  else
    perform app_private.rebuild_daily_summaries(new.tenant_id);
  end if;
  return null;
end;
$$;

revoke all on function app_private.daily_summaries_on_time_zone() from public;

create trigger daily_summaries_time_zone
  after update of timezone on public.tenant_branches
  for each row when (old.timezone is distinct from new.timezone)
  execute function app_private.daily_summaries_on_time_zone();
create trigger daily_summaries_time_zone
  after update of timezone on public.tenant_settings
  for each row when (old.timezone is distinct from new.timezone)
  execute function app_private.daily_summaries_on_time_zone();

-- The data already there.
do $$
declare
  v_id uuid;
begin
  for v_id in select t.id from public.tenants t order by t.id loop
    perform app_private.rebuild_daily_summaries(v_id);
  end loop;
end;
$$;

-- ── Readers ──────────────────────────────────────────────────────────────────
-- Same signatures and results as 8.2 / 8.3; figures by day now come from the
-- summaries. Still read live: what is owed now and upcoming appointments
-- (both depend on the moment), and customers added.
create or replace function public.dashboard_summary(
  p_tenant_id uuid, p_from date, p_to date, p_branch_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_length       integer;
  v_prev_from    date;
  v_branches     uuid[];
  v_zone         text;
  v_sales        jsonb;
  v_appointments jsonb;
  v_customers    jsonb;
begin
  perform app_private.require_permission(p_tenant_id, 'reporting.report.view');
  if p_from is null or p_to is null then
    raise exception 'from, to: give both dates' using errcode = '22023';
  end if;
  if p_to < p_from then
    raise exception 'to: on or after from' using errcode = '22023';
  end if;
  v_length := p_to - p_from + 1;
  if v_length > 366 then
    raise exception 'to: at most 366 days from from' using errcode = '22023';
  end if;
  v_prev_from := p_from - v_length;

  select coalesce(array_agg(b.id), '{}') into v_branches
  from public.tenant_branches b
  where b.tenant_id = p_tenant_id
    and b.id in (select app_private.branch_ids_with_permission('reporting.report.view'))
    and (p_branch_id is null or b.id = p_branch_id);
  if p_branch_id is not null and cardinality(v_branches) = 0 then
    raise exception 'you may not see reports for that branch' using errcode = '42501';
  end if;

  -- ── Sales ──────────────────────────────────────────────────────────────────
  with inv as (
    select s.day, s.invoices, s.invoiced
    from public.daily_sales_summary s
    where s.tenant_id = p_tenant_id and s.branch_id = any (v_branches) and s.day between v_prev_from and p_to
  ),
  pay as (
    select s.day, s.amount
    from public.daily_payment_summary s
    where s.tenant_id = p_tenant_id and s.branch_id = any (v_branches) and s.day between v_prev_from and p_to
  ),
  inv_day as (select day, sum(invoiced) as amount from inv where day >= p_from group by day),
  pay_day as (select day, sum(amount) as amount from pay where day >= p_from group by day),
  due as (
    select coalesce(sum(i.grand_total - i.amount_paid), 0) as amount, count(*) as invoices
    from public.invoices i
    where i.tenant_id = p_tenant_id and i.branch_id = any (v_branches)
      and i.status in ('unpaid', 'partially_paid')
  )
  select jsonb_build_object(
    'invoiced', (select coalesce(sum(invoiced), 0) from inv where day >= p_from),
    'invoices', (select coalesce(sum(invoices), 0) from inv where day >= p_from),
    'collected', (select coalesce(sum(amount), 0) from pay where day >= p_from),
    'due', (select amount from due),
    'due_invoices', (select invoices from due),
    'previous', jsonb_build_object(
      'invoiced', (select coalesce(sum(invoiced), 0) from inv where day < p_from),
      'invoices', (select coalesce(sum(invoices), 0) from inv where day < p_from),
      'collected', (select coalesce(sum(amount), 0) from pay where day < p_from)),
    'days', (
      select jsonb_agg(jsonb_build_object(
               'date', d.day,
               'invoiced', coalesce(i.amount, 0),
               'collected', coalesce(p.amount, 0)) order by d.day)
      from (select g::date as day from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g) d
      left join inv_day i on i.day = d.day
      left join pay_day p on p.day = d.day))
  into v_sales;

  -- ── Appointments ───────────────────────────────────────────────────────────
  -- Upcoming: booked or confirmed, still ahead, starting in the period on the
  -- branch's clock (the first filter lets the (tenant, branch, start) index
  -- narrow the rows).
  with a as (
    select s.day, s.booked, s.completed, s.cancelled, s.no_shows
    from public.daily_appointment_summary s
    where s.tenant_id = p_tenant_id and s.branch_id = any (v_branches) and s.day between v_prev_from and p_to
  ),
  b as (
    select x.id, app_private.branch_time_zone(p_tenant_id, x.id) as zone
    from unnest(v_branches) as x (id)
  ),
  upcoming as (
    select count(*) as n
    from public.appointments ap
    join b on b.id = ap.branch_id
    where ap.tenant_id = p_tenant_id and ap.status in ('booked', 'confirmed') and ap.start_at > now()
      and ap.start_at < (p_to + 2)::timestamp at time zone 'UTC'
      and (ap.start_at at time zone b.zone)::date between p_from and p_to
  )
  select jsonb_build_object(
    'booked', (select coalesce(sum(booked), 0) from a where day >= p_from),
    'completed', (select coalesce(sum(completed), 0) from a where day >= p_from),
    'no_shows', (select coalesce(sum(no_shows), 0) from a where day >= p_from),
    'cancelled', (select coalesce(sum(cancelled), 0) from a where day >= p_from),
    'upcoming', (select n from upcoming),
    'previous', jsonb_build_object(
      'booked', (select coalesce(sum(booked), 0) from a where day < p_from),
      'completed', (select coalesce(sum(completed), 0) from a where day < p_from),
      'no_shows', (select coalesce(sum(no_shows), 0) from a where day < p_from),
      'cancelled', (select coalesce(sum(cancelled), 0) from a where day < p_from)))
  into v_appointments;

  -- ── Customers (the whole business) ─────────────────────────────────────────
  v_zone := app_private.branch_time_zone(p_tenant_id, null);
  select jsonb_build_object(
    'added', count(*) filter (where (c.created_at at time zone v_zone)::date between p_from and p_to),
    'previous', jsonb_build_object(
      'added', count(*) filter (
        where (c.created_at at time zone v_zone)::date between v_prev_from and p_from - 1)),
    'total', count(*))
  into v_customers
  from public.customers c
  where c.tenant_id = p_tenant_id and c.deleted_at is null;

  return jsonb_build_object(
    'from', p_from, 'to', p_to, 'previous_from', v_prev_from, 'previous_to', p_from - 1,
    'sales', v_sales, 'appointments', v_appointments, 'customers', v_customers);
end;
$$;

create or replace function public.report_sales(
  p_tenant_id uuid, p_from date, p_to date, p_branch_id uuid default null, p_interval text default 'day'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branches uuid[] := app_private.report_branches(p_tenant_id, p_from, p_to, p_branch_id);
  v_result   jsonb;
begin
  with inv as (
    select s.branch_id, app_private.report_period(s.day, p_interval) as period, s.invoices, s.invoiced,
           s.discount, s.tax, s.due, s.cancelled, s.cancelled_amount
    from public.daily_sales_summary s
    where s.tenant_id = p_tenant_id and s.branch_id = any (v_branches) and s.day between p_from and p_to
  ),
  pay as (
    select s.branch_id, app_private.report_period(s.day, p_interval) as period, s.method, s.payments, s.amount
    from public.daily_payment_summary s
    where s.tenant_id = p_tenant_id and s.branch_id = any (v_branches) and s.day between p_from and p_to
  ),
  inv_period as (
    select period, sum(invoices) as invoices, sum(invoiced) as invoiced, sum(discount) as discount,
           sum(tax) as tax
    from inv group by period
  ),
  pay_period as (select period, sum(amount) as collected from pay group by period),
  inv_branch as (
    select branch_id, sum(invoices) as invoices, sum(invoiced) as invoiced, sum(due) as due
    from inv group by branch_id
  ),
  pay_branch as (select branch_id, sum(amount) as collected from pay group by branch_id)
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'interval', p_interval,
    'periods', (
      select jsonb_agg(jsonb_build_object(
               'period', d.period,
               'invoices', coalesce(i.invoices, 0),
               'invoiced', coalesce(i.invoiced, 0),
               'discount', coalesce(i.discount, 0),
               'tax', coalesce(i.tax, 0),
               'collected', coalesce(p.collected, 0)) order by d.period)
      from app_private.report_periods(p_from, p_to, p_interval) as d (period)
      left join inv_period i on i.period = d.period
      left join pay_period p on p.period = d.period),
    'methods', coalesce((
      select jsonb_agg(jsonb_build_object('method', m.method, 'payments', m.payments, 'amount', m.amount)
                       order by m.amount desc, m.method)
      from (select method, sum(payments) as payments, sum(amount) as amount from pay group by method) m), '[]'),
    'branches', coalesce((
      select jsonb_agg(jsonb_build_object(
               'branch_id', b.id, 'name', b.name,
               'invoices', coalesce(i.invoices, 0), 'invoiced', coalesce(i.invoiced, 0),
               'collected', coalesce(p.collected, 0), 'due', coalesce(i.due, 0)) order by b.name, b.id)
      from public.tenant_branches b
      left join inv_branch i on i.branch_id = b.id
      left join pay_branch p on p.branch_id = b.id
      where b.tenant_id = p_tenant_id and b.id = any (v_branches)), '[]'),
    'totals', jsonb_build_object(
      'invoices', (select coalesce(sum(invoices), 0) from inv),
      'invoiced', (select coalesce(sum(invoiced), 0) from inv),
      'discount', (select coalesce(sum(discount), 0) from inv),
      'tax', (select coalesce(sum(tax), 0) from inv),
      'collected', (select coalesce(sum(amount), 0) from pay),
      'due', (select coalesce(sum(due), 0) from inv),
      'cancelled', (select coalesce(sum(cancelled), 0) from inv),
      'cancelled_amount', (select coalesce(sum(cancelled_amount), 0) from inv)))
  into v_result;
  return v_result;
end;
$$;

create or replace function public.report_appointments(
  p_tenant_id uuid, p_from date, p_to date, p_branch_id uuid default null, p_interval text default 'day'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branches uuid[] := app_private.report_branches(p_tenant_id, p_from, p_to, p_branch_id);
  v_result   jsonb;
begin
  with a as (
    select s.branch_id, app_private.report_period(s.day, p_interval) as period, s.booked, s.completed,
           s.cancelled, s.no_shows, s.online
    from public.daily_appointment_summary s
    where s.tenant_id = p_tenant_id and s.branch_id = any (v_branches) and s.day between p_from and p_to
  ),
  counts as (
    select grouping(period) as by_branch, period, branch_id,
           sum(booked) as booked, sum(completed) as completed, sum(cancelled) as cancelled,
           sum(no_shows) as no_shows, sum(online) as online
    from a
    group by grouping sets ((period), (branch_id))
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'interval', p_interval,
    'periods', (
      select jsonb_agg(jsonb_build_object(
               'period', d.period,
               'booked', coalesce(c.booked, 0), 'completed', coalesce(c.completed, 0),
               'cancelled', coalesce(c.cancelled, 0), 'no_shows', coalesce(c.no_shows, 0),
               'online', coalesce(c.online, 0)) order by d.period)
      from app_private.report_periods(p_from, p_to, p_interval) as d (period)
      left join counts c on c.by_branch = 0 and c.period = d.period),
    'branches', coalesce((
      select jsonb_agg(jsonb_build_object(
               'branch_id', b.id, 'name', b.name,
               'booked', coalesce(c.booked, 0), 'completed', coalesce(c.completed, 0),
               'cancelled', coalesce(c.cancelled, 0), 'no_shows', coalesce(c.no_shows, 0),
               'online', coalesce(c.online, 0)) order by b.name, b.id)
      from public.tenant_branches b
      left join counts c on c.by_branch = 1 and c.branch_id = b.id
      where b.tenant_id = p_tenant_id and b.id = any (v_branches)), '[]'),
    'totals', (
      select jsonb_build_object(
               'booked', coalesce(sum(booked), 0),
               'completed', coalesce(sum(completed), 0),
               'cancelled', coalesce(sum(cancelled), 0),
               'no_shows', coalesce(sum(no_shows), 0),
               'online', coalesce(sum(online), 0))
      from a))
  into v_result;
  return v_result;
end;
$$;

-- New: no visit or invoice at these branches before the period; returning:
-- one before (a look-up per customer on the customer index).
create or replace function public.report_customers(
  p_tenant_id uuid, p_from date, p_to date, p_branch_id uuid default null, p_limit integer default 20
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branches uuid[] := app_private.report_branches(p_tenant_id, p_from, p_to, p_branch_id);
  v_limit    integer := least(greatest(coalesce(p_limit, 20), 1), 5000);
  v_zone     text := app_private.branch_time_zone(p_tenant_id, null);
  v_result   jsonb;
begin
  perform app_private.require_permission(p_tenant_id, 'core.customer.view');

  with visiting as (
    select s.customer_id, sum(s.visits) as visits, sum(s.invoices) as invoices, sum(s.spent) as spent,
           max(s.day) as last_day,
           exists (
             select 1 from public.daily_customer_summary h
             where h.tenant_id = p_tenant_id and h.customer_id = s.customer_id
               and h.branch_id = any (v_branches) and h.day < p_from
           ) as came_before
    from public.daily_customer_summary s
    where s.tenant_id = p_tenant_id and s.branch_id = any (v_branches) and s.day between p_from and p_to
    group by s.customer_id
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'summary', jsonb_build_object(
      'added', (select count(*) from public.customers c
                where c.tenant_id = p_tenant_id and c.deleted_at is null
                  and (c.created_at at time zone v_zone)::date between p_from and p_to),
      'visiting', (select count(*) from visiting),
      'new', (select count(*) from visiting where not came_before),
      'returning', (select count(*) from visiting where came_before)),
    'top', coalesce((
      select jsonb_agg(jsonb_build_object(
               'customer_id', t.customer_id, 'name', t.full_name, 'phone', t.phone_e164,
               'visits', t.visits, 'invoices', t.invoices, 'spent', t.spent, 'last_at', t.last_day)
             order by t.n)
      from (
        select v.customer_id, c.full_name, c.phone_e164, v.visits, v.invoices, v.spent, v.last_day,
               row_number() over (order by v.spent desc, v.visits desc, c.full_name, v.customer_id) as n
        from visiting v
        join public.customers c on c.tenant_id = p_tenant_id and c.id = v.customer_id and c.deleted_at is null
      ) t
      where t.n <= v_limit), '[]'))
  into v_result;
  return v_result;
end;
$$;
