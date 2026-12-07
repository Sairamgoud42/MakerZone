-- Task 7.5: the slot engine (FR-APT-07, FR-APT-08).
--
-- Free start times for a service at a branch on a local date, for one staff
-- member or anyone who performs it. A start time is free when the whole
-- blocked time [start − buffer before, end + buffer after) falls in the staff
-- member's free time and is not booked, and, if the service needs a room or
-- machine at that branch, one of them is free for it too.
--
-- Free time = working hours at the branch that weekday
--           − recurring and one-off breaks − approved leave − holidays.
-- Schedules are local wall-clock times; they are turned into instants with
-- the branch's time zone (its own, else the business's), so daylight saving
-- is handled by Postgres: start times that don't exist that day are skipped
-- and durations are real minutes.
--
-- Start times are on the booking rules' grid (slot_interval_min from local
-- midnight) and not in the past. Online (p_online): online-bookable services
-- only, within the lead time and window of the booking rules.
--
-- The 7.6 booking RPC checks a requested time with the same functions, so a
-- client-picked slot is never trusted.

-- ── Time zone ──────────────────────────────────────────────────────────────
create or replace function app_private.branch_time_zone(p_tenant_id uuid, p_branch_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select b.timezone from public.tenant_branches b where b.tenant_id = p_tenant_id and b.id = p_branch_id),
    (select s.timezone from public.tenant_settings s where s.tenant_id = p_tenant_id),
    'Asia/Kolkata')
$$;

revoke all on function app_private.branch_time_zone(uuid, uuid) from public;

-- Local wall-clock ranges → instants in a time zone.
create or replace function app_private.ranges_in_zone(p_ranges tsmultirange, p_time_zone text)
returns tstzmultirange
language sql
stable
set search_path = ''
as $$
  select coalesce(range_agg(tstzrange(lower(r) at time zone p_time_zone, upper(r) at time zone p_time_zone)),
                  '{}'::tstzmultirange)
  from unnest(p_ranges) r
$$;

revoke all on function app_private.ranges_in_zone(tsmultirange, text) from public;

-- ── Free time ──────────────────────────────────────────────────────────────
-- When a staff member works at a branch on a local date: their hours there
-- that weekday, less breaks, approved leave and the branch's holidays. Local
-- wall-clock time.
create or replace function app_private.staff_free_time(p_tenant_id uuid, p_staff_id uuid, p_branch_id uuid,
                                                       p_date date)
returns tsmultirange
language sql
stable
security definer
set search_path = ''
as $$
  with hours as (
    select coalesce(range_agg(tsrange(p_date + a.start_time, p_date + a.end_time)), '{}'::tsmultirange) as r
    from public.staff_availability a
    where a.tenant_id = p_tenant_id and a.staff_id = p_staff_id and a.branch_id = p_branch_id
      and a.weekday = extract(dow from p_date)::smallint
  ),
  blocked as (
    select coalesce(range_agg(x.r), '{}'::tsmultirange) as r
    from (
      select tsrange(p_date + b.start_time, p_date + b.end_time) as r
      from public.staff_breaks b
      where b.tenant_id = p_tenant_id and b.staff_id = p_staff_id
        and ((b.break_type = 'recurring' and b.weekday = extract(dow from p_date)::smallint)
             or (b.break_type = 'one_off' and b.break_date = p_date))
      union all
      select tsrange(l.start_at, l.end_at)
      from public.staff_leaves l
      where l.tenant_id = p_tenant_id and l.staff_id = p_staff_id and l.status = 'approved'
        and tsrange(l.start_at, l.end_at) && tsrange(p_date::timestamp, (p_date + 1)::timestamp)
      union all
      select case when h.is_full_day then tsrange(p_date::timestamp, (p_date + 1)::timestamp)
                  else tsrange(p_date + h.start_time, p_date + h.end_time) end
      from public.holidays h
      where h.tenant_id = p_tenant_id and h.holiday_date = p_date
        and (h.branch_id is null or h.branch_id = p_branch_id)
    ) x
  )
  select hours.r - blocked.r from hours, blocked
$$;

revoke all on function app_private.staff_free_time(uuid, uuid, uuid, date) from public;

-- Booked time (blocked ranges, buffers included) of a staff member / resource
-- overlapping p_range. Nothing is booked until appointments exist: 7.6
-- replaces these two with the real ones.
create or replace function app_private.staff_booked_time(p_tenant_id uuid, p_staff_id uuid, p_range tstzrange)
returns tstzmultirange
language sql
stable
security definer
set search_path = ''
as $$
  select '{}'::tstzmultirange
$$;

create or replace function app_private.resource_booked_time(p_tenant_id uuid, p_resource_id uuid,
                                                            p_range tstzrange)
returns tstzmultirange
language sql
stable
security definer
set search_path = ''
as $$
  select '{}'::tstzmultirange
$$;

revoke all on function app_private.staff_booked_time(uuid, uuid, tstzrange) from public;
revoke all on function app_private.resource_booked_time(uuid, uuid, tstzrange) from public;

-- ── Slots ──────────────────────────────────────────────────────────────────
-- The engine, with "now" passed in (tests pin it). No permission checks: the
-- callers (available_slots, the booking RPCs) do those.
create or replace function app_private.find_slots(
  p_tenant_id uuid, p_branch_id uuid, p_service_id uuid, p_date date, p_staff_id uuid, p_online boolean,
  p_now timestamptz)
