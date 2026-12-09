-- Task 8.3: reports (FR-RPT-02 – FR-RPT-06), with the Reports & Analytics module.
--
-- Five read-only functions, each for the business's dates p_from..p_to (at
-- most 366 days) over the branches where the caller may see reports
-- (reporting.report.view), or one of them (p_branch_id):
--   report_sales         invoiced, discounts, tax and collected by day or month;
--                        payments by method; each branch; totals
--   report_appointments  booked, completed, cancelled, no-shows and online
--                        bookings by day or month; each branch; totals
--   report_staff         per staff member: appointments, services done,
--                        no-shows, billed, booked and working hours
--   report_services      per service: booked, done, sold and billed
--   report_customers     added, visiting, new and returning customers, and
--                        the top customers by spend (also core.customer.view)
-- Invoices count by invoice date (not cancelled), payments by the day received
-- (not reversed), appointments by the day they start on their branch's clock.
-- record_report_export audits a download (reporting.report.export).

-- ── Shared ───────────────────────────────────────────────────────────────────
-- The caller's report branches for a period: reporting.report.view, a valid
-- range, and p_branch_id among those branches when given.
create or replace function app_private.report_branches(p_tenant_id uuid, p_from date, p_to date,
                                                       p_branch_id uuid)
returns uuid[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branches uuid[];
begin
  perform app_private.require_permission(p_tenant_id, 'reporting.report.view');
  if p_from is null or p_to is null then
    raise exception 'from, to: give both dates' using errcode = '22023';
  end if;
  if p_to < p_from then
    raise exception 'to: on or after from' using errcode = '22023';
  end if;
  if p_to - p_from + 1 > 366 then
    raise exception 'to: at most 366 days from from' using errcode = '22023';
  end if;
  select coalesce(array_agg(b.id), '{}') into v_branches
  from public.tenant_branches b
  where b.tenant_id = p_tenant_id
    and b.id in (select app_private.branch_ids_with_permission('reporting.report.view'))
    and (p_branch_id is null or b.id = p_branch_id);
  if p_branch_id is not null and cardinality(v_branches) = 0 then
    raise exception 'you may not see reports for that branch' using errcode = '42501';
  end if;
  return v_branches;
end;
$$;

revoke all on function app_private.report_branches(uuid, date, date, uuid) from public;

-- The first day of the day or month a date falls in.
create or replace function app_private.report_period(p_date date, p_interval text)
returns date
language sql
immutable
set search_path = ''
as $$
  select case when p_interval = 'month' then date_trunc('month', p_date)::date else p_date end
$$;

-- Every period from..to: each day, or the first of each month.
create or replace function app_private.report_periods(p_from date, p_to date, p_interval text)
returns setof date
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_interval is null or p_interval not in ('day', 'month') then
    raise exception 'interval: day or month' using errcode = '22023';
  end if;
  return query
    select g::date
    from generate_series(app_private.report_period(p_from, p_interval)::timestamp, p_to::timestamp,
                         case when p_interval = 'month' then interval '1 month' else interval '1 day' end) g;
end;
$$;

revoke all on function app_private.report_period(date, text) from public;
revoke all on function app_private.report_periods(date, date, text) from public;

-- Appointments starting on the business's days from..to in the branches, each
-- with its local day (its branch's clock). The first filter (a day either
-- side, in UTC) lets the (tenant, branch, start) index narrow the rows.
create or replace function app_private.report_appointments_in(p_tenant_id uuid, p_branches uuid[], p_from date,
                                                              p_to date)
returns table (id uuid, branch_id uuid, day date, status text, source text)
language sql
stable
security definer
set search_path = ''
as $$
  with b as (
    select x.id, app_private.branch_time_zone(p_tenant_id, x.id) as zone from unnest(p_branches) as x (id)
  )
  select a.id, a.branch_id, x.day, a.status, a.source
  from public.appointments a
  join b on b.id = a.branch_id
  cross join lateral (select (a.start_at at time zone b.zone)::date as day) x
  where a.tenant_id = p_tenant_id
    and a.start_at >= (p_from - 1)::timestamp at time zone 'UTC'
    and a.start_at < (p_to + 2)::timestamp at time zone 'UTC'
    and x.day between p_from and p_to
$$;

revoke all on function app_private.report_appointments_in(uuid, uuid[], date, date) from public;

-- ── Sales ────────────────────────────────────────────────────────────────────
-- { from, to, interval,
--   periods: [{ period, invoices, invoiced, discount, tax, collected }],
--   methods: [{ method, payments, amount }]   (most first)
--   branches: [{ branch_id, name, invoices, invoiced, collected, due }],
--   totals: { invoices, invoiced, discount, tax, collected, due, cancelled, cancelled_amount } }
-- due: still owed on the period's invoices; cancelled: the period's invoices cancelled since.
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
    select i.branch_id, app_private.report_period(i.invoice_date, p_interval) as period, i.status,
           i.grand_total, i.discount_total, i.tax_total, i.grand_total - i.amount_paid as due
    from public.invoices i
    where i.tenant_id = p_tenant_id and i.branch_id = any (v_branches)
      and i.invoice_date between p_from and p_to
  ),
  pay as (
    select p.branch_id, app_private.report_period(p.received_on, p_interval) as period, p.method, p.amount
    from public.payments p
    where p.tenant_id = p_tenant_id and p.branch_id = any (v_branches) and p.status = 'completed'
      and p.received_on between p_from and p_to
  ),
  inv_period as (
    select period, count(*) as invoices, sum(grand_total) as invoiced, sum(discount_total) as discount,
           sum(tax_total) as tax
    from inv where status <> 'cancelled' group by period
  ),
  pay_period as (select period, sum(amount) as collected from pay group by period),
  inv_branch as (
    select branch_id, count(*) as invoices, sum(grand_total) as invoiced, sum(due) as due
    from inv where status <> 'cancelled' group by branch_id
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
      from (select method, count(*) as payments, sum(amount) as amount from pay group by method) m), '[]'),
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
      'invoices', (select count(*) from inv where status <> 'cancelled'),
      'invoiced', (select coalesce(sum(grand_total), 0) from inv where status <> 'cancelled'),
      'discount', (select coalesce(sum(discount_total), 0) from inv where status <> 'cancelled'),
      'tax', (select coalesce(sum(tax_total), 0) from inv where status <> 'cancelled'),
      'collected', (select coalesce(sum(amount), 0) from pay),
      'due', (select coalesce(sum(due), 0) from inv where status <> 'cancelled'),
      'cancelled', (select count(*) from inv where status = 'cancelled'),
      'cancelled_amount', (select coalesce(sum(grand_total), 0) from inv where status = 'cancelled')))
  into v_result;
  return v_result;
