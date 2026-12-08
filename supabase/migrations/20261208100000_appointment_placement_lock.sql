-- Task 7.13: bookings at the same moment take turns while they're placed.
--
--   Booking, moving and checking in a no-show (create_appointment,
--   reschedule_appointment, set_appointment_status) choose a free staff member
--   and room in place_appointment_line. Two of those at once read the same
--   free time, so both chose the first free person by name; the exclusion
--   constraints then refused the second (23P01, "This time slot is no longer
--   available") though someone else was free, and a staff member asked for
--   came back without the reason.
--
--   Now placing takes a transaction lock for the business first, and is
--   volatile, so what it reads after the lock includes everything booked
--   before it: the second booking goes to the next free person or room, or is
--   refused saying who or what isn't free (MZ022). Each business has its own
--   lock, held until the booking commits (milliseconds); reading free times
--   (find_slots) takes none. The exclusion constraints stay, for anything
--   written otherwise.

create or replace function app_private.place_appointment_line(
  p_tenant_id uuid, p_branch_id uuid, p_service public.services, p_staff_id uuid, p_start timestamptz,
  p_time_zone text, p_label text)
returns public.appointment_services
language plpgsql
volatile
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
  -- One placing at a time per business; the reads below come after it.
  perform pg_advisory_xact_lock(hashtextextended('appointment-times:' || p_tenant_id::text, 0));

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
