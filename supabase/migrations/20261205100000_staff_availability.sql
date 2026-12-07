-- Task 7.2: when staff work (FR-APT-03 … FR-APT-06).
--
--   staff_availability  weekly working hours, per branch (weekday 0 = Sunday … 6 = Saturday)
--   staff_breaks        recurring (a weekday) or one-off (a date) breaks
--   staff_leaves        leave: requested → approved / rejected; requested / approved → cancelled
--   holidays            closed days, for the whole business or one branch, whole or part day
--
-- Every time here is local wall-clock time at the branch, like branch opening
-- hours: leave too is stored as timestamp without time zone, so "off on
-- 24 December" means that calendar day. The slot engine (7.5) applies the
-- branch's time zone to all of them alike.
--
-- Who changes what:
--   working hours, breaks   core.staff.update and every branch the person works at (as update_staff)
--   leave                   core.staff_leave.create (own scope: for yourself); approve / reject:
--                           core.staff_leave.approve, the person's branches, and not your own
--                           leave unless you have all branches; recorded by someone who could
--                           approve it, it is approved at once
--   holidays                appointments.booking_policy.manage in the branch (all branches for
--                           a business-wide holiday)

-- ── Helpers ────────────────────────────────────────────────────────────────

create type app_private.timerange as range (subtype = time);

comment on type app_private.timerange is 'Time-of-day range, for overlap constraints on working hours.';

