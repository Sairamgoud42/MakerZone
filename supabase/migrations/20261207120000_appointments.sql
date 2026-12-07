-- Task 7.6: appointments and create_appointment (FR-APT-08, FR-APT-09, FR-APT-10).
--
-- An appointment is one to ten services for a customer at a branch, one
-- after another. Each service is a line (appointment_services) with its
-- staff member, the room or machine it takes (when the service needs one at
-- that branch), its times and its blocked time: [start − buffer before,
-- end + buffer after).
--
-- Double booking is refused by the database: exclusion constraints on the
-- lines keep the blocked time of a staff member, and of a resource, from
-- overlapping while the appointment is active. Two people booking the same
-- time at once: one succeeds, the other gets an exclusion violation.
--
-- create_appointment never trusts the client's word that a time is free: it
-- checks every line with the slot engine's rules (who performs the service
-- at the branch, their free time, what is already booked, rooms), and the
-- slot engine now takes booked time into account. The same idempotency key
-- returns the appointment it already made.
--
-- Status changes (7.8) keep the lines' is_active in step with the
-- appointment (trigger appointment_services_follow_status).

-- ── public.appointments ────────────────────────────────────────────────────
create table public.appointments (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete restrict,
  branch_id          uuid not null,
  customer_id        uuid not null,
  -- The first line's staff member (lists, calendar).
  primary_staff_id   uuid not null,
  -- From the first line's start to the last line's end (buffers not included).
  start_at           timestamptz not null,
  end_at             timestamptz not null,
  status             text not null default 'booked',
  source             text not null default 'staff',
  notes              text,
  -- The booking rules in force when it was booked; null: the built-in ones.
  booking_policy_id  uuid,
  reschedule_count   integer not null default 0,
  cancelled_reason   text,
  version            integer not null default 1,
  idempotency_key    text,
  created_at         timestamptz not null default now(),
  created_by         uuid references auth.users (id) on delete set null,
  updated_at         timestamptz not null default now(),
  updated_by         uuid references auth.users (id) on delete set null,

  constraint appointments_tenant_id_id_key unique (tenant_id, id),
  constraint appointments_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete restrict,
  constraint appointments_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete restrict,
  constraint appointments_primary_staff_fkey foreign key (tenant_id, primary_staff_id)
    references public.staff (tenant_id, id) on delete restrict,
  constraint appointments_booking_policy_fkey foreign key (tenant_id, booking_policy_id)
    references public.booking_policies (tenant_id, id) on delete restrict,
  constraint appointments_times check (end_at > start_at),
  constraint appointments_status check (
    status in ('booked', 'confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show')
  ),
  constraint appointments_source check (source in ('staff', 'online')),
  constraint appointments_notes_length check (notes is null or char_length(notes) between 1 and 1000),
  constraint appointments_cancelled_reason_length
    check (cancelled_reason is null or char_length(cancelled_reason) between 1 and 500),
  constraint appointments_reschedule_count_range check (reschedule_count >= 0),
  constraint appointments_version_range check (version >= 1),
  constraint appointments_idempotency_key_length
    check (idempotency_key is null or char_length(idempotency_key) between 1 and 100)
);

-- The calendar: a branch, by time.
create index appointments_branch_start_idx on public.appointments (tenant_id, branch_id, start_at);
-- A customer's visits.
create index appointments_customer_idx on public.appointments (tenant_id, customer_id, start_at);
create unique index appointments_idempotency_key on public.appointments (tenant_id, idempotency_key)
  where idempotency_key is not null;

create trigger set_updated_at before update on public.appointments
  for each row execute function app_private.set_updated_at();

comment on table public.appointments is
  'Bookings (FR-APT-10): a customer at a branch, one or more services (appointment_services). Never deleted.';

