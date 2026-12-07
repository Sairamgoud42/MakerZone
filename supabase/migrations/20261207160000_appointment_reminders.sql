-- Task 7.10: reminder emails (FR-APT-15, §8.F scheduled notifications,
-- §24.4 `appointment_reminders`).
--
--   When: booking_policies.reminder_hours before the start (24 by default;
--   0 = no reminders), per branch like the other booking rules.
--   Who: the customer, at their email address, while the appointment is
--   booked or confirmed. No email address, or the reminder time has already
--   passed when it is booked: no reminder.
--   How: a queued notification (appointment.reminder, email) with send_at,
--   sent by the dispatcher like every other notification;
--   appointment_reminders links it to the appointment.
--
-- Cancelled on change: whenever something a reminder depends on changes, its
-- queued notification is cancelled and the right one is queued instead
-- (app_private.sync_appointment_reminders). Unchanged reminders are kept.
--   · booking (lines inserted), moving, a status change, another customer
--   · the customer's name, email address, or deletion
--   · the reminder time in force at the branch (set/clear_booking_policy)
-- A reminder already being sent is not stopped. Upcoming appointments booked
-- before this migration get theirs when it runs (at the end).
--
-- appointment_reminders.status follows its notification: scheduled · sent ·
-- failed · cancelled. Read with the appointment (appointments.appointment.view
-- in its branch); written only by the functions here.

-- ── booking_policies.reminder_hours ────────────────────────────────────────
alter table public.booking_policies
  add column reminder_hours integer not null default 24,
  add constraint booking_policies_reminder_hours_range check (reminder_hours between 0 and 168);

comment on column public.booking_policies.reminder_hours is
  'Email the customer a reminder this many hours before the start; 0: no reminders (FR-APT-15).';

-- The built-in rules gain the reminder. Keep in step with BOOKING_POLICY_DEFAULTS.
create or replace function app_private.default_booking_policy(p_tenant_id uuid)
returns public.booking_policies
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_row public.booking_policies;
begin
  v_row.tenant_id := p_tenant_id;
  v_row.version := 0;
  v_row.min_advance_min := 60;
  v_row.max_advance_days := 60;
  v_row.cancel_cutoff_hours := 24;
  v_row.reschedule_cutoff_hours := 24;
  v_row.max_reschedules := 2;
  v_row.slot_interval_min := 15;
  v_row.reminder_hours := 24;
  return v_row;
end;
$$;

-- ── public.appointment_reminders ───────────────────────────────────────────
create table public.appointment_reminders (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants (id) on delete restrict,
  appointment_id   uuid not null,
  channel          text not null default 'email',
  hours_before     integer not null,
  send_at          timestamptz not null,
  -- The queued notification; null once it is purged.
  notification_id  uuid,
  -- Follows the notification: scheduled · sent · failed · cancelled.
  status           text not null default 'scheduled',
  sent_at          timestamptz,
  created_at       timestamptz not null default now(),

  constraint appointment_reminders_tenant_id_id_key unique (tenant_id, id),
  constraint appointment_reminders_appointment_fkey foreign key (tenant_id, appointment_id)
    references public.appointments (tenant_id, id) on delete cascade,
  constraint appointment_reminders_notification_fkey foreign key (tenant_id, notification_id)
    references public.notifications (tenant_id, id) on delete set null (notification_id),
  constraint appointment_reminders_channel check (channel in ('email')),
  constraint appointment_reminders_hours_range check (hours_before between 1 and 168),
  constraint appointment_reminders_status check (status in ('scheduled', 'sent', 'failed', 'cancelled'))
);

-- An appointment's reminders.
create index appointment_reminders_appointment_idx
  on public.appointment_reminders (tenant_id, appointment_id, send_at);
-- A notification's reminder (status changes).
create index appointment_reminders_notification_idx
  on public.appointment_reminders (tenant_id, notification_id);

comment on table public.appointment_reminders is
  'Reminder emails of an appointment (FR-APT-15): the queued notification, cancelled when the appointment changes.';

alter table public.appointment_reminders enable row level security;
revoke all on public.appointment_reminders from authenticated, anon;
grant select on public.appointment_reminders to authenticated;
grant select, insert, update, delete on public.appointment_reminders to service_role;