-- "09:30" (24-hour) or null; 22023 otherwise.
create or replace function app_private.json_time(p_value jsonb, p_label text)
returns time
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p_value) <> 'string' or (p_value #>> '{}') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception '%: use 24-hour time, e.g. 09:30', p_label using errcode = '22023';
  end if;
  return (p_value #>> '{}')::time;
end;
$$;

revoke all on function app_private.json_time(jsonb, text) from public;

-- "2026-12-24" (years 2000–2100) or null; 22023 otherwise.
create or replace function app_private.json_date(p_value jsonb, p_label text)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_date date;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    begin
      v_date := (p_value #>> '{}')::date;
    exception when others then
      v_date := null;
    end;
  end if;
  if v_date is null or v_date not between date '2000-01-01' and date '2100-12-31' then
    raise exception '%: use a date like 2026-12-24', p_label using errcode = '22023';
  end if;
  return v_date;
end;
$$;

revoke all on function app_private.json_date(jsonb, text) from public;

-- Working hours point at (tenant, staff, branch): leaving a branch drops its hours.
alter table public.staff_branches
  add constraint staff_branches_tenant_staff_branch_key unique (tenant_id, staff_id, branch_id);

-- ── public.staff_availability ─────────────────────────────────────────────
create table public.staff_availability (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  staff_id    uuid not null,
  branch_id   uuid not null,
  weekday     smallint not null,
  start_time  time not null,
  end_time    time not null,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete set null,

  constraint staff_availability_tenant_id_key unique (tenant_id, id),
  constraint staff_availability_staff_branch_fkey foreign key (tenant_id, staff_id, branch_id)
    references public.staff_branches (tenant_id, staff_id, branch_id) on delete cascade,
  constraint staff_availability_weekday_range check (weekday between 0 and 6),
  constraint staff_availability_times check (start_time < end_time),
  -- One place at a time: no two shifts of a person overlap on a weekday, whatever the branch.
  constraint staff_availability_no_overlap exclude using gist (
    tenant_id with =, staff_id with =, weekday with =,
    app_private.timerange(start_time, end_time) with &&
  )
);

comment on table public.staff_availability is
  'Weekly working hours per staff member and branch (FR-APT-03). Local times; 0 = Sunday.';

-- ── public.staff_breaks ────────────────────────────────────────────────────
create table public.staff_breaks (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  staff_id    uuid not null,
  break_type  text not null,
  weekday     smallint,
  break_date  date,
  start_time  time not null,
  end_time    time not null,
  reason      text,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete set null,

  constraint staff_breaks_tenant_id_key unique (tenant_id, id),
  constraint staff_breaks_staff_fkey foreign key (tenant_id, staff_id)
    references public.staff (tenant_id, id) on delete cascade,
  constraint staff_breaks_type check (break_type in ('recurring', 'one_off')),
  constraint staff_breaks_shape check (
    (break_type = 'recurring' and weekday is not null and break_date is null)
    or (break_type = 'one_off' and break_date is not null and weekday is null)
  ),
  constraint staff_breaks_weekday_range check (weekday between 0 and 6),
  constraint staff_breaks_times check (start_time < end_time),
  constraint staff_breaks_reason_length check (reason is null or char_length(reason) between 1 and 200)
);

create index staff_breaks_staff_idx on public.staff_breaks (tenant_id, staff_id, break_date);

comment on table public.staff_breaks is
  'Breaks: recurring on a weekday (with the working hours) or one-off on a date (FR-APT-04).';

-- ── public.staff_leaves ────────────────────────────────────────────────────
create table public.staff_leaves (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id) on delete restrict,
  staff_id       uuid not null,
  -- Local wall-clock time; end exclusive (a whole day ends at the next midnight).
  start_at       timestamp not null,
  end_at         timestamp not null,
  leave_type     text not null,
  status         text not null default 'requested',
  note           text,
  decision_note  text,
  requested_by   uuid references auth.users (id) on delete set null,
  decided_by     uuid references auth.users (id) on delete set null,
  decided_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint staff_leaves_tenant_id_key unique (tenant_id, id),
  constraint staff_leaves_staff_fkey foreign key (tenant_id, staff_id)
    references public.staff (tenant_id, id) on delete cascade,
  constraint staff_leaves_times check (end_at > start_at),
  constraint staff_leaves_type check (leave_type in ('casual', 'sick', 'earned', 'unpaid', 'other')),
  constraint staff_leaves_status check (status in ('requested', 'approved', 'rejected', 'cancelled')),
  constraint staff_leaves_note_length check (note is null or char_length(note) between 1 and 500),
  constraint staff_leaves_decision_note_length
    check (decision_note is null or char_length(decision_note) between 1 and 500),
  -- No overlapping leave per person while it is requested or approved.
  constraint staff_leaves_no_overlap exclude using gist (
    tenant_id with =, staff_id with =, tsrange(start_at, end_at) with &&
  ) where (status in ('requested', 'approved'))
);

create index staff_leaves_status_idx on public.staff_leaves (tenant_id, status, start_at);

create trigger set_updated_at before update on public.staff_leaves
  for each row execute function app_private.set_updated_at();

comment on table public.staff_leaves is 'Staff leave with request / approval (FR-APT-05). Local times.';

-- ── public.holidays ────────────────────────────────────────────────────────
create table public.holidays (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id) on delete restrict,
  -- null: every branch.
  branch_id     uuid,
  holiday_date  date not null,
  name          text not null,
  is_full_day   boolean not null default true,
  -- Part day: closed from start_time to end_time.
  start_time    time,
  end_time      time,
  created_at    timestamptz not null default now(),
  created_by    uuid references auth.users (id) on delete set null,
  updated_at    timestamptz not null default now(),
  updated_by    uuid references auth.users (id) on delete set null,

  constraint holidays_tenant_id_key unique (tenant_id, id),
  constraint holidays_date_key unique nulls not distinct (tenant_id, branch_id, holiday_date),
  constraint holidays_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete cascade,
  constraint holidays_name_length check (char_length(name) between 1 and 100),
  constraint holidays_times check (
    (is_full_day and start_time is null and end_time is null)
    or (not is_full_day and start_time is not null and end_time is not null and start_time < end_time)
  )
);

create index holidays_date_idx on public.holidays (tenant_id, holiday_date);

create trigger set_updated_at before update on public.holidays
  for each row execute function app_private.set_updated_at();

comment on table public.holidays is
  'Closed days for the business or one branch, whole or part day (FR-APT-06). Local dates.';

-- ── RLS ────────────────────────────────────────────────────────────────────
-- Hours, breaks and holidays: every member (the calendar and booking need them).
-- Leave: who may see leave (core.staff_leave.view; own scope: your own).
create or replace function app_private.visible_leave_staff_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.id from public.staff s
  where s.tenant_id in (select app_private.tenant_ids_with_permission_all('core.staff_leave.view'))
  union
  select s.id from public.staff s
  where s.tenant_user_id in (select app_private.current_user_membership_ids())
    and s.tenant_id in (select app_private.tenant_ids_with_permission('core.staff_leave.view'))
$$;

revoke all on function app_private.visible_leave_staff_ids() from public;
grant execute on function app_private.visible_leave_staff_ids() to authenticated;

alter table public.staff_availability enable row level security;
alter table public.staff_breaks enable row level security;
alter table public.staff_leaves enable row level security;
alter table public.holidays enable row level security;

revoke all on public.staff_availability, public.staff_breaks, public.staff_leaves, public.holidays
  from authenticated, anon;
grant select on public.staff_availability, public.staff_breaks, public.staff_leaves, public.holidays
  to authenticated;
grant select, insert, update, delete
  on public.staff_availability, public.staff_breaks, public.staff_leaves, public.holidays
  to service_role;

create policy staff_availability_select_member on public.staff_availability
  for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));
create policy staff_breaks_select_member on public.staff_breaks
  for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));
create policy staff_leaves_select_visible on public.staff_leaves
  for select to authenticated
  using (staff_id in (select app_private.visible_leave_staff_ids()));
create policy holidays_select_member on public.holidays
  for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));