-- ── public.appointment_services ────────────────────────────────────────────
create table public.appointment_services (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete restrict,
  appointment_id     uuid not null,
  position           smallint not null,
  service_id         uuid not null,
  staff_id           uuid not null,
  -- The room or machine it takes; null when the service needs none there.
  resource_id        uuid,
  start_at           timestamptz not null,
  end_at             timestamptz not null,
  buffer_before_min  integer not null default 0,
  buffer_after_min   integer not null default 0,
  -- [start_at − buffer_before_min, end_at + buffer_after_min), kept by a trigger.
  blocked_start      timestamptz not null,
  blocked_end        timestamptz not null,
  price              numeric(12, 2) not null,
  -- False while the appointment is cancelled or a no-show: the time is free.
  is_active          boolean not null default true,
  created_at         timestamptz not null default now(),

  constraint appointment_services_tenant_id_id_key unique (tenant_id, id),
  constraint appointment_services_position_key unique (tenant_id, appointment_id, position),
  constraint appointment_services_appointment_fkey foreign key (tenant_id, appointment_id)
    references public.appointments (tenant_id, id) on delete cascade,
  constraint appointment_services_service_fkey foreign key (tenant_id, service_id)
    references public.services (tenant_id, id) on delete restrict,
  constraint appointment_services_staff_fkey foreign key (tenant_id, staff_id)
    references public.staff (tenant_id, id) on delete restrict,
  constraint appointment_services_resource_fkey foreign key (tenant_id, resource_id)
    references public.resources (tenant_id, id) on delete restrict,
  constraint appointment_services_position_range check (position between 1 and 10),
  constraint appointment_services_times check (end_at > start_at),
  constraint appointment_services_buffers_range
    check (buffer_before_min between 0 and 240 and buffer_after_min between 0 and 240),
  constraint appointment_services_blocked check (blocked_start <= start_at and blocked_end >= end_at),
  constraint appointment_services_price_range check (price between 0 and 10000000),
  -- One booking at a time per staff member, buffers included, whatever the branch.
  constraint appointment_services_staff_no_overlap exclude using gist (
    tenant_id with =, staff_id with =, tstzrange(blocked_start, blocked_end) with &&
  ) where (is_active),
  -- And per room or machine.
  constraint appointment_services_resource_no_overlap exclude using gist (
    tenant_id with =, resource_id with =, tstzrange(blocked_start, blocked_end) with &&
  ) where (is_active and resource_id is not null)
);

-- A staff member's appointments, by time (FR-APT-18).
create index appointment_services_staff_idx on public.appointment_services (tenant_id, staff_id, start_at);

comment on table public.appointment_services is
  'The services of an appointment, one line each, with staff, resource and blocked time (FR-APT-09).';

-- Blocked time from the times and buffers.
create or replace function app_private.set_blocked_time()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.blocked_start := new.start_at - make_interval(mins => new.buffer_before_min);
  new.blocked_end := new.end_at + make_interval(mins => new.buffer_after_min);
  return new;
end;
$$;

revoke all on function app_private.set_blocked_time() from public;

create trigger set_blocked_time before insert or update on public.appointment_services
  for each row execute function app_private.set_blocked_time();

-- The lines are active while the appointment is: cancelled and no-show free the time.
create or replace function app_private.appointment_lines_follow_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.appointment_services
  set is_active = new.status not in ('cancelled', 'no_show')
  where tenant_id = new.tenant_id and appointment_id = new.id
    and is_active is distinct from (new.status not in ('cancelled', 'no_show'));
  return null;
end;
$$;

revoke all on function app_private.appointment_lines_follow_status() from public;

create trigger appointment_services_follow_status
  after update of status on public.appointments
  for each row when (old.status is distinct from new.status)
  execute function app_private.appointment_lines_follow_status();

-- ── Access ─────────────────────────────────────────────────────────────────
-- Read with appointments.appointment.view in the appointment's branch;
-- written only by the functions.
alter table public.appointments enable row level security;
alter table public.appointment_services enable row level security;

revoke all on public.appointments, public.appointment_services from authenticated, anon;
grant select on public.appointments, public.appointment_services to authenticated;
grant select, insert, update, delete on public.appointments, public.appointment_services to service_role;

create policy appointments_select_permitted on public.appointments
  for select to authenticated
  using (
    tenant_id in (select app_private.tenant_ids_with_permission('appointments.appointment.view'))
    and branch_id in (select app_private.branch_ids_with_permission('appointments.appointment.view'))
  );
-- A line is visible with its appointment.
create policy appointment_services_select_with_appointment on public.appointment_services
  for select to authenticated
  using (exists (
    select 1 from public.appointments a
    where a.tenant_id = appointment_services.tenant_id and a.id = appointment_services.appointment_id
  ));

