-- Task 7.12: appointments per month (§8.B, §16; metric appointments_per_month).
--
--   Counted in usage_counters when an appointment is booked, whichever way
--   (the desk now, the booking portal later): a trigger on public.appointments,
--   in the same transaction as the booking, for the business's calendar month
--   at that moment (as current_usage() reads it). Cancelled and no-show
--   appointments still count: they were booked.
--
--   The plan's hard limit holds: a booking that would go over it is refused
--   (MZ016) and nothing is booked. Two bookings at once queue on the counter
--   row, so they can't both take the last place.
--
--   current_usage() already reads period counters, so the access guard, the
--   subscription page, Super Admin's entitlements and usage alerts show it.
--   Appointments are never deleted and every one passes the trigger, so the
--   counter can't drift; the months before this migration are counted here
--   from created_at.

-- The business's calendar month now ('YYYY-MM'), as current_usage() counts it.
create or replace function app_private.usage_period(p_tenant_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select to_char(now() at time zone coalesce(
    (select s.timezone from public.tenant_settings s where s.tenant_id = p_tenant_id), 'Asia/Kolkata'),
    'YYYY-MM')
$$;

revoke all on function app_private.usage_period(uuid) from public;

-- Counts the booking, then refuses it if that went over the strictest hard
-- limit. detail: { metric, limit, used } (used: before this one).
create or replace function app_private.count_appointment_usage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_used  bigint;
  v_limit bigint;
begin
  insert into public.usage_counters (tenant_id, metric_key, period, used)
  values (new.tenant_id, 'appointments_per_month', app_private.usage_period(new.tenant_id), 1)
  on conflict (tenant_id, metric_key, period)
  do update set used = public.usage_counters.used + 1, updated_at = now()
  returning used into v_used;

  select min((te.limits -> 'appointments_per_month' ->> 'hard')::bigint) into v_limit
  from public.tenant_entitlements te
  where te.tenant_id = new.tenant_id and te.limits -> 'appointments_per_month' ->> 'hard' is not null;
  if v_limit is not null and v_used > v_limit then
    raise exception 'your plan allows % appointments per month', v_limit
      using errcode = 'MZ016',
            detail = json_build_object('metric', 'appointments_per_month', 'limit', v_limit,
                                       'used', v_used - 1)::text;
  end if;
  return null;
end;
$$;

revoke all on function app_private.count_appointment_usage() from public;

-- The months so far, from when each appointment was booked.
insert into public.usage_counters (tenant_id, metric_key, period, used)
select a.tenant_id, 'appointments_per_month',
       to_char(a.created_at at time zone coalesce(s.timezone, 'Asia/Kolkata'), 'YYYY-MM'), count(*)
from public.appointments a
left join public.tenant_settings s on s.tenant_id = a.tenant_id
group by 1, 3
on conflict (tenant_id, metric_key, period) do update set used = excluded.used, updated_at = now();

create trigger count_appointment_usage
  after insert on public.appointments
  for each row execute function app_private.count_appointment_usage();