end;
$$;

-- ── Appointments ─────────────────────────────────────────────────────────────
-- { from, to, interval,
--   periods: [{ period, booked, completed, cancelled, no_shows, online }],
--   branches: [{ branch_id, name, booked, completed, cancelled, no_shows, online }],
--   totals: { booked, completed, cancelled, no_shows, online } }
-- booked: all but the cancelled; online: booked through the booking page (not cancelled).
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
    select x.branch_id, app_private.report_period(x.day, p_interval) as period, x.status, x.source
    from app_private.report_appointments_in(p_tenant_id, v_branches, p_from, p_to) x
  ),
  counts as (
    select grouping(period) as by_branch, period, branch_id,
           count(*) filter (where status <> 'cancelled') as booked,
           count(*) filter (where status = 'completed') as completed,
           count(*) filter (where status = 'cancelled') as cancelled,
           count(*) filter (where status = 'no_show') as no_shows,
           count(*) filter (where status <> 'cancelled' and source = 'online') as online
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
               'booked', count(*) filter (where status <> 'cancelled'),
               'completed', count(*) filter (where status = 'completed'),
               'cancelled', count(*) filter (where status = 'cancelled'),
               'no_shows', count(*) filter (where status = 'no_show'),
               'online', count(*) filter (where status <> 'cancelled' and source = 'online'))
      from a))
  into v_result;
  return v_result;
end;
$$;

