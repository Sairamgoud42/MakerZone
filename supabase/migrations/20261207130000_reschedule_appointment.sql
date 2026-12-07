-- Task 7.7: moving an appointment (the calendar's drag and "Move").
--
-- reschedule_appointment moves a whole appointment to a new start: its
-- services stay one after another in the same order, each re-checked with
-- the slot engine's rules (as create_appointment does), and the one dragged
-- can go to another staff member. The appointment's own current time doesn't
-- count as booked while it is checked, so it can move by a few minutes. A
-- stale version (someone else moved it meanwhile) is refused, and the
-- exclusion constraints still catch a booking made at the same moment.
--
-- Staff-side: customers' cut-offs and move limits (booking rules) are for
-- the portal (7.8, 7.11).

-- A booking start sent as JSON: an instant with its offset, not in the past
-- (5 minutes' grace), at most two years ahead. 22023 otherwise.
create or replace function app_private.json_booking_start(p_value jsonb)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
declare
  v_raw   text := case when jsonb_typeof(p_value) = 'string' then p_value #>> '{}' end;
  v_start timestamptz;
begin
  if v_raw is null
     or v_raw !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}(:?\d{2})?)$' then
    raise exception 'start: give a date and time with its offset, e.g. 2027-01-04T10:00:00+05:30'
      using errcode = '22023';
  end if;
  begin
    v_start := v_raw::timestamptz;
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
  return v_start;
end;
$$;

revoke all on function app_private.json_booking_start(jsonb) from public;

-- p_changes: { start_at (the appointment's new start), version (as read),
-- line_id? + staff_id? (the service dragged, and who now does it) }.
-- Booked or confirmed appointments only. Needs appointments.appointment.update
-- in the branch. MZ022: a service's new time isn't free · MZ023: it was
-- changed meanwhile (reload). Nothing changes when it lands where it was.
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
              then jsonb_build_object('line_id', v_line_id, 'staff_id', v_staff_id) else '{}'::jsonb end);
end;
$$;

revoke all on function public.reschedule_appointment(uuid, jsonb) from public, anon;
grant execute on function public.reschedule_appointment(uuid, jsonb) to authenticated;