-- Visible with its appointment.
create policy appointment_reminders_select_with_appointment on public.appointment_reminders
  for select to authenticated
  using (exists (
    select 1 from public.appointments a
    where a.tenant_id = appointment_reminders.tenant_id and a.id = appointment_reminders.appointment_id
  ));

-- ── What a reminder says ───────────────────────────────────────────────────
-- Template variables, in the branch's time zone: customer_name, date
-- ("Monday, 4 January 2027"), time ("10:30 AM"), services ("Cut, Colour"),
-- branch_name, branch_phone, contact (a sentence on how to change it).
create or replace function app_private.appointment_reminder_payload(p_appointment public.appointments)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'appointment_id', p_appointment.id,
    'customer_name', c.full_name,
    'date', to_char(p_appointment.start_at at time zone z.tz, 'FMDay, FMDD FMMonth YYYY'),
    'time', to_char(p_appointment.start_at at time zone z.tz, 'FMHH12:MI AM'),
    'services', (
      select string_agg(s.name, ', ' order by l.position)
      from public.appointment_services l
      join public.services s on s.tenant_id = l.tenant_id and s.id = l.service_id
      where l.tenant_id = p_appointment.tenant_id and l.appointment_id = p_appointment.id),
    'branch_name', b.name,
    'branch_phone', coalesce(b.phone, ''),
    'contact', case when nullif(btrim(b.phone), '') is not null
                    then 'To change or cancel it, call us on ' || btrim(b.phone) || '.'
                    else 'To change or cancel it, please contact us.' end)
  from public.customers c
  cross join public.tenant_branches b
  cross join (select app_private.branch_time_zone(p_appointment.tenant_id, p_appointment.branch_id) as tz) z
  where c.tenant_id = p_appointment.tenant_id and c.id = p_appointment.customer_id
    and b.tenant_id = p_appointment.tenant_id and b.id = p_appointment.branch_id
$$;

revoke all on function app_private.appointment_reminder_payload(public.appointments) from public;