-- ── Staff ────────────────────────────────────────────────────────────────────
-- { from, to, rows: [{ staff_id, name, is_active, appointments, services, no_shows,
--   billed, booked_minutes, working_minutes }] }   (most billed first)
-- appointments: those they took part in (not cancelled); services: services
-- they did in completed appointments; no_shows: appointments of theirs the
-- customer missed; billed: invoice lines they did (not cancelled), tax in;
-- booked_minutes: their services' time in appointments neither cancelled nor
-- missed; working_minutes: their hours at the branches less breaks, approved
-- leave and holidays (booked / working is how busy they were). Staff with
-- nothing in the period are left out.
create or replace function public.report_staff(
  p_tenant_id uuid, p_from date, p_to date, p_branch_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branches uuid[] := app_private.report_branches(p_tenant_id, p_from, p_to, p_branch_id);
  v_rows     jsonb;
begin
  with lines as (
    select l.staff_id, a.id as appointment_id, a.status,
           extract(epoch from (l.end_at - l.start_at)) / 60 as minutes
    from app_private.report_appointments_in(p_tenant_id, v_branches, p_from, p_to) a
    join public.appointment_services l on l.tenant_id = p_tenant_id and l.appointment_id = a.id
  ),
  done as (
    select staff_id,
           count(distinct appointment_id) filter (where status <> 'cancelled') as appointments,
           count(*) filter (where status = 'completed') as services,
           count(distinct appointment_id) filter (where status = 'no_show') as no_shows,
           coalesce(sum(minutes) filter (where status not in ('cancelled', 'no_show')), 0) as booked_minutes
    from lines group by staff_id
  ),
  billed as (
    select it.staff_id, sum(it.line_total) as billed
    from public.invoice_items it
    join public.invoices i on i.tenant_id = it.tenant_id and i.id = it.invoice_id
    where it.tenant_id = p_tenant_id and it.staff_id is not null
      and i.branch_id = any (v_branches) and i.status <> 'cancelled' and i.invoice_date between p_from and p_to
    group by it.staff_id
  ),
  working as (
    select sb.staff_id, sum(m.minutes) as working_minutes
    from (select distinct sa.staff_id, sa.branch_id from public.staff_availability sa
          where sa.tenant_id = p_tenant_id and sa.branch_id = any (v_branches)) sb
    cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
    cross join lateral (
      select coalesce(sum(extract(epoch from (upper(r) - lower(r))) / 60), 0) as minutes
      from unnest(app_private.staff_free_time(p_tenant_id, sb.staff_id, sb.branch_id, d::date)) r
    ) m
    group by sb.staff_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'staff_id', s.id, 'name', s.display_name, 'is_active', s.is_active,
           'appointments', coalesce(d.appointments, 0), 'services', coalesce(d.services, 0),
           'no_shows', coalesce(d.no_shows, 0), 'billed', coalesce(b.billed, 0),
           'booked_minutes', round(coalesce(d.booked_minutes, 0)),
           'working_minutes', round(coalesce(w.working_minutes, 0)))
         order by coalesce(b.billed, 0) desc, coalesce(d.services, 0) desc, s.display_name, s.id), '[]')
  into v_rows
  from public.staff s
  left join done d on d.staff_id = s.id
  left join billed b on b.staff_id = s.id
  left join working w on w.staff_id = s.id
  where s.tenant_id = p_tenant_id
    and (d.staff_id is not null or b.staff_id is not null or coalesce(w.working_minutes, 0) > 0);

  return jsonb_build_object('from', p_from, 'to', p_to, 'rows', v_rows);
end;
$$;

-- ── Services ─────────────────────────────────────────────────────────────────
-- { from, to, rows: [{ service_id, name, booked, done, sold, billed }] }   (most billed first)
-- booked: in appointments not cancelled; done: in completed appointments;
-- sold / billed: quantity and amount (tax in) on invoices not cancelled.
-- Items typed in on an invoice (not from the catalogue) are one row with a
-- null service_id and name.
create or replace function public.report_services(
  p_tenant_id uuid, p_from date, p_to date, p_branch_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branches uuid[] := app_private.report_branches(p_tenant_id, p_from, p_to, p_branch_id);
  v_rows     jsonb;
begin
  with booked as (
    select l.service_id,
           count(*) filter (where a.status <> 'cancelled') as booked,
           count(*) filter (where a.status = 'completed') as done
    from app_private.report_appointments_in(p_tenant_id, v_branches, p_from, p_to) a
    join public.appointment_services l on l.tenant_id = p_tenant_id and l.appointment_id = a.id
    group by l.service_id
  ),
  sold as (
    select it.item_id as service_id, sum(it.qty) as sold, sum(it.line_total) as billed
    from public.invoice_items it
    join public.invoices i on i.tenant_id = it.tenant_id and i.id = it.invoice_id
    where it.tenant_id = p_tenant_id
      and i.branch_id = any (v_branches) and i.status <> 'cancelled' and i.invoice_date between p_from and p_to
    group by it.item_id
  ),
  combined as (
    select coalesce(b.service_id, s.service_id) as service_id,
           coalesce(b.booked, 0) as booked, coalesce(b.done, 0) as done,
           coalesce(s.sold, 0) as sold, coalesce(s.billed, 0) as billed
    from booked b
    full join sold s on s.service_id = b.service_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'service_id', c.service_id, 'name', sv.name,
           'booked', c.booked, 'done', c.done, 'sold', c.sold, 'billed', c.billed)
         order by c.billed desc, c.booked desc, sv.name nulls last, c.service_id), '[]')
  into v_rows
  from combined c
  left join public.services sv on sv.tenant_id = p_tenant_id and sv.id = c.service_id;

  return jsonb_build_object('from', p_from, 'to', p_to, 'rows', v_rows);