-- ── Staff scope ────────────────────────────────────────────────────────────
-- The caller's staff row (locked), after the membership, permission, active
-- business and branch-scope checks every schedule change needs.
create or replace function app_private.lock_staff_for_schedule(p_staff_id uuid)
returns public.staff
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff    public.staff%rowtype;
  v_branches uuid[];
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_staff from public.staff
  where id = p_staff_id and tenant_id in (select app_private.current_user_tenant_ids())
  for no key update;
  if not found then
    raise exception 'staff member not found' using errcode = 'P0002';
  end if;
  perform app_private.require_permission(v_staff.tenant_id, 'core.staff.update');
  perform app_private.require_active_tenant(v_staff.tenant_id);
  select coalesce(array_agg(branch_id), '{}') into v_branches
  from public.staff_branches where staff_id = p_staff_id;
  perform app_private.require_branch_scope(v_staff.tenant_id, v_branches);
  return v_staff;
end;
$$;

revoke all on function app_private.lock_staff_for_schedule(uuid) from public;

-- ── set_staff_schedule ─────────────────────────────────────────────────────
-- The weekly schedule, replaced as a whole:
--   p_hours  [{ weekday, branch_id, start_time, end_time }]  up to 4 shifts a day
--   p_breaks [{ weekday, start_time, end_time }]             recurring breaks, up to 4 a day
create or replace function public.set_staff_schedule(p_staff_id uuid, p_hours jsonb, p_breaks jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_staff    public.staff%rowtype;
  v_branches uuid[];
  v_item     jsonb;
  v_ord      bigint;
  v_label    text;
  v_start    time;
  v_end      time;
  v_branch   uuid;
  v_before   jsonb;
  v_after    jsonb;
begin
  v_staff := app_private.lock_staff_for_schedule(p_staff_id);
  select coalesce(array_agg(branch_id), '{}') into v_branches
  from public.staff_branches where staff_id = p_staff_id;

  if p_hours is null or jsonb_typeof(p_hours) <> 'array' then
    raise exception 'hours must be a list' using errcode = '22023';
  end if;
  if p_breaks is null or jsonb_typeof(p_breaks) <> 'array' then
    raise exception 'breaks must be a list' using errcode = '22023';
  end if;
  if not v_staff.is_active and jsonb_array_length(p_hours) + jsonb_array_length(p_breaks) > 0 then
    raise exception 'former staff can''t be given working hours' using errcode = '22023';
  end if;

  for v_item, v_ord in select t.e, t.o from jsonb_array_elements(p_hours) with ordinality as t (e, o) loop
    v_label := 'shift ' || v_ord;
    if jsonb_typeof(v_item) <> 'object' then
      raise exception '%: expected an object', v_label using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_item, array['weekday', 'branch_id', 'start_time', 'end_time']);
    if jsonb_typeof(v_item -> 'weekday') is distinct from 'number'
       or not app_private.json_whole_number_between(v_item -> 'weekday', 0, 6) then
      raise exception '%: choose a weekday', v_label using errcode = '22023';
    end if;
    v_branch := app_private.json_uuid(v_item -> 'branch_id');
    if v_branch is null or not (v_branch = any (v_branches)) then
      raise exception '%: choose a branch they work at', v_label using errcode = '22023';
    end if;
    v_start := app_private.json_time(v_item -> 'start_time', v_label || ' start');
    v_end := app_private.json_time(v_item -> 'end_time', v_label || ' end');
    if v_start is null or v_end is null then
      raise exception '%: give a start and an end time', v_label using errcode = '22023';
    end if;
    if v_start >= v_end then
      raise exception '%: end after it starts', v_label using errcode = '22023';
    end if;
  end loop;

  for v_item, v_ord in select t.e, t.o from jsonb_array_elements(p_breaks) with ordinality as t (e, o) loop
    v_label := 'break ' || v_ord;
    if jsonb_typeof(v_item) <> 'object' then
      raise exception '%: expected an object', v_label using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_item, array['weekday', 'start_time', 'end_time']);
    if jsonb_typeof(v_item -> 'weekday') is distinct from 'number'
       or not app_private.json_whole_number_between(v_item -> 'weekday', 0, 6) then
      raise exception '%: choose a weekday', v_label using errcode = '22023';
    end if;
    v_start := app_private.json_time(v_item -> 'start_time', v_label || ' start');
    v_end := app_private.json_time(v_item -> 'end_time', v_label || ' end');
    if v_start is null or v_end is null then
      raise exception '%: give a start and an end time', v_label using errcode = '22023';
    end if;
    if v_start >= v_end then
      raise exception '%: end after it starts', v_label using errcode = '22023';
    end if;
  end loop;

  -- Per weekday: at most 4 of each, and none overlapping another of its kind.
  with h as (
    select (e ->> 'weekday')::smallint as weekday, (e ->> 'start_time')::time as s,
           (e ->> 'end_time')::time as t, o
    from jsonb_array_elements(p_hours) with ordinality as x (e, o)
  )
  select min(b.o) into v_ord
  from h a join h b on a.weekday = b.weekday and a.o < b.o and a.s < b.t and b.s < a.t;
  if v_ord is not null then
    raise exception 'shift %: overlaps another shift that day', v_ord using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_hours) e group by e ->> 'weekday' having count(*) > 4
  ) then
    raise exception 'at most 4 shifts a day' using errcode = '22023';
  end if;
  with b as (
    select (e ->> 'weekday')::smallint as weekday, (e ->> 'start_time')::time as s,
           (e ->> 'end_time')::time as t, o
    from jsonb_array_elements(p_breaks) with ordinality as x (e, o)
  )
  select min(y.o) into v_ord
  from b x join b y on x.weekday = y.weekday and x.o < y.o and x.s < y.t and y.s < x.t;
  if v_ord is not null then
    raise exception 'break %: overlaps another break that day', v_ord using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_breaks) e group by e ->> 'weekday' having count(*) > 4
  ) then
    raise exception 'at most 4 breaks a day' using errcode = '22023';
  end if;

  select jsonb_build_object(
    'hours', coalesce((select jsonb_agg(jsonb_build_object('weekday', weekday, 'branch_id', branch_id,
                         'start_time', start_time, 'end_time', end_time) order by weekday, start_time)
                       from public.staff_availability where staff_id = p_staff_id), '[]'),
    'breaks', coalesce((select jsonb_agg(jsonb_build_object('weekday', weekday,
                          'start_time', start_time, 'end_time', end_time) order by weekday, start_time)
                        from public.staff_breaks where staff_id = p_staff_id and break_type = 'recurring'), '[]'))
    into v_before;

  delete from public.staff_availability where tenant_id = v_staff.tenant_id and staff_id = p_staff_id;
  insert into public.staff_availability (tenant_id, staff_id, branch_id, weekday, start_time, end_time, created_by)
  select v_staff.tenant_id, p_staff_id, (e ->> 'branch_id')::uuid, (e ->> 'weekday')::smallint,
         (e ->> 'start_time')::time, (e ->> 'end_time')::time, v_user
  from jsonb_array_elements(p_hours) e;

  delete from public.staff_breaks
  where tenant_id = v_staff.tenant_id and staff_id = p_staff_id and break_type = 'recurring';
  insert into public.staff_breaks (tenant_id, staff_id, break_type, weekday, start_time, end_time, created_by)
  select v_staff.tenant_id, p_staff_id, 'recurring', (e ->> 'weekday')::smallint,
         (e ->> 'start_time')::time, (e ->> 'end_time')::time, v_user
  from jsonb_array_elements(p_breaks) e;

  select jsonb_build_object(
    'hours', coalesce((select jsonb_agg(jsonb_build_object('weekday', weekday, 'branch_id', branch_id,
                         'start_time', start_time, 'end_time', end_time) order by weekday, start_time)
                       from public.staff_availability where staff_id = p_staff_id), '[]'),
    'breaks', coalesce((select jsonb_agg(jsonb_build_object('weekday', weekday,
                          'start_time', start_time, 'end_time', end_time) order by weekday, start_time)
                        from public.staff_breaks where staff_id = p_staff_id and break_type = 'recurring'), '[]'))
    into v_after;

  if v_before is distinct from v_after then
    perform app_private.record_audit(v_staff.tenant_id, 'user', v_user, 'staff.schedule_changed', 'staff',
      p_staff_id::text, jsonb_build_object('before', v_before, 'after', v_after));
  end if;
