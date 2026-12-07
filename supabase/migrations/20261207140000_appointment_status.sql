-- Task 7.8: an appointment's status changes, their history, and the booking
-- rules' cut-offs (FR-APT-11, FR-APT-12).
--
-- set_appointment_status moves an appointment along
--   booked → confirmed → checked_in → in_progress → completed
-- (steps may be skipped), or ends it: cancelled (booked, confirmed or checked
-- in) or no_show (booked or confirmed, once its start has passed). A no-show
-- who turns up after all can still be checked in, if their time is still
-- free. Completed and cancelled are final. Checking in, starting and
-- completing wait for the appointment's day.
--
-- Every status an appointment has had is kept in appointment_status_history:
-- the booking (a trigger) and each change, with who, when and why.
--
-- The booking rules' cut-offs and move limit are the customers' rules:
-- app_private.late_change_rules says which of them a change made now would
-- break, under the rules the appointment was booked with. The booking portal
-- (7.11) refuses such changes. Staff may still make them for the customer;
-- they are recorded as late (history.late for a cancellation, the audit's
-- "late" for a move) for reports and, later, fees.
--
-- Error codes: MZ025 a change the appointment's status or time doesn't allow
-- (→ 409 CONFLICT) · MZ023 stale version · 22023 invalid input.

-- ── public.appointment_status_history ──────────────────────────────────────
create table public.appointment_status_history (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants (id) on delete restrict,
  appointment_id   uuid not null,
  -- Null for the booking itself.
  from_status      text,
  to_status        text not null,
  changed_by       uuid references auth.users (id) on delete set null,
  -- Who it was, as named then (their staff profile, else their own name).
  changed_by_name  text,
  reason           text,
  -- Made after the booking rules' cut-off (a late cancellation).
  late             boolean not null default false,
  -- The clock, not the transaction's start: changes made together stay in order.
  changed_at       timestamptz not null default clock_timestamp(),

  constraint appointment_status_history_tenant_id_id_key unique (tenant_id, id),
  constraint appointment_status_history_appointment_fkey foreign key (tenant_id, appointment_id)
    references public.appointments (tenant_id, id) on delete cascade,
  constraint appointment_status_history_from_status check (
    from_status in ('booked', 'confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show')
  ),
  constraint appointment_status_history_to_status check (
    to_status in ('booked', 'confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show')
  ),
  constraint appointment_status_history_changed check (from_status is distinct from to_status),
  constraint appointment_status_history_reason_length check (char_length(reason) between 1 and 500)
);

create index appointment_status_history_appointment_idx
  on public.appointment_status_history (tenant_id, appointment_id, changed_at);

comment on table public.appointment_status_history is
  'Every status an appointment has had, with who, when and why (FR-APT-11).';

alter table public.appointment_status_history enable row level security;
revoke all on public.appointment_status_history from authenticated, anon;
grant select on public.appointment_status_history to authenticated;
grant select, insert, update, delete on public.appointment_status_history to service_role;

-- Visible with its appointment.
create policy appointment_status_history_select_with_appointment on public.appointment_status_history
  for select to authenticated
  using (exists (
    select 1 from public.appointments a
    where a.tenant_id = appointment_status_history.tenant_id and a.id = appointment_status_history.appointment_id
  ));

-- A member's name as shown to the team: their staff profile's, else their own.
create or replace function app_private.member_display_name(p_tenant_id uuid, p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select s.display_name
     from public.staff s
     join public.tenant_users tu on tu.tenant_id = s.tenant_id and tu.id = s.tenant_user_id
     where s.tenant_id = p_tenant_id and tu.user_id = p_user_id
     limit 1),
    (select nullif(btrim(p.full_name), '') from public.profiles p where p.user_id = p_user_id))
$$;

revoke all on function app_private.member_display_name(uuid, uuid) from public;

-- The booking is the first entry.
create or replace function app_private.appointment_history_on_booking()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.appointment_status_history
    (tenant_id, appointment_id, from_status, to_status, changed_by, changed_by_name, changed_at)
  values
    (new.tenant_id, new.id, null, new.status, new.created_by,
     app_private.member_display_name(new.tenant_id, new.created_by), new.created_at);
  return null;