end;
$$;

-- ── Customers ────────────────────────────────────────────────────────────────
-- { from, to,
--   summary: { added, visiting, new, returning },
--   top: [{ customer_id, name, phone, visits, invoices, spent, last_at }] }
-- A visit is a completed appointment; a customer visits in the period with a
-- visit or an invoice (not cancelled) in it. new: their first at these
-- branches is in the period; returning: they had one before. added: new
-- records (the whole business, the business's clock). top: by spend in the
-- period, then visits (p_limit: 1–5000, 20). Needs core.customer.view too.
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

  with b as (
    select x.id, app_private.branch_time_zone(p_tenant_id, x.id) as zone from unnest(v_branches) as x (id)
  ),
  -- Everything up to the period's end: visits and invoices.
  activity as (
    select a.customer_id, (a.start_at at time zone b.zone)::date as day, 1 as visit, 0 as invoice,
           0::numeric as spent
    from public.appointments a
    join b on b.id = a.branch_id
    where a.tenant_id = p_tenant_id and a.status = 'completed'
      and a.start_at < (p_to + 2)::timestamp at time zone 'UTC'
    union all
    select i.customer_id, i.invoice_date, 0, 1, i.grand_total
    from public.invoices i
    where i.tenant_id = p_tenant_id and i.branch_id = any (v_branches) and i.status <> 'cancelled'
      and i.customer_id is not null and i.invoice_date <= p_to
  ),
  per_customer as (
    select customer_id,
           min(day) as first_day,
           coalesce(sum(visit) filter (where day between p_from and p_to), 0) as visits,
           coalesce(sum(invoice) filter (where day between p_from and p_to), 0) as invoices,
           coalesce(sum(spent) filter (where day between p_from and p_to), 0) as spent,
           max(day) filter (where day between p_from and p_to) as last_day
    from activity
    where day <= p_to
    group by customer_id
  ),
  visiting as (select * from per_customer where last_day is not null)
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'summary', jsonb_build_object(
      'added', (select count(*) from public.customers c
                where c.tenant_id = p_tenant_id and c.deleted_at is null
                  and (c.created_at at time zone v_zone)::date between p_from and p_to),
      'visiting', (select count(*) from visiting),
      'new', (select count(*) from visiting where first_day >= p_from),
      'returning', (select count(*) from visiting where first_day < p_from)),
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

-- ── Exports ──────────────────────────────────────────────────────────────────
-- A report downloaded as a file: reporting.report.export; audited (report.exported).
create or replace function public.record_report_export(
  p_tenant_id uuid, p_report text, p_format text, p_from date, p_to date, p_rows integer, p_branch_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.require_permission(p_tenant_id, 'reporting.report.export');
  if p_report is null or p_report not in ('sales', 'appointments', 'staff', 'services', 'customers') then
    raise exception 'report: unknown report' using errcode = '22023';
  end if;
  if p_format is null or p_format not in ('csv', 'xlsx') then
    raise exception 'format: csv or xlsx' using errcode = '22023';
  end if;
  perform app_private.report_branches(p_tenant_id, p_from, p_to, p_branch_id);
  perform app_private.record_audit(p_tenant_id, 'user', (select auth.uid()), 'report.exported', 'report',
    p_report, jsonb_build_object('format', p_format, 'from', p_from, 'to', p_to, 'branch_id', p_branch_id,
                                 'rows', p_rows));
end;
$$;

revoke all on function public.report_sales(uuid, date, date, uuid, text) from public, anon;
revoke all on function public.report_appointments(uuid, date, date, uuid, text) from public, anon;
revoke all on function public.report_staff(uuid, date, date, uuid) from public, anon;
revoke all on function public.report_services(uuid, date, date, uuid) from public, anon;
revoke all on function public.report_customers(uuid, date, date, uuid, integer) from public, anon;
revoke all on function public.record_report_export(uuid, text, text, date, date, integer, uuid) from public, anon;
grant execute on function public.report_sales(uuid, date, date, uuid, text) to authenticated;
grant execute on function public.report_appointments(uuid, date, date, uuid, text) to authenticated;
grant execute on function public.report_staff(uuid, date, date, uuid) to authenticated;
grant execute on function public.report_services(uuid, date, date, uuid) to authenticated;
grant execute on function public.report_customers(uuid, date, date, uuid, integer) to authenticated;
grant execute on function public.record_report_export(uuid, text, text, date, date, integer, uuid) to authenticated;