end;
$$;

-- ── One-off breaks ─────────────────────────────────────────────────────────
-- p_break: { break_date, start_time, end_time, reason? }
create or replace function public.create_staff_break(p_staff_id uuid, p_break jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_staff  public.staff%rowtype;
  v_date   date;
  v_start  time;
  v_end    time;
  v_reason text;
  v_id     uuid;
begin
  v_staff := app_private.lock_staff_for_schedule(p_staff_id);
  if p_break is null or jsonb_typeof(p_break) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_break, array['break_date', 'start_time', 'end_time', 'reason']);
  if not v_staff.is_active then
    raise exception 'former staff can''t be given breaks' using errcode = '22023';
  end if;
  v_date := app_private.json_date(p_break -> 'break_date', 'date');
  v_start := app_private.json_time(p_break -> 'start_time', 'start');
  v_end := app_private.json_time(p_break -> 'end_time', 'end');
  if v_date is null then
    raise exception 'choose a date' using errcode = '22023';
  end if;
  if v_start is null or v_end is null then
    raise exception 'give a start and an end time' using errcode = '22023';
  end if;
  if v_start >= v_end then
    raise exception 'the break must end after it starts' using errcode = '22023';
  end if;
  if p_break ? 'reason' and jsonb_typeof(p_break -> 'reason') not in ('string', 'null') then
    raise exception 'reason must be text' using errcode = '22023';
  end if;
  v_reason := nullif(btrim(p_break ->> 'reason'), '');
  if char_length(v_reason) > 200 then
    raise exception 'keep the reason under 200 characters' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.staff_breaks
    where tenant_id = v_staff.tenant_id and staff_id = p_staff_id and break_type = 'one_off'
      and break_date = v_date and start_time < v_end and v_start < end_time
  ) then
    raise exception 'this overlaps another break that day' using errcode = '22023';
  end if;

  insert into public.staff_breaks (tenant_id, staff_id, break_type, break_date, start_time, end_time, reason, created_by)
  values (v_staff.tenant_id, p_staff_id, 'one_off', v_date, v_start, v_end, v_reason, v_user)
  returning id into v_id;

  perform app_private.record_audit(v_staff.tenant_id, 'user', v_user, 'staff.break_added', 'staff',
    p_staff_id::text, jsonb_build_object('break_id', v_id, 'break_date', v_date, 'start_time', v_start,
      'end_time', v_end, 'reason', v_reason));
  return v_id;