end;
$$;

revoke all on function app_private.appointment_history_on_booking() from public;

create trigger appointment_status_history_on_booking
  after insert on public.appointments
  for each row execute function app_private.appointment_history_on_booking();

-- Appointments booked before this migration.
insert into public.appointment_status_history
  (tenant_id, appointment_id, from_status, to_status, changed_by, changed_by_name, changed_at)
select a.tenant_id, a.id, null, a.status, a.created_by,
       app_private.member_display_name(a.tenant_id, a.created_by), a.created_at
from public.appointments a
where not exists (
  select 1 from public.appointment_status_history h where h.tenant_id = a.tenant_id and h.appointment_id = a.id
);

-- ── The booking rules for changes ──────────────────────────────────────────
-- The rules an appointment was booked under (the built-in ones when none).
create or replace function app_private.appointment_booking_policy(p_appointment public.appointments)
returns public.booking_policies
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row public.booking_policies;
begin
  if p_appointment.booking_policy_id is not null then
    select * into v_row from public.booking_policies
    where tenant_id = p_appointment.tenant_id and id = p_appointment.booking_policy_id;
    if found then
      return v_row;
    end if;
  end if;
  return app_private.default_booking_policy(p_appointment.tenant_id);
end;
$$;

revoke all on function app_private.appointment_booking_policy(public.appointments) from public;

-- The rules a change made at p_now would break: 'cancel_cutoff' (cancelling
-- less than cancel_cutoff_hours before the start), 'reschedule_cutoff'
-- (moving less than reschedule_cutoff_hours before it), 'max_reschedules'
-- (moved max_reschedules times already). p_change: 'cancel' or 'reschedule'.
create or replace function app_private.late_change_rules(
  p_appointment public.appointments, p_change text, p_now timestamptz default now())
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_policy public.booking_policies := app_private.appointment_booking_policy(p_appointment);
  v_rules  text[] := array[]::text[];
begin
  if p_change = 'cancel' then
    if p_now > p_appointment.start_at - make_interval(hours => v_policy.cancel_cutoff_hours) then
      v_rules := array_append(v_rules, 'cancel_cutoff');
    end if;
  elsif p_change = 'reschedule' then
    if p_now > p_appointment.start_at - make_interval(hours => v_policy.reschedule_cutoff_hours) then
      v_rules := array_append(v_rules, 'reschedule_cutoff');
    end if;
    if p_appointment.reschedule_count >= v_policy.max_reschedules then
      v_rules := array_append(v_rules, 'max_reschedules');
    end if;
  else
    raise exception 'unknown change: %', p_change using errcode = '22023';
  end if;
  return v_rules;
end;
$$;

revoke all on function app_private.late_change_rules(public.appointments, text, timestamptz) from public;