returns table (start_at timestamptz, end_at timestamptz, local_start timestamp, staff_id uuid, resource_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_service        public.services;
  v_policy         public.booking_policies;
  v_tz             text;
  v_day            tstzrange;
  v_needs_resource boolean;
  v_earliest       timestamptz := p_now;
  v_latest         timestamptz := 'infinity';
begin
  if p_date is null then
    raise exception 'choose a date' using errcode = '22023';
  end if;
  select * into v_service from public.services
  where tenant_id = p_tenant_id and id = p_service_id and deleted_at is null;
  if not found then
    raise exception 'service not found' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.tenant_branches where tenant_id = p_tenant_id and id = p_branch_id and is_active
  ) then
    raise exception 'branch not found' using errcode = 'P0002';
  end if;
  -- Not offered at this branch, or not online: no slots.
  if exists (
    select 1 from public.service_branches
    where tenant_id = p_tenant_id and service_id = p_service_id and branch_id = p_branch_id and not is_offered
  ) or (p_online and not v_service.is_online_bookable) then
    return;
  end if;

  v_tz := app_private.branch_time_zone(p_tenant_id, p_branch_id);
  v_policy := app_private.effective_booking_policy(p_tenant_id, p_branch_id);
  if p_online then
    v_earliest := p_now + make_interval(mins => v_policy.min_advance_min);
    v_latest := p_now + make_interval(days => v_policy.max_advance_days);
  end if;
  v_day := tstzrange(p_date::timestamp at time zone v_tz, (p_date + 1)::timestamp at time zone v_tz);
  v_needs_resource := exists (
    select 1 from public.service_resources sr
    join public.resources r on r.tenant_id = sr.tenant_id and r.id = sr.resource_id
    where sr.tenant_id = p_tenant_id and sr.service_id = p_service_id and r.branch_id = p_branch_id
      and r.deleted_at is null
  );

  return query
  with staff as (
    select s.id, s.display_name, coalesce(ss.duration_override, v_service.duration_min) as duration_min
    from public.staff s
    join public.staff_services ss on ss.tenant_id = s.tenant_id and ss.staff_id = s.id and ss.service_id = p_service_id
    join public.staff_branches sb on sb.tenant_id = s.tenant_id and sb.staff_id = s.id and sb.branch_id = p_branch_id
    where s.tenant_id = p_tenant_id and s.is_active and s.is_bookable
      and (p_staff_id is null or s.id = p_staff_id)
  ),
  free as (
    select st.id, st.display_name, st.duration_min,
           app_private.ranges_in_zone(app_private.staff_free_time(p_tenant_id, st.id, p_branch_id, p_date), v_tz)
             - app_private.staff_booked_time(p_tenant_id, st.id, v_day) as r
    from staff st
  ),
  -- The grid from local midnight; times that don't exist that day (spring
  -- forward) don't come back to themselves and are dropped.
  grid as (
    select g as local_start, g at time zone v_tz as start_at
    from generate_series(p_date::timestamp, (p_date + 1)::timestamp - interval '1 second',
                         make_interval(mins => v_policy.slot_interval_min)) g
  ),
  fits as (
    select gr.start_at, gr.start_at + make_interval(mins => f.duration_min) as end_at, gr.local_start,
           f.id as staff_id, f.display_name, f.r as free,
           tstzrange(gr.start_at - make_interval(mins => v_service.buffer_before_min),
                     gr.start_at + make_interval(mins => f.duration_min + v_service.buffer_after_min)) as blocked
    from free f
    cross join grid gr
    where (gr.start_at at time zone v_tz) = gr.local_start
      and gr.start_at >= v_earliest and gr.start_at <= v_latest
      and not isempty(f.r)
  )
  select fi.start_at, fi.end_at, fi.local_start, fi.staff_id, res.id
  from fits fi
  left join lateral (
    select r.id
    from public.service_resources sr
    join public.resources r on r.tenant_id = sr.tenant_id and r.id = sr.resource_id
    where sr.tenant_id = p_tenant_id and sr.service_id = p_service_id and r.branch_id = p_branch_id
      and r.is_active and r.deleted_at is null
      and not (app_private.resource_booked_time(p_tenant_id, r.id, fi.blocked) && fi.blocked)
    order by r.name, r.id
    limit 1
  ) res on true
  where fi.blocked <@ fi.free
    and (not v_needs_resource or res.id is not null)
  order by fi.start_at, fi.display_name, fi.staff_id;
end;
$$;

revoke all on function app_private.find_slots(uuid, uuid, uuid, date, uuid, boolean, timestamptz) from public;

-- ── available_slots ────────────────────────────────────────────────────────
-- [{ start_at, end_at, local_start, staff_id, resource_id }] by start time:
-- instants, and the start as wall-clock time at the branch. p_staff_id null:
-- anyone who performs the service there (one entry each). p_online: as the
-- booking portal will see it. Needs appointments.appointment.view in the
-- branch.
create or replace function public.available_slots(
  p_tenant_id uuid, p_branch_id uuid, p_service_id uuid, p_date date, p_staff_id uuid default null,
  p_online boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.require_branch_permission(p_tenant_id, 'appointments.appointment.view', p_branch_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object('start_at', s.start_at, 'end_at', s.end_at, 'local_start', s.local_start,
                                        'staff_id', s.staff_id, 'resource_id', s.resource_id)
                     order by s.n)
    from app_private.find_slots(p_tenant_id, p_branch_id, p_service_id, p_date, p_staff_id,
                                coalesce(p_online, false), now())
         with ordinality as s (start_at, end_at, local_start, staff_id, resource_id, n)
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.available_slots(uuid, uuid, uuid, date, uuid, boolean) from public, anon;
grant execute on function public.available_slots(uuid, uuid, uuid, date, uuid, boolean) to authenticated;