-- ── Keeping them right ─────────────────────────────────────────────────────
-- The reminder the appointment should have now: one email, reminder_hours
-- (in force at its branch now) before the start, while it is booked or
-- confirmed, the customer has an email address and that time is still ahead.
-- The one it has is kept when nothing in it changed; any other queued one is
-- cancelled (its reminder follows: appointment_reminder_follows_notification).
create or replace function app_private.sync_appointment_reminders(p_tenant_id uuid, p_appointment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_appt         public.appointments;
  v_hours        integer;
  v_email        text;
  v_send_at      timestamptz;
  v_payload      jsonb;
  v_kept         uuid;
  v_notification uuid;
begin
  select * into v_appt from public.appointments where tenant_id = p_tenant_id and id = p_appointment_id;
  if not found then
    return;
  end if;

  if v_appt.status in ('booked', 'confirmed') then
    v_hours := (app_private.effective_booking_policy(p_tenant_id, v_appt.branch_id)).reminder_hours;
    select c.email::text into v_email from public.customers c
    where c.tenant_id = p_tenant_id and c.id = v_appt.customer_id and c.deleted_at is null;
    if v_hours > 0 and v_email is not null and v_appt.start_at - make_interval(hours => v_hours) > now() then
      v_send_at := v_appt.start_at - make_interval(hours => v_hours);
      v_payload := app_private.appointment_reminder_payload(v_appt);
    end if;
  end if;

  select r.id into v_kept
  from public.appointment_reminders r
  join public.notifications n on n.tenant_id = r.tenant_id and n.id = r.notification_id
  where r.tenant_id = p_tenant_id and r.appointment_id = p_appointment_id and r.status = 'scheduled'
    and r.send_at = v_send_at and n.recipient_email::text = v_email and n.payload = v_payload
  limit 1;

  with cancelled as (
    update public.notifications n
       set status = 'cancelled', locked_until = null
      from public.appointment_reminders r
     where r.tenant_id = p_tenant_id and r.appointment_id = p_appointment_id and r.status = 'scheduled'
       and r.id is distinct from v_kept
       and n.tenant_id = r.tenant_id and n.id = r.notification_id and n.status = 'queued'
    returning n.tenant_id, n.id
  )
  insert into public.notification_logs (tenant_id, notification_id, status, detail)
  select tenant_id, id, 'cancelled', 'the appointment changed' from cancelled;

  if v_send_at is not null and v_kept is null then
    v_notification := app_private.enqueue_notification(p_tenant_id, 'appointment.reminder', 'email', null,
      p_recipient_email => v_email, p_payload => v_payload, p_send_at => v_send_at);
    insert into public.appointment_reminders (tenant_id, appointment_id, channel, hours_before, send_at,
                                              notification_id)
    values (p_tenant_id, p_appointment_id, 'email', v_hours, v_send_at, v_notification);
  end if;
end;
$$;

revoke all on function app_private.sync_appointment_reminders(uuid, uuid) from public;

-- Every upcoming appointment at a branch (null: the branches that follow the
-- business's rules), after the reminder time in force there changed.
create or replace function app_private.sync_upcoming_reminders(p_tenant_id uuid, p_branch_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  for v_id in
    select a.id from public.appointments a
    where a.tenant_id = p_tenant_id and a.status in ('booked', 'confirmed') and a.start_at > now()
      and (a.branch_id = p_branch_id
           or (p_branch_id is null and not exists (
                 select 1 from public.booking_policies p
                 where p.tenant_id = a.tenant_id and p.branch_id = a.branch_id and p.superseded_at is null)))
    order by a.start_at, a.id
    for update of a
  loop
    perform app_private.sync_appointment_reminders(p_tenant_id, v_id);
  end loop;
end;
$$;

revoke all on function app_private.sync_upcoming_reminders(uuid, uuid) from public;

-- ── Triggers ───────────────────────────────────────────────────────────────
-- Booked: its lines are inserted in one statement (create_appointment), after
-- the appointment, so the reminder can name every service.
create or replace function app_private.appointment_reminders_on_booking()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v record;
begin
  for v in select distinct l.tenant_id, l.appointment_id from new_lines l loop
    perform app_private.sync_appointment_reminders(v.tenant_id, v.appointment_id);
  end loop;
  return null;
end;
$$;

revoke all on function app_private.appointment_reminders_on_booking() from public;

create trigger appointment_reminders_on_booking
  after insert on public.appointment_services
  referencing new table as new_lines
  for each statement execute function app_private.appointment_reminders_on_booking();

-- Moved, its status changed, or another customer.
create or replace function app_private.appointment_reminders_on_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.sync_appointment_reminders(new.tenant_id, new.id);
  return null;
end;
$$;

revoke all on function app_private.appointment_reminders_on_change() from public;

create trigger appointment_reminders_on_change
  after update of start_at, status, customer_id on public.appointments
  for each row when (old.start_at is distinct from new.start_at or old.status is distinct from new.status
                     or old.customer_id is distinct from new.customer_id)
  execute function app_private.appointment_reminders_on_change();

-- The customer's name or email address changed, or they were deleted.
create or replace function app_private.appointment_reminders_on_customer_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  for v_id in
    select a.id from public.appointments a
    where a.tenant_id = new.tenant_id and a.customer_id = new.id
      and a.status in ('booked', 'confirmed') and a.start_at > now()
    order by a.start_at, a.id
    for update
  loop
    perform app_private.sync_appointment_reminders(new.tenant_id, v_id);
  end loop;
  return null;
end;
$$;

revoke all on function app_private.appointment_reminders_on_customer_change() from public;

create trigger appointment_reminders_on_customer_change
  after update of full_name, email, deleted_at on public.customers
  for each row when (old.full_name is distinct from new.full_name or old.email is distinct from new.email
                     or old.deleted_at is distinct from new.deleted_at)
  execute function app_private.appointment_reminders_on_customer_change();

-- A reminder's status follows its notification (sent, retried, dead, cancelled).
create or replace function app_private.appointment_reminder_follows_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.appointment_reminders
     set status = case
                    when new.status in ('sent', 'delivered') then 'sent'
                    when new.status in ('dead', 'bounced') then 'failed'
                    when new.status = 'cancelled' then 'cancelled'
                    else 'scheduled'
                  end,
         sent_at = new.sent_at
   where tenant_id = new.tenant_id and notification_id = new.id;
  return null;
end;
$$;

revoke all on function app_private.appointment_reminder_follows_notification() from public;

create trigger appointment_reminder_follows_notification
  after update of status on public.notifications
  for each row when (old.status is distinct from new.status and new.event_key = 'appointment.reminder')
  execute function app_private.appointment_reminder_follows_notification();

-- ── set_booking_policy: reminder_hours too ─────────────────────────────────
-- As in 20261207100000_booking_policies, plus reminder_hours (0–168). When the
-- reminder time in force changes, the upcoming appointments there get theirs
-- moved (or cancelled, for 0).
create or replace function public.set_booking_policy(p_tenant_id uuid, p_policy jsonb, p_branch_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_current public.booking_policies;
  v_before  public.booking_policies;
  v_after   public.booking_policies;
begin
  if p_policy is null or jsonb_typeof(p_policy) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_policy, array['min_advance_min', 'max_advance_days',
    'cancel_cutoff_hours', 'reschedule_cutoff_hours', 'max_reschedules', 'slot_interval_min', 'reminder_hours']);
  perform app_private.require_branch_permission(p_tenant_id, 'appointments.booking_policy.manage', p_branch_id);
  perform app_private.require_active_tenant(p_tenant_id);
  if p_branch_id is not null and not exists (
    select 1 from public.tenant_branches where tenant_id = p_tenant_id and id = p_branch_id and is_active
  ) then
    raise exception 'choose an active branch of this business' using errcode = '22023';
  end if;
  -- One change at a time per scope.
  perform pg_advisory_xact_lock(hashtextextended(
    'booking_policy:' || p_tenant_id::text || ':' || coalesce(p_branch_id::text, 'business'), 0));

  select * into v_current from public.booking_policies
  where tenant_id = p_tenant_id and branch_id is not distinct from p_branch_id and superseded_at is null;
  v_before := case when found then v_current else app_private.effective_booking_policy(p_tenant_id, p_branch_id) end;

  v_after := v_before;
  v_after.min_advance_min := coalesce(app_private.json_policy_number(p_policy -> 'min_advance_min',
    'min_advance_min', 0, 43200), v_before.min_advance_min);
  v_after.max_advance_days := coalesce(app_private.json_policy_number(p_policy -> 'max_advance_days',
    'max_advance_days', 1, 365), v_before.max_advance_days);
  v_after.cancel_cutoff_hours := coalesce(app_private.json_policy_number(p_policy -> 'cancel_cutoff_hours',
    'cancel_cutoff_hours', 0, 720), v_before.cancel_cutoff_hours);
  v_after.reschedule_cutoff_hours := coalesce(app_private.json_policy_number(p_policy -> 'reschedule_cutoff_hours',
    'reschedule_cutoff_hours', 0, 720), v_before.reschedule_cutoff_hours);
  v_after.max_reschedules := coalesce(app_private.json_policy_number(p_policy -> 'max_reschedules',
    'max_reschedules', 0, 20), v_before.max_reschedules);
  v_after.slot_interval_min := coalesce(app_private.json_policy_number(p_policy -> 'slot_interval_min',
    'slot_interval_min', 5, 60), v_before.slot_interval_min);
  v_after.reminder_hours := coalesce(app_private.json_policy_number(p_policy -> 'reminder_hours',
    'reminder_hours', 0, 168), v_before.reminder_hours);
  if v_after.slot_interval_min not in (5, 10, 15, 20, 30, 60) then
    raise exception 'slot_interval_min: use 5, 10, 15, 20, 30 or 60 minutes' using errcode = '22023';
  end if;
  if v_after.min_advance_min >= v_after.max_advance_days * 1440 then
    raise exception 'the earliest booking must come before the latest' using errcode = '22023';
  end if;

  -- Nothing changes: keep the current version.
  if v_current.id is not null
     and row(v_after.min_advance_min, v_after.max_advance_days, v_after.cancel_cutoff_hours,
             v_after.reschedule_cutoff_hours, v_after.max_reschedules, v_after.slot_interval_min,
             v_after.reminder_hours)
         = row(v_current.min_advance_min, v_current.max_advance_days, v_current.cancel_cutoff_hours,
               v_current.reschedule_cutoff_hours, v_current.max_reschedules, v_current.slot_interval_min,
               v_current.reminder_hours) then
    return v_current.id;
  end if;

  if v_current.id is not null then
    update public.booking_policies set superseded_at = now(), superseded_by = v_user where id = v_current.id;
  end if;
  v_after.id := gen_random_uuid();
  v_after.branch_id := p_branch_id;
  v_after.version := coalesce((select max(version) from public.booking_policies
                               where tenant_id = p_tenant_id and branch_id is not distinct from p_branch_id), 0) + 1;
  insert into public.booking_policies (id, tenant_id, branch_id, version, min_advance_min, max_advance_days,
    cancel_cutoff_hours, reschedule_cutoff_hours, max_reschedules, slot_interval_min, reminder_hours, created_by)
  values (v_after.id, p_tenant_id, p_branch_id, v_after.version, v_after.min_advance_min, v_after.max_advance_days,
    v_after.cancel_cutoff_hours, v_after.reschedule_cutoff_hours, v_after.max_reschedules,
    v_after.slot_interval_min, v_after.reminder_hours, v_user);

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'booking_policy.changed', 'booking_policy',
    v_after.id::text, jsonb_build_object('branch_id', p_branch_id, 'version', v_after.version,
      'before', jsonb_build_object('version', v_before.version, 'min_advance_min', v_before.min_advance_min,
        'max_advance_days', v_before.max_advance_days, 'cancel_cutoff_hours', v_before.cancel_cutoff_hours,
        'reschedule_cutoff_hours', v_before.reschedule_cutoff_hours, 'max_reschedules', v_before.max_reschedules,
        'slot_interval_min', v_before.slot_interval_min, 'reminder_hours', v_before.reminder_hours),
      'after', jsonb_build_object('min_advance_min', v_after.min_advance_min,
        'max_advance_days', v_after.max_advance_days, 'cancel_cutoff_hours', v_after.cancel_cutoff_hours,
        'reschedule_cutoff_hours', v_after.reschedule_cutoff_hours, 'max_reschedules', v_after.max_reschedules,
        'slot_interval_min', v_after.slot_interval_min, 'reminder_hours', v_after.reminder_hours)));

  if v_after.reminder_hours <> v_before.reminder_hours then
    perform app_private.sync_upcoming_reminders(p_tenant_id, p_branch_id);
  end if;
  return v_after.id;
end;
$$;

-- ── clear_booking_policy: reminders follow ─────────────────────────────────
create or replace function public.clear_booking_policy(p_tenant_id uuid, p_branch_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_current public.booking_policies;
begin
  if p_branch_id is null then
    raise exception 'the business''s own rules can be changed, not removed' using errcode = '22023';
  end if;
  perform app_private.require_branch_permission(p_tenant_id, 'appointments.booking_policy.manage', p_branch_id);
  perform app_private.require_active_tenant(p_tenant_id);
  perform pg_advisory_xact_lock(hashtextextended(
    'booking_policy:' || p_tenant_id::text || ':' || p_branch_id::text, 0));

  select * into v_current from public.booking_policies
  where tenant_id = p_tenant_id and branch_id = p_branch_id and superseded_at is null;
  if not found then
    return;
  end if;
  update public.booking_policies set superseded_at = now(), superseded_by = v_user where id = v_current.id;
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'booking_policy.cleared', 'booking_policy',
    v_current.id::text, jsonb_build_object('branch_id', p_branch_id, 'version', v_current.version));

  if v_current.reminder_hours
     <> (app_private.effective_booking_policy(p_tenant_id, p_branch_id)).reminder_hours then
    perform app_private.sync_upcoming_reminders(p_tenant_id, p_branch_id);
  end if;
end;
$$;

-- ── Template (English) ─────────────────────────────────────────────────────
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('appointment.reminder', 'email', 'en',
   'Reminder: your appointment on {{date}} at {{time}}',
   E'Hi {{customer_name}},\n\nThis is a reminder of your appointment at {{business_name}}.\n\nWhen: {{date}} at {{time}}\nWhere: {{branch_name}}\nServices: {{services}}\n\n{{contact}}\n\nSee you soon,\n{{business_name}}');

-- ── Appointments booked before this migration ──────────────────────────────
-- Upcoming ones get their reminder now, as if just booked.
select app_private.sync_appointment_reminders(a.tenant_id, a.id)
from public.appointments a
where a.status in ('booked', 'confirmed') and a.start_at > now()
order by a.start_at, a.id;