-- ── Status changes ─────────────────────────────────────────────────────────
-- p_change: { status, version (as read), reason? (up to 500 characters; a
-- cancellation's is kept on the appointment) }. Needs
-- appointments.appointment.update in the branch. Nothing changes when it is
-- already in that status.
create or replace function public.set_appointment_status(p_appointment_id uuid, p_change jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_appt     public.appointments;
  v_status   text;
  v_version  integer;
  v_reason   text;
  v_allowed  text[];
  v_tz       text;
  v_late     boolean := false;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if p_change is null or jsonb_typeof(p_change) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_change, array['status', 'version', 'reason']);

  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if not found then
    raise exception 'appointment not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_appt.tenant_id, 'appointments.appointment.update', v_appt.branch_id);
  perform app_private.require_active_tenant(v_appt.tenant_id);

  if p_change -> 'version' is null
     or not app_private.json_whole_number_between(p_change -> 'version', 1, 999999) then
    raise exception 'version: send the version you read' using errcode = '22023';
  end if;
  v_version := (p_change ->> 'version')::integer;
  if v_version <> v_appt.version then
    raise exception 'this appointment was changed meanwhile; reload it' using errcode = 'MZ023';
  end if;

  v_status := case when jsonb_typeof(p_change -> 'status') = 'string' then p_change ->> 'status' end;
  if v_status is null
     or v_status not in ('confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show') then
    raise exception 'status: choose confirmed, checked_in, in_progress, completed, cancelled or no_show'
      using errcode = '22023';
  end if;
  if p_change ? 'reason' and jsonb_typeof(p_change -> 'reason') not in ('string', 'null') then
    raise exception 'reason: write it as text' using errcode = '22023';
  end if;
  v_reason := nullif(btrim(p_change ->> 'reason'), '');
  if char_length(v_reason) > 500 then
    raise exception 'reason: keep it to 500 characters' using errcode = '22023';
  end if;

  if v_status = v_appt.status then
    return;
  end if;

  v_allowed := case v_appt.status
    when 'booked' then array['confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show']
    when 'confirmed' then array['checked_in', 'in_progress', 'completed', 'cancelled', 'no_show']
    when 'checked_in' then array['in_progress', 'completed', 'cancelled']
    when 'in_progress' then array['completed']
    when 'no_show' then array['checked_in']
    else array[]::text[]
  end;
  if not (v_status = any (v_allowed)) then
    raise exception 'this appointment is %, so it can''t be %',
      case v_appt.status
        when 'checked_in' then 'checked in' when 'in_progress' then 'in progress'
        when 'no_show' then 'a no-show' else v_appt.status end,
      case v_status
        when 'checked_in' then 'checked in' when 'in_progress' then 'started'
        when 'no_show' then 'marked a no-show' else v_status end
      using errcode = 'MZ025';
  end if;

  v_tz := app_private.branch_time_zone(v_appt.tenant_id, v_appt.branch_id);
  if v_status in ('checked_in', 'in_progress', 'completed')
     and (v_appt.start_at at time zone v_tz)::date > (now() at time zone v_tz)::date then
    raise exception 'that can be done from the day of the appointment' using errcode = 'MZ025';
  end if;
  if v_status = 'no_show' and now() < v_appt.start_at then
    raise exception 'it can be marked a no-show once its start time has passed' using errcode = 'MZ025';
  end if;
  if v_status = 'cancelled' then
    v_late := cardinality(app_private.late_change_rules(v_appt, 'cancel')) > 0;
  end if;

  -- Cancelled and no-show free the time (trigger appointment_services_follow_status);
  -- a no-show checked in after all takes it again, unless someone else has
  -- (exclusion constraints: 23P01).
  update public.appointments
  set status = v_status, version = version + 1, updated_by = v_user,
      cancelled_reason = case when v_status = 'cancelled' then v_reason else cancelled_reason end
  where id = v_appt.id;

  insert into public.appointment_status_history
    (tenant_id, appointment_id, from_status, to_status, changed_by, changed_by_name, reason, late)
  values
    (v_appt.tenant_id, v_appt.id, v_appt.status, v_status, v_user,
     app_private.member_display_name(v_appt.tenant_id, v_user), v_reason, v_late);

  perform app_private.record_audit(v_appt.tenant_id, 'user', v_user, 'appointment.status_changed', 'appointment',
    v_appt.id::text,
    jsonb_build_object('from', v_appt.status, 'to', v_status)
      || case when v_reason is not null then jsonb_build_object('reason', v_reason) else '{}'::jsonb end
      || case when v_late then jsonb_build_object('late', true) else '{}'::jsonb end);
end;
$$;

revoke all on function public.set_appointment_status(uuid, jsonb) from public, anon;
grant execute on function public.set_appointment_status(uuid, jsonb) to authenticated;

-- ── Moving: as in 7.7, and a move past the booking rules is recorded as late ─
create or replace function public.reschedule_appointment(p_appointment_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := (select auth.uid());
  v_appt      public.appointments;
  v_version   integer;
  v_start     timestamptz;
  v_line_id   uuid;
  v_staff_id  uuid;
  v_tz        text;
  v_old       public.appointment_services;
  v_service   public.services;
  v_new       public.appointment_services;
  v_at        timestamptz;
  v_prev_end  timestamptz;
  v_first     public.appointment_services;
  v_last_end  timestamptz;
  v_late      text[];
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_changes, array['start_at', 'version', 'line_id', 'staff_id']);

  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if not found then
    raise exception 'appointment not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_appt.tenant_id, 'appointments.appointment.update', v_appt.branch_id);
  perform app_private.require_active_tenant(v_appt.tenant_id);

  if p_changes -> 'version' is null
     or not app_private.json_whole_number_between(p_changes -> 'version', 1, 999999) then
    raise exception 'version: send the version you read' using errcode = '22023';
  end if;
  v_version := (p_changes ->> 'version')::integer;
  if v_version <> v_appt.version then
    raise exception 'this appointment was changed meanwhile; reload it' using errcode = 'MZ023';
  end if;
  if v_appt.status not in ('booked', 'confirmed') then
    raise exception 'only booked or confirmed appointments can be moved' using errcode = '22023';
  end if;
  v_start := app_private.json_booking_start(p_changes -> 'start_at');

  v_line_id := app_private.json_uuid(p_changes -> 'line_id');
  v_staff_id := app_private.json_uuid(p_changes -> 'staff_id');
  if (p_changes ? 'line_id' and v_line_id is null) or (p_changes ? 'staff_id' and v_staff_id is null)
     or ((v_line_id is null) <> (v_staff_id is null)) then
    raise exception 'to change who does a service, send its line_id and the staff_id' using errcode = '22023';
  end if;
  if v_line_id is not null and not exists (
    select 1 from public.appointment_services
    where tenant_id = v_appt.tenant_id and appointment_id = v_appt.id and id = v_line_id
  ) then
    raise exception 'that service is not part of this appointment' using errcode = '22023';
  end if;

  -- Where it already is: nothing to do.
  if v_start = v_appt.start_at and (v_line_id is null or exists (
    select 1 from public.appointment_services
    where tenant_id = v_appt.tenant_id and id = v_line_id and staff_id = v_staff_id
  )) then
    return;
  end if;

  v_late := app_private.late_change_rules(v_appt, 'reschedule');

  -- Its own time is not in the way while it moves.
  update public.appointment_services set is_active = false
  where tenant_id = v_appt.tenant_id and appointment_id = v_appt.id;

  v_tz := app_private.branch_time_zone(v_appt.tenant_id, v_appt.branch_id);
  for v_old in
    select * from public.appointment_services
    where tenant_id = v_appt.tenant_id and appointment_id = v_appt.id
    order by position
  loop
    select * into v_service from public.services where tenant_id = v_old.tenant_id and id = v_old.service_id;
    v_at := case when v_old.position = 1 then v_start
                 else v_prev_end + make_interval(mins => v_service.buffer_before_min) end;
    v_new := app_private.place_appointment_line(
      v_appt.tenant_id, v_appt.branch_id, v_service,
      case when v_old.id = v_line_id then v_staff_id else v_old.staff_id end,
      v_at, v_tz, 'service ' || v_old.position);
    -- The price stays as booked.
    update public.appointment_services
    set staff_id = v_new.staff_id, resource_id = v_new.resource_id, start_at = v_new.start_at,
        end_at = v_new.end_at, buffer_before_min = v_new.buffer_before_min,
        buffer_after_min = v_new.buffer_after_min, is_active = true
    where id = v_old.id;
    if v_old.position = 1 then
      v_first := v_new;
    end if;
    v_prev_end := v_new.blocked_end;
    v_last_end := v_new.end_at;
  end loop;

  update public.appointments
  set start_at = v_first.start_at, end_at = v_last_end, primary_staff_id = v_first.staff_id,
      reschedule_count = reschedule_count + 1, version = version + 1, updated_by = v_user
  where id = v_appt.id;

  perform app_private.record_audit(v_appt.tenant_id, 'user', v_user, 'appointment.rescheduled', 'appointment',
    v_appt.id::text,
    jsonb_build_object('from', v_appt.start_at, 'to', v_first.start_at)
      || case when v_line_id is not null
              then jsonb_build_object('line_id', v_line_id, 'staff_id', v_staff_id) else '{}'::jsonb end
      || case when cardinality(v_late) > 0 then jsonb_build_object('late', to_jsonb(v_late)) else '{}'::jsonb end);
end;
$$;

revoke all on function public.reschedule_appointment(uuid, jsonb) from public, anon;
grant execute on function public.reschedule_appointment(uuid, jsonb) to authenticated;