end;
$$;

create or replace function public.delete_staff_break(p_break_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := (select auth.uid());
  v_break public.staff_breaks%rowtype;
begin
  select * into v_break from public.staff_breaks
  where id = p_break_id and break_type = 'one_off'
    and tenant_id in (select app_private.current_user_tenant_ids());
  if not found then
    raise exception 'break not found' using errcode = 'P0002';
  end if;
  perform app_private.lock_staff_for_schedule(v_break.staff_id);

  delete from public.staff_breaks where id = p_break_id;
  perform app_private.record_audit(v_break.tenant_id, 'user', v_user, 'staff.break_removed', 'staff',
    v_break.staff_id::text, jsonb_build_object('break_id', v_break.id, 'break_date', v_break.break_date,
      'start_time', v_break.start_time, 'end_time', v_break.end_time, 'reason', v_break.reason));
end;
$$;

-- ── Leave ──────────────────────────────────────────────────────────────────
-- Whether the caller may approve / reject this person's leave: the permission,
-- every branch they work at, and not their own leave (unless all branches).
create or replace function app_private.can_decide_staff_leave(p_tenant_id uuid, p_staff_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_member public.tenant_users%rowtype;
begin
  if v_user is null or not exists (
    select 1 from app_private.user_permission_keys(v_user, p_tenant_id) k where k = 'core.staff_leave.approve'
  ) then
    return false;
  end if;
  select * into v_member from public.tenant_users
  where tenant_id = p_tenant_id and user_id = v_user and status = 'active';
  if not found then
    return false;
  end if;
  if v_member.all_branches then
    return true;
  end if;
  if exists (select 1 from public.staff where id = p_staff_id and tenant_user_id = v_member.id) then
    return false;
  end if;
  return not exists (
    select 1 from public.staff_branches sb
    where sb.staff_id = p_staff_id
      and not exists (select 1 from public.tenant_user_branches tub
                      where tub.tenant_user_id = v_member.id and tub.branch_id = sb.branch_id)
  );
end;
$$;

revoke all on function app_private.can_decide_staff_leave(uuid, uuid) from public;

-- p_leave: { start_date, end_date?, start_time?, end_time?, leave_type, note? }
--   Whole days without times; start_time on the first day, end_time on the last.
create or replace function public.request_staff_leave(p_staff_id uuid, p_leave jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user       uuid := (select auth.uid());
  v_staff      public.staff%rowtype;
  v_branches   uuid[];
  v_from       date;
  v_to         date;
  v_from_time  time;
  v_to_time    time;
  v_start      timestamp;
  v_end        timestamp;
  v_type       text;
  v_note       text;
  v_status     text;
  v_id         uuid;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_staff from public.staff
  where id = p_staff_id and tenant_id in (select app_private.current_user_tenant_ids())
  for no key update;
  if not found then
    raise exception 'staff member not found' using errcode = 'P0002';
  end if;

  -- Your own leave needs the permission in any scope; anyone else's needs it
  -- for everyone, and their branches.
  if v_staff.tenant_user_id is not null
     and v_staff.tenant_user_id in (select app_private.current_user_membership_ids()) then
    perform app_private.require_permission(v_staff.tenant_id, 'core.staff_leave.create');
  else
    if v_staff.tenant_id not in (select app_private.tenant_ids_with_permission_all('core.staff_leave.create')) then
      raise exception 'you are not allowed to do this (core.staff_leave.create)' using errcode = '42501';
    end if;
    select coalesce(array_agg(branch_id), '{}') into v_branches
    from public.staff_branches where staff_id = p_staff_id;
    perform app_private.require_branch_scope(v_staff.tenant_id, v_branches);
  end if;
  perform app_private.require_active_tenant(v_staff.tenant_id);

  if p_leave is null or jsonb_typeof(p_leave) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_leave,
    array['start_date', 'end_date', 'start_time', 'end_time', 'leave_type', 'note']);
  if not v_staff.is_active then
    raise exception 'former staff can''t take leave' using errcode = '22023';
  end if;

  v_from := app_private.json_date(p_leave -> 'start_date', 'start date');
  if v_from is null then
    raise exception 'choose the first day' using errcode = '22023';
  end if;
  v_to := coalesce(app_private.json_date(p_leave -> 'end_date', 'end date'), v_from);
  v_from_time := app_private.json_time(p_leave -> 'start_time', 'start time');
  v_to_time := app_private.json_time(p_leave -> 'end_time', 'end time');
  v_start := v_from + coalesce(v_from_time, time '00:00');
  v_end := case when v_to_time is null then (v_to + 1)::timestamp else v_to + v_to_time end;
  if v_to < v_from or v_end <= v_start then
    raise exception 'the leave must end after it starts' using errcode = '22023';
  end if;
  if v_end - v_start > interval '366 days' then
    raise exception 'record at most a year of leave at a time' using errcode = '22023';
  end if;

  v_type := p_leave ->> 'leave_type';
  if jsonb_typeof(p_leave -> 'leave_type') is distinct from 'string'
     or v_type not in ('casual', 'sick', 'earned', 'unpaid', 'other') then
    raise exception 'choose a leave type' using errcode = '22023';
  end if;
  if p_leave ? 'note' and jsonb_typeof(p_leave -> 'note') not in ('string', 'null') then
    raise exception 'note must be text' using errcode = '22023';
  end if;
  v_note := nullif(btrim(p_leave ->> 'note'), '');
  if char_length(v_note) > 500 then
    raise exception 'keep the note under 500 characters' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.staff_leaves
    where tenant_id = v_staff.tenant_id and staff_id = p_staff_id and status in ('requested', 'approved')
      and tsrange(start_at, end_at) && tsrange(v_start, v_end)
  ) then
    raise exception 'this overlaps leave they already have' using errcode = '23P01';
  end if;

  v_status := case when app_private.can_decide_staff_leave(v_staff.tenant_id, p_staff_id)
                   then 'approved' else 'requested' end;
  insert into public.staff_leaves (tenant_id, staff_id, start_at, end_at, leave_type, status, note,
                                   requested_by, decided_by, decided_at)
  values (v_staff.tenant_id, p_staff_id, v_start, v_end, v_type, v_status, v_note, v_user,
          case when v_status = 'approved' then v_user end,
          case when v_status = 'approved' then now() end)
  returning id into v_id;

  perform app_private.record_audit(v_staff.tenant_id, 'user', v_user, 'staff_leave.' || v_status, 'staff_leave',
    v_id::text, jsonb_build_object('staff_id', p_staff_id, 'start_at', v_start, 'end_at', v_end,
      'leave_type', v_type));
  return v_id;
end;
$$;

-- p_status: approved / rejected (a request) or cancelled (requested or
-- approved leave; your own request may always be withdrawn).
create or replace function public.set_staff_leave_status(p_leave_id uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_leave  public.staff_leaves%rowtype;
  v_own    boolean;
  v_decide boolean;
  v_note   text := nullif(btrim(p_note), '');
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_leave from public.staff_leaves
  where id = p_leave_id and staff_id in (select app_private.visible_leave_staff_ids())
  for update;
  if not found then
    raise exception 'leave not found' using errcode = 'P0002';
  end if;
  perform app_private.require_active_tenant(v_leave.tenant_id);
  if p_status is null or p_status not in ('approved', 'rejected', 'cancelled') then
    raise exception 'choose approved, rejected or cancelled' using errcode = '22023';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'keep the note under 500 characters' using errcode = '22023';
  end if;

  v_own := exists (
    select 1 from public.staff s
    where s.id = v_leave.staff_id and s.tenant_user_id in (select app_private.current_user_membership_ids())
  );
  v_decide := app_private.can_decide_staff_leave(v_leave.tenant_id, v_leave.staff_id);

  if p_status in ('approved', 'rejected') then
    if v_leave.status <> 'requested' then
      raise exception 'this leave is already %', v_leave.status using errcode = '22023';
    end if;
    if not v_decide then
      raise exception '%', case when v_own then 'you can''t approve your own leave'
                                else 'you are not allowed to do this (core.staff_leave.approve)' end
        using errcode = '42501';
    end if;
  else
    if v_leave.status not in ('requested', 'approved') then
      raise exception 'this leave is already %', v_leave.status using errcode = '22023';
    end if;
    if not (v_decide or (v_own and v_leave.status = 'requested')) then
      raise exception 'you are not allowed to do this (core.staff_leave.approve)' using errcode = '42501';
    end if;
  end if;

  update public.staff_leaves
  set status = p_status, decision_note = coalesce(v_note, decision_note), decided_by = v_user, decided_at = now()
  where id = p_leave_id;

  perform app_private.record_audit(v_leave.tenant_id, 'user', v_user, 'staff_leave.' || p_status, 'staff_leave',
    p_leave_id::text, jsonb_build_object('staff_id', v_leave.staff_id, 'from', v_leave.status, 'note', v_note));
end;
$$;

-- ── Holidays ───────────────────────────────────────────────────────────────
-- Checks a holiday's fields (as stored) and raises 22023 with a readable message.
create or replace function app_private.check_holiday(p_holiday public.holidays)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_holiday.holiday_date is null then
    raise exception 'choose a date' using errcode = '22023';
  end if;
  if p_holiday.name is null or p_holiday.name = '' then
    raise exception 'give the holiday a name' using errcode = '22023';
  end if;
  if char_length(p_holiday.name) > 100 then
    raise exception 'keep the name under 100 characters' using errcode = '22023';
  end if;
  if p_holiday.branch_id is not null and not exists (
    select 1 from public.tenant_branches
    where tenant_id = p_holiday.tenant_id and id = p_holiday.branch_id and is_active
  ) then
    raise exception 'choose an active branch of this business' using errcode = '22023';
  end if;
  if p_holiday.is_full_day then
    if p_holiday.start_time is not null or p_holiday.end_time is not null then
      raise exception 'a full-day holiday has no times' using errcode = '22023';
    end if;
  elsif p_holiday.start_time is null or p_holiday.end_time is null then
    raise exception 'give the hours it is closed' using errcode = '22023';
  elsif p_holiday.start_time >= p_holiday.end_time then
    raise exception 'the closed hours must end after they start' using errcode = '22023';
  end if;
end;
$$;

revoke all on function app_private.check_holiday(public.holidays) from public;

-- Applies holiday fields from json onto a row (keys present only).
create or replace function app_private.apply_holiday_fields(p_row public.holidays, p_fields jsonb)
returns public.holidays
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_row public.holidays := p_row;
begin
  if p_fields ? 'branch_id' then
    if jsonb_typeof(p_fields -> 'branch_id') <> 'null' and app_private.json_uuid(p_fields -> 'branch_id') is null then
      raise exception 'choose a branch' using errcode = '22023';
    end if;
    v_row.branch_id := app_private.json_uuid(p_fields -> 'branch_id');
  end if;
  if p_fields ? 'holiday_date' then
    v_row.holiday_date := app_private.json_date(p_fields -> 'holiday_date', 'date');
  end if;
  if p_fields ? 'name' then
    if jsonb_typeof(p_fields -> 'name') not in ('string', 'null') then
      raise exception 'name must be text' using errcode = '22023';
    end if;
    v_row.name := btrim(p_fields ->> 'name');
  end if;
  if p_fields ? 'is_full_day' then
    if jsonb_typeof(p_fields -> 'is_full_day') <> 'boolean' then
      raise exception 'is_full_day must be true or false' using errcode = '22023';
    end if;
    v_row.is_full_day := (p_fields ->> 'is_full_day')::boolean;
  end if;
  if p_fields ? 'start_time' then
    v_row.start_time := app_private.json_time(p_fields -> 'start_time', 'start time');
  end if;
  if p_fields ? 'end_time' then
    v_row.end_time := app_private.json_time(p_fields -> 'end_time', 'end time');
  end if;
  return v_row;
end;
$$;

revoke all on function app_private.apply_holiday_fields(public.holidays, jsonb) from public;

-- p_holiday: { holiday_date, name, branch_id?, is_full_day?, start_time?, end_time? }
create or replace function public.create_holiday(p_tenant_id uuid, p_holiday jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row  public.holidays;
begin
  if p_holiday is null or jsonb_typeof(p_holiday) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_holiday,
    array['branch_id', 'holiday_date', 'name', 'is_full_day', 'start_time', 'end_time']);
  v_row.tenant_id := p_tenant_id;
  v_row.is_full_day := true;
  v_row := app_private.apply_holiday_fields(v_row, p_holiday);
  perform app_private.require_branch_permission(p_tenant_id, 'appointments.booking_policy.manage', v_row.branch_id);
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.check_holiday(v_row);

  v_row.id := gen_random_uuid();
  insert into public.holidays (id, tenant_id, branch_id, holiday_date, name, is_full_day, start_time, end_time,
                               created_by, updated_by)
  values (v_row.id, p_tenant_id, v_row.branch_id, v_row.holiday_date, v_row.name, v_row.is_full_day,
          v_row.start_time, v_row.end_time, v_user, v_user);

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'holiday.created', 'holiday', v_row.id::text,
    jsonb_build_object('branch_id', v_row.branch_id, 'holiday_date', v_row.holiday_date, 'name', v_row.name,
      'is_full_day', v_row.is_full_day, 'start_time', v_row.start_time, 'end_time', v_row.end_time));
  return v_row.id;
end;
$$;

-- p_changes: any of the create fields; absent keys are kept.
create or replace function public.update_holiday(p_holiday_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.holidays;
  v_after  public.holidays;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.holidays
  where id = p_holiday_id and tenant_id in (select app_private.current_user_tenant_ids())
  for update;
  if not found then
    raise exception 'holiday not found' using errcode = 'P0002';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_changes,
    array['branch_id', 'holiday_date', 'name', 'is_full_day', 'start_time', 'end_time']);
  -- Switching to a full day clears the times.
  if p_changes -> 'is_full_day' = 'true'::jsonb and not (p_changes ? 'start_time' or p_changes ? 'end_time') then
    p_changes := p_changes || '{"start_time": null, "end_time": null}';
  end if;
  v_after := app_private.apply_holiday_fields(v_before, p_changes);
  perform app_private.require_branch_permission(v_before.tenant_id, 'appointments.booking_policy.manage',
    v_before.branch_id);
  perform app_private.require_branch_permission(v_before.tenant_id, 'appointments.booking_policy.manage',
    v_after.branch_id);
  perform app_private.require_active_tenant(v_before.tenant_id);
  perform app_private.check_holiday(v_after);

  if row(v_before.branch_id, v_before.holiday_date, v_before.name, v_before.is_full_day, v_before.start_time,
         v_before.end_time)
     is not distinct from row(v_after.branch_id, v_after.holiday_date, v_after.name, v_after.is_full_day,
                              v_after.start_time, v_after.end_time) then
    return;
  end if;

  update public.holidays
  set branch_id = v_after.branch_id, holiday_date = v_after.holiday_date, name = v_after.name,
      is_full_day = v_after.is_full_day, start_time = v_after.start_time, end_time = v_after.end_time,
      updated_by = v_user
  where id = p_holiday_id;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'holiday.updated', 'holiday',
    p_holiday_id::text, jsonb_build_object(
      'before', jsonb_build_object('branch_id', v_before.branch_id, 'holiday_date', v_before.holiday_date,
        'name', v_before.name, 'is_full_day', v_before.is_full_day, 'start_time', v_before.start_time,
        'end_time', v_before.end_time),
      'after', jsonb_build_object('branch_id', v_after.branch_id, 'holiday_date', v_after.holiday_date,
        'name', v_after.name, 'is_full_day', v_after.is_full_day, 'start_time', v_after.start_time,
        'end_time', v_after.end_time)));