-- ── The slot engine's parts, shared with booking ───────────────────────────
-- Booked time (blocked ranges of active lines) overlapping p_range. These
-- replace the 7.5 placeholders.
create or replace function app_private.staff_booked_time(p_tenant_id uuid, p_staff_id uuid, p_range tstzrange)
returns tstzmultirange
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(range_agg(tstzrange(s.blocked_start, s.blocked_end)), '{}'::tstzmultirange)
  from public.appointment_services s
  where s.tenant_id = p_tenant_id and s.staff_id = p_staff_id and s.is_active
    and tstzrange(s.blocked_start, s.blocked_end) && p_range
$$;

create or replace function app_private.resource_booked_time(p_tenant_id uuid, p_resource_id uuid,
                                                            p_range tstzrange)
returns tstzmultirange
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(range_agg(tstzrange(s.blocked_start, s.blocked_end)), '{}'::tstzmultirange)
  from public.appointment_services s
  where s.tenant_id = p_tenant_id and s.resource_id = p_resource_id and s.is_active
    and tstzrange(s.blocked_start, s.blocked_end) && p_range
$$;

-- Who can take a service at a branch (one of them, or anyone): active,
-- bookable, working there and performing it; with their length and price
-- (theirs, else the branch's, else the service's).
create or replace function app_private.bookable_staff(p_tenant_id uuid, p_branch_id uuid, p_service_id uuid,
                                                      p_staff_id uuid)
