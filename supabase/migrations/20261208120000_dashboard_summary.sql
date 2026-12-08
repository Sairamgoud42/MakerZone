-- Task 8.2: the business dashboard's figures (FR-RPT-01), with the Reports &
-- Analytics module.
--
-- public.dashboard_summary(tenant, from, to, branch?): sales, appointments and
-- customers for the business's dates from..to (at most 366 days), and the same
-- for the period of the same length just before, to compare with. Branch
-- figures cover the branches where the caller may see reports
-- (reporting.report.view); p_branch_id narrows them to one of those.
--
--   { from, to, previous_from, previous_to,
--     sales: { invoiced, invoices, collected, due, due_invoices,
--              previous: { invoiced, invoices, collected },
--              days: [{ date, invoiced, collected }] },
--     appointments: { booked, completed, no_shows, cancelled, upcoming,
--                     previous: { booked, completed, no_shows, cancelled } },
--     customers: { added, previous: { added }, total } }
--
-- invoiced / invoices: invoices not cancelled, by invoice date (the business's
--   date when issued). collected: payments not reversed, by the day received.
--   due / due_invoices: what is still owed on invoices not cancelled, now,
--   whatever their dates.
-- Appointments: by the day they start on their branch's clock. booked: all but
--   the cancelled; upcoming: booked or confirmed and still ahead.
-- Customers belong to the whole business, so they ignore the branch: added by
--   the day on the business's clock; total: all there are now.
-- Live figures from the tables; daily summary tables come later (Phase 8).

-- What is still owed, without reading every paid invoice.
create index invoices_due_idx on public.invoices (tenant_id, branch_id)
  where status in ('unpaid', 'partially_paid');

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
    select i.invoice_date as day, i.grand_total as amount
    from public.invoices i
    where i.tenant_id = p_tenant_id and i.branch_id = any (v_branches) and i.status <> 'cancelled'
      and i.invoice_date between v_prev_from and p_to
  ),
  pay as (
    select p.received_on as day, p.amount
    from public.payments p
    where p.tenant_id = p_tenant_id and p.branch_id = any (v_branches) and p.status = 'completed'
      and p.received_on between v_prev_from and p_to
  ),
  inv_day as (select day, sum(amount) as amount from inv where day >= p_from group by day),
  pay_day as (select day, sum(amount) as amount from pay where day >= p_from group by day),
  due as (
    select coalesce(sum(i.grand_total - i.amount_paid), 0) as amount, count(*) as invoices
    from public.invoices i
    where i.tenant_id = p_tenant_id and i.branch_id = any (v_branches)
      and i.status in ('unpaid', 'partially_paid')
  )
  select jsonb_build_object(
    'invoiced', (select coalesce(sum(amount), 0) from inv where day >= p_from),
    'invoices', (select count(*) from inv where day >= p_from),
    'collected', (select coalesce(sum(amount), 0) from pay where day >= p_from),
    'due', (select amount from due),
    'due_invoices', (select invoices from due),
    'previous', jsonb_build_object(
      'invoiced', (select coalesce(sum(amount), 0) from inv where day < p_from),
      'invoices', (select count(*) from inv where day < p_from),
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
  -- Each branch's local day; the first filter (a day either side, in UTC)
  -- lets the (tenant, branch, start) index narrow the rows.
  with b as (
    select x.id, app_private.branch_time_zone(p_tenant_id, x.id) as zone
    from unnest(v_branches) as x (id)
  ),
  a as (
    select (ap.start_at at time zone b.zone)::date as day, ap.status, ap.start_at
    from public.appointments ap
    join b on b.id = ap.branch_id
    where ap.tenant_id = p_tenant_id
      and ap.start_at >= (v_prev_from - 1)::timestamp at time zone 'UTC'
      and ap.start_at < (p_to + 2)::timestamp at time zone 'UTC'
  )
  select jsonb_build_object(
    'booked', count(*) filter (where a.day >= p_from and a.status <> 'cancelled'),
    'completed', count(*) filter (where a.day >= p_from and a.status = 'completed'),
    'no_shows', count(*) filter (where a.day >= p_from and a.status = 'no_show'),
    'cancelled', count(*) filter (where a.day >= p_from and a.status = 'cancelled'),
    'upcoming', count(*) filter (
      where a.day >= p_from and a.status in ('booked', 'confirmed') and a.start_at > now()),
    'previous', jsonb_build_object(
      'booked', count(*) filter (where a.day < p_from and a.status <> 'cancelled'),
      'completed', count(*) filter (where a.day < p_from and a.status = 'completed'),
      'no_shows', count(*) filter (where a.day < p_from and a.status = 'no_show'),
      'cancelled', count(*) filter (where a.day < p_from and a.status = 'cancelled')))
  into v_appointments
  from a
  where a.day between v_prev_from and p_to;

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

revoke all on function public.dashboard_summary(uuid, date, date, uuid) from public, anon;
grant execute on function public.dashboard_summary(uuid, date, date, uuid) to authenticated;