end;
$$;

create or replace function public.delete_holiday(p_holiday_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_holiday public.holidays;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_holiday from public.holidays
  where id = p_holiday_id and tenant_id in (select app_private.current_user_tenant_ids())
  for update;
  if not found then
    raise exception 'holiday not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_holiday.tenant_id, 'appointments.booking_policy.manage',
    v_holiday.branch_id);
  perform app_private.require_active_tenant(v_holiday.tenant_id);

  delete from public.holidays where id = p_holiday_id;
  perform app_private.record_audit(v_holiday.tenant_id, 'user', v_user, 'holiday.deleted', 'holiday',
    p_holiday_id::text, jsonb_build_object('branch_id', v_holiday.branch_id,
      'holiday_date', v_holiday.holiday_date, 'name', v_holiday.name));
end;
$$;

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.set_staff_schedule(uuid, jsonb, jsonb) from public, anon;
revoke all on function public.create_staff_break(uuid, jsonb) from public, anon;
revoke all on function public.delete_staff_break(uuid) from public, anon;
revoke all on function public.request_staff_leave(uuid, jsonb) from public, anon;
revoke all on function public.set_staff_leave_status(uuid, text, text) from public, anon;
revoke all on function public.create_holiday(uuid, jsonb) from public, anon;
revoke all on function public.update_holiday(uuid, jsonb) from public, anon;
revoke all on function public.delete_holiday(uuid) from public, anon;
grant execute on function public.set_staff_schedule(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.create_staff_break(uuid, jsonb) to authenticated;
grant execute on function public.delete_staff_break(uuid) to authenticated;
grant execute on function public.request_staff_leave(uuid, jsonb) to authenticated;
grant execute on function public.set_staff_leave_status(uuid, text, text) to authenticated;
grant execute on function public.create_holiday(uuid, jsonb) to authenticated;
grant execute on function public.update_holiday(uuid, jsonb) to authenticated;
grant execute on function public.delete_holiday(uuid) to authenticated;