returns table (staff_id uuid, display_name text, duration_min integer, price numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.display_name, coalesce(ss.duration_override, v.duration_min),
         coalesce(ss.price_override, sb.price_override, v.price)
  from public.staff s
  join public.staff_services ss on ss.tenant_id = s.tenant_id and ss.staff_id = s.id and ss.service_id = p_service_id
  join public.staff_branches br on br.tenant_id = s.tenant_id and br.staff_id = s.id and br.branch_id = p_branch_id
  join public.services v on v.tenant_id = s.tenant_id and v.id = p_service_id
  left join public.service_branches sb
    on sb.tenant_id = s.tenant_id and sb.service_id = p_service_id and sb.branch_id = p_branch_id
  where s.tenant_id = p_tenant_id and s.is_active and s.is_bookable
    and (p_staff_id is null or s.id = p_staff_id)
$$;

-- A staff member's open time at a branch on a local date, as instants: free
-- time less what is booked (anywhere).
create or replace function app_private.staff_open_time(p_tenant_id uuid, p_staff_id uuid, p_branch_id uuid,
                                                       p_date date, p_time_zone text)
returns tstzmultirange
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.ranges_in_zone(app_private.staff_free_time(p_tenant_id, p_staff_id, p_branch_id, p_date),
                                    p_time_zone)
         - app_private.staff_booked_time(p_tenant_id, p_staff_id,
             tstzrange(p_date::timestamp at time zone p_time_zone, (p_date + 1)::timestamp at time zone p_time_zone))
$$;

-- Does the service need a room or machine at the branch? (Any linked there
-- and not removed, in use or not.)
create or replace function app_private.service_needs_resource(p_tenant_id uuid, p_branch_id uuid,
                                                              p_service_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.service_resources sr
    join public.resources r on r.tenant_id = sr.tenant_id and r.id = sr.resource_id
    where sr.tenant_id = p_tenant_id and sr.service_id = p_service_id and r.branch_id = p_branch_id
      and r.deleted_at is null
  )
$$;

-- The first of the service's resources at the branch (by name) in use and
-- free for the whole blocked time, or null.
create or replace function app_private.free_resource(p_tenant_id uuid, p_branch_id uuid, p_service_id uuid,
                                                     p_blocked tstzrange)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select r.id
  from public.service_resources sr
  join public.resources r on r.tenant_id = sr.tenant_id and r.id = sr.resource_id
  where sr.tenant_id = p_tenant_id and sr.service_id = p_service_id and r.branch_id = p_branch_id
    and r.is_active and r.deleted_at is null
    and isempty(app_private.resource_booked_time(p_tenant_id, r.id, p_blocked))
  order by r.name, r.id
  limit 1
$$;

revoke all on function app_private.bookable_staff(uuid, uuid, uuid, uuid) from public;
revoke all on function app_private.staff_open_time(uuid, uuid, uuid, date, text) from public;
revoke all on function app_private.service_needs_resource(uuid, uuid, uuid) from public;
revoke all on function app_private.free_resource(uuid, uuid, uuid, tstzrange) from public;

-- ── The slot engine, on the shared parts ───────────────────────────────────
-- Same answers as in 7.5, now less booked time.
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
  v_needs_resource := app_private.service_needs_resource(p_tenant_id, p_branch_id, p_service_id);

  return query
  with free as (
    select b.staff_id as id, b.display_name, b.duration_min,
           app_private.staff_open_time(p_tenant_id, b.staff_id, p_branch_id, p_date, v_tz) as r
    from app_private.bookable_staff(p_tenant_id, p_branch_id, p_service_id, p_staff_id) b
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
           f.id as staff_id, f.display_name,
           tstzrange(gr.start_at - make_interval(mins => v_service.buffer_before_min),
                     gr.start_at + make_interval(mins => f.duration_min + v_service.buffer_after_min)) as blocked
    from free f
    cross join grid gr
    where (gr.start_at at time zone v_tz) = gr.local_start
      and gr.start_at >= v_earliest and gr.start_at <= v_latest
      and tstzrange(gr.start_at - make_interval(mins => v_service.buffer_before_min),
                    gr.start_at + make_interval(mins => f.duration_min + v_service.buffer_after_min)) <@ f.r
  ),
  placed as (
    select fi.start_at, fi.end_at, fi.local_start, fi.staff_id, fi.display_name,
           case when v_needs_resource
                then app_private.free_resource(p_tenant_id, p_branch_id, p_service_id, fi.blocked) end as resource
    from fits fi
  )
  select pl.start_at, pl.end_at, pl.local_start, pl.staff_id, pl.resource
  from placed pl
  where not v_needs_resource or pl.resource is not null
  order by pl.start_at, pl.display_name, pl.staff_id;
end;
$$;

-- ── create_appointment ─────────────────────────────────────────────────────
-- Places one line at p_start: the staff member asked for, or the first free
-- (by name) of those who can take it. Raises when nobody can.
create or replace function app_private.place_appointment_line(
  p_tenant_id uuid, p_branch_id uuid, p_service public.services, p_staff_id uuid, p_start timestamptz,
  p_time_zone text, p_label text)
returns public.appointment_services
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_line     public.appointment_services;
  v_staff    record;
  v_date     date := (p_start at time zone p_time_zone)::date;
  v_needs    boolean;
  v_blocked  tstzrange;
  v_resource uuid;
  v_anyone   boolean := false;
  v_problem  text;
begin
  if exists (
    select 1 from public.service_branches
    where tenant_id = p_tenant_id and service_id = p_service.id and branch_id = p_branch_id and not is_offered
  ) then
    raise exception '%: % is not offered at this branch', p_label, p_service.name using errcode = '22023';
  end if;
  v_needs := app_private.service_needs_resource(p_tenant_id, p_branch_id, p_service.id);

  for v_staff in
    select b.staff_id, b.duration_min, b.price
    from app_private.bookable_staff(p_tenant_id, p_branch_id, p_service.id, p_staff_id) b
    order by b.display_name, b.staff_id
  loop
    v_anyone := true;
    v_blocked := tstzrange(p_start - make_interval(mins => p_service.buffer_before_min),
                           p_start + make_interval(mins => v_staff.duration_min + p_service.buffer_after_min));
    if not (v_blocked <@ app_private.staff_open_time(p_tenant_id, v_staff.staff_id, p_branch_id, v_date,
                                                     p_time_zone)) then
      v_problem := coalesce(v_problem, 'staff');
      continue;
    end if;
    if v_needs then
      v_resource := app_private.free_resource(p_tenant_id, p_branch_id, p_service.id, v_blocked);
      if v_resource is null then
        v_problem := 'resource';
        continue;
      end if;
    end if;
    v_line.tenant_id := p_tenant_id;
    v_line.service_id := p_service.id;
    v_line.staff_id := v_staff.staff_id;
    v_line.resource_id := v_resource;
    v_line.start_at := p_start;
    v_line.end_at := p_start + make_interval(mins => v_staff.duration_min);
    v_line.buffer_before_min := p_service.buffer_before_min;
    v_line.buffer_after_min := p_service.buffer_after_min;
    v_line.blocked_start := lower(v_blocked);
    v_line.blocked_end := upper(v_blocked);
    v_line.price := v_staff.price;
    return v_line;
  end loop;

  if not v_anyone then
    if p_staff_id is null then
      raise exception '%: nobody performs % at this branch', p_label, p_service.name using errcode = '22023';
    end if;
    raise exception '%: that staff member does not take % at this branch', p_label, p_service.name
      using errcode = '22023';
  end if;
  if v_problem = 'resource' then
    raise exception '%: no room or equipment for % is free then', p_label, p_service.name using errcode = 'MZ022';
  end if;
  if p_staff_id is null then
    raise exception '%: nobody is free for % then', p_label, p_service.name using errcode = 'MZ022';
  end if;
  raise exception '%: % is not free then', p_label,
    (select s.display_name from public.staff s where s.tenant_id = p_tenant_id and s.id = p_staff_id)
    using errcode = 'MZ022';
end;
$$;

revoke all on function app_private.place_appointment_line(uuid, uuid, public.services, uuid, timestamptz, text, text)
  from public;

-- p_appointment: { branch_id, customer_id, start_at (an instant with its
-- offset), services: [{ service_id, staff_id? }] (1–10, one after another:
-- each starts when the one before ends, buffers kept), notes?,
-- idempotency_key? }. Staff-side (source 'staff'): not in the past (5
-- minutes' grace), not more than two years ahead, any start time (not only
-- the grid). Needs appointments.appointment.create in the branch. Returns
-- the appointment id; a repeated idempotency_key returns the first one.
-- Raises MZ022 when a line's time isn't free, and the exclusion constraints
-- catch a booking made at the same moment.
create or replace function public.create_appointment(p_tenant_id uuid, p_appointment jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := (select auth.uid());
  v_key       text;
  v_existing  uuid;
  v_branch_id uuid;
  v_customer  uuid;
  v_start_raw text;
  v_start     timestamptz;
  v_items     jsonb;
  v_item      jsonb;
  v_ord       bigint;
  v_service   public.services;
  v_staff_id  uuid;
  v_notes     text;
  v_tz        text;
  v_policy    public.booking_policies;
  v_lines     public.appointment_services[] := '{}';
  v_line      public.appointment_services;
  v_at        timestamptz;
  v_id        uuid := gen_random_uuid();
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if p_appointment is null or jsonb_typeof(p_appointment) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_appointment,
    array['branch_id', 'customer_id', 'start_at', 'services', 'notes', 'idempotency_key']);
  v_branch_id := app_private.json_uuid(p_appointment -> 'branch_id');
  if v_branch_id is null then
    raise exception 'choose a branch' using errcode = '22023';
  end if;
  perform app_private.require_branch_permission(p_tenant_id, 'appointments.appointment.create', v_branch_id);
  perform app_private.require_active_tenant(p_tenant_id);

  -- A repeated request (double click, retry) gets the appointment it made.
  v_key := nullif(btrim(p_appointment ->> 'idempotency_key'), '');
  if v_key is not null then
    if char_length(v_key) > 100 then
      raise exception 'idempotency key: at most 100 characters' using errcode = '22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('appointment:' || p_tenant_id::text || ':' || v_key, 0));
    select a.id into v_existing from public.appointments a
    where a.tenant_id = p_tenant_id and a.idempotency_key = v_key;
    if found then
      return v_existing;
    end if;
  end if;

  if not exists (
    select 1 from public.tenant_branches where tenant_id = p_tenant_id and id = v_branch_id and is_active
  ) then
    raise exception 'branch not found' using errcode = 'P0002';
  end if;
  v_customer := app_private.json_uuid(p_appointment -> 'customer_id');
  if v_customer is null then
    raise exception 'choose a customer' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.customers where tenant_id = p_tenant_id and id = v_customer and deleted_at is null
  ) then
    raise exception 'choose a customer of this business' using errcode = '22023';
  end if;

  v_start_raw := case when jsonb_typeof(p_appointment -> 'start_at') = 'string' then p_appointment ->> 'start_at' end;
  if v_start_raw is null
     or v_start_raw !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}(:?\d{2})?)$' then
    raise exception 'start: give a date and time with its offset, e.g. 2027-01-04T10:00:00+05:30'
      using errcode = '22023';
  end if;
  begin
    v_start := v_start_raw::timestamptz;
  exception when others then
    raise exception 'start: give a date and time with its offset, e.g. 2027-01-04T10:00:00+05:30'
      using errcode = '22023';
  end;
  if v_start < now() - interval '5 minutes' then
    raise exception 'that time has passed' using errcode = '22023';
  end if;
  if v_start > now() + interval '2 years' then
    raise exception 'book at most two years ahead' using errcode = '22023';
  end if;

  v_items := p_appointment -> 'services';
  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'add a service' using errcode = '22023';
  end if;
  if jsonb_array_length(v_items) > 10 then
    raise exception 'at most 10 services in one appointment' using errcode = '22023';
  end if;
  if p_appointment ? 'notes' and jsonb_typeof(p_appointment -> 'notes') not in ('string', 'null') then
    raise exception 'notes: expected text' using errcode = '22023';
  end if;
  v_notes := nullif(btrim(p_appointment ->> 'notes'), '');
  if char_length(v_notes) > 1000 then
    raise exception 'notes: at most 1000 characters' using errcode = '22023';
  end if;

  v_tz := app_private.branch_time_zone(p_tenant_id, v_branch_id);
  v_policy := app_private.effective_booking_policy(p_tenant_id, v_branch_id);

  for v_item, v_ord in select t.e, t.o from jsonb_array_elements(v_items) with ordinality as t (e, o) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'service %: expected an object', v_ord using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_item, array['service_id', 'staff_id']);
    select * into v_service from public.services
    where tenant_id = p_tenant_id and id = app_private.json_uuid(v_item -> 'service_id') and deleted_at is null;
    if not found then
      raise exception 'service %: choose a service of this business', v_ord using errcode = '22023';
    end if;
    v_staff_id := app_private.json_uuid(v_item -> 'staff_id');
    if v_staff_id is null and jsonb_typeof(v_item -> 'staff_id') is distinct from 'null'
       and v_item ? 'staff_id' then
      raise exception 'service %: choose a staff member', v_ord using errcode = '22023';
    end if;
    -- One after another: the first at the start, each next one once the one
    -- before (and its buffer after) is over, after its own buffer before.
    v_at := case when v_ord = 1 then v_start
                 else (v_lines[v_ord - 1]).blocked_end + make_interval(mins => v_service.buffer_before_min) end;
    v_line := app_private.place_appointment_line(p_tenant_id, v_branch_id, v_service, v_staff_id, v_at, v_tz,
                                                 'service ' || v_ord);
    v_line.position := v_ord;
    v_lines := v_lines || v_line;
  end loop;

  insert into public.appointments (
    id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at, status, source, notes,
    booking_policy_id, idempotency_key, created_by, updated_by
  ) values (
    v_id, p_tenant_id, v_branch_id, v_customer, (v_lines[1]).staff_id, (v_lines[1]).start_at,
    (v_lines[cardinality(v_lines)]).end_at, 'booked', 'staff', v_notes, v_policy.id, v_key, v_user, v_user
  );
  insert into public.appointment_services (
    tenant_id, appointment_id, position, service_id, staff_id, resource_id, start_at, end_at,
    buffer_before_min, buffer_after_min, price
  )
  select p_tenant_id, v_id, l.position, l.service_id, l.staff_id, l.resource_id, l.start_at, l.end_at,
         l.buffer_before_min, l.buffer_after_min, l.price
  from unnest(v_lines) l;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'appointment.created', 'appointment', v_id::text,
    jsonb_build_object('branch_id', v_branch_id, 'customer_id', v_customer, 'start_at', (v_lines[1]).start_at,
                       'services', cardinality(v_lines)));
  return v_id;
end;
$$;

revoke all on function public.create_appointment(uuid, jsonb) from public, anon;
grant execute on function public.create_appointment(uuid, jsonb) to authenticated;
