-- Phase 10 · Task 10.7: refund policies for booking deposits (FR-APT-16).
--
-- The booking rules say how much of a paid deposit goes back when the visit
-- doesn't happen:
--   cancel_refund_percent       cancelled at least cancel_cutoff_hours before
--                               the start (default 100: in full)
--   late_cancel_refund_percent  cancelled later (default 0; at most the above)
--   no_show_refund_percent      marked a no-show (default 0)
-- A booking keeps the rules it was made under (booking_policy_id): the ones
-- its customer was shown before paying (portal_business).
--
-- Cancelling or marking a no-show (set_appointment_status) works the refund
-- out there and then: the deposit becomes 'refunding' with its refund_amount.
-- The app refunds it from the business's Razorpay account straight after
-- (deposit_refunds_due), then record_deposit_refund: 'refunded', and the
-- customer is emailed (booking.deposit_refund). What the app couldn't refund
-- then, the deposit job (every 5 minutes) tries again. Under ₹1 back
-- (Razorpay's least), the business keeps it all. Staff who can refund
-- (core.refund.create) may refund it in full instead (refund_in_full: the
-- business called it off).
--
-- A booking cancelled while its deposit is still to pay: the deposit ends
-- (expired), so a payment that comes after is refunded in full, as one after
-- the time to pay (settle_deposit: late).
--
-- What the business kept comes off the bill if the visit happens after all (a
-- no-show checked in later): invoice_appointment.
--
-- Error codes: 22023 invalid input · 42501 refund_in_full without
-- core.refund.create · MZ008 disconnecting while refunds are due.

-- ── booking_policies: the refund rules ─────────────────────────────────────
alter table public.booking_policies
  add column cancel_refund_percent      smallint not null default 100,
  add column late_cancel_refund_percent smallint not null default 0,
  add column no_show_refund_percent     smallint not null default 0,
  add constraint booking_policies_refund_check check (
    cancel_refund_percent between 0 and 100
    and late_cancel_refund_percent between 0 and cancel_refund_percent
    and no_show_refund_percent between 0 and 100
  );

comment on column public.booking_policies.cancel_refund_percent is
  'Share of a paid deposit refunded when cancelled at least cancel_cutoff_hours before the start (Task 10.7).';
comment on column public.booking_policies.late_cancel_refund_percent is
  'Share of a paid deposit refunded when cancelled later than that (at most cancel_refund_percent).';
comment on column public.booking_policies.no_show_refund_percent is
  'Share of a paid deposit refunded when the booking is marked a no-show.';

-- The built-in rules: refunds too. Keep in step with BOOKING_POLICY_DEFAULTS.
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
  v_row.online_booking := false;
  v_row.deposit_type := 'none';
  v_row.deposit_value := 0;
  v_row.cancel_refund_percent := 100;
  v_row.late_cancel_refund_percent := 0;
  v_row.no_show_refund_percent := 0;
  return v_row;
end;
$$;

-- ── set_booking_policy: the refund rules too ───────────────────────────────
-- As in 20261230090000_booking_deposits, plus cancel_refund_percent,
-- late_cancel_refund_percent (at most the first) and no_show_refund_percent:
-- whole percentages from 0 to 100.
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
    'cancel_cutoff_hours', 'reschedule_cutoff_hours', 'max_reschedules', 'slot_interval_min', 'reminder_hours',
    'online_booking', 'deposit_type', 'deposit_value', 'cancel_refund_percent', 'late_cancel_refund_percent',
    'no_show_refund_percent']);
  if jsonb_typeof(p_policy -> 'online_booking') not in ('boolean', 'null') then
    raise exception 'online_booking: use true or false' using errcode = '22023';
  end if;
  if jsonb_typeof(p_policy -> 'deposit_type') is not null and jsonb_typeof(p_policy -> 'deposit_type') <> 'null'
     and (jsonb_typeof(p_policy -> 'deposit_type') <> 'string'
          or p_policy ->> 'deposit_type' not in ('none', 'fixed', 'percent')) then
    raise exception 'deposit_type: use none, fixed or percent' using errcode = '22023';
  end if;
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
  v_after.online_booking := coalesce((p_policy ->> 'online_booking')::boolean, v_before.online_booking);
  v_after.cancel_refund_percent := coalesce(app_private.json_policy_number(p_policy -> 'cancel_refund_percent',
    'cancel_refund_percent', 0, 100), v_before.cancel_refund_percent);
  v_after.late_cancel_refund_percent := coalesce(app_private.json_policy_number(
    p_policy -> 'late_cancel_refund_percent', 'late_cancel_refund_percent', 0, 100),
    v_before.late_cancel_refund_percent);
  v_after.no_show_refund_percent := coalesce(app_private.json_policy_number(p_policy -> 'no_show_refund_percent',
    'no_show_refund_percent', 0, 100), v_before.no_show_refund_percent);
  if v_after.late_cancel_refund_percent > v_after.cancel_refund_percent then
    raise exception 'late_cancel_refund_percent: a late cancellation can''t get back more than an early one'
      using errcode = '22023';
  end if;
  if v_after.slot_interval_min not in (5, 10, 15, 20, 30, 60) then
    raise exception 'slot_interval_min: use 5, 10, 15, 20, 30 or 60 minutes' using errcode = '22023';
  end if;
  if v_after.min_advance_min >= v_after.max_advance_days * 1440 then
    raise exception 'the earliest booking must come before the latest' using errcode = '22023';
  end if;

  -- The deposit: a new kind needs its value; none has none.
  v_after.deposit_type := coalesce(p_policy ->> 'deposit_type', v_before.deposit_type);
  v_after.deposit_value := case
    when v_after.deposit_type = 'none' then 0
    when jsonb_typeof(p_policy -> 'deposit_value') is not null and jsonb_typeof(p_policy -> 'deposit_value') <> 'null'
      then app_private.json_money(p_policy -> 'deposit_value')
    when v_after.deposit_type = v_before.deposit_type then v_before.deposit_value
  end;
  if v_after.deposit_type = 'fixed'
     and (v_after.deposit_value is null or v_after.deposit_value not between 1 and 1000000) then
    raise exception 'deposit_value: enter an amount from 1 to 10,00,000' using errcode = '22023';
  end if;
  if v_after.deposit_type = 'percent'
     and (v_after.deposit_value is null or v_after.deposit_value not between 1 and 100
          or v_after.deposit_value <> round(v_after.deposit_value)) then
    raise exception 'deposit_value: enter a whole percentage from 1 to 100' using errcode = '22023';
  end if;
  if v_after.deposit_type <> 'none'
     and row(v_after.deposit_type, v_after.deposit_value) is distinct from row(v_before.deposit_type, v_before.deposit_value) then
    -- Not while the account is being disconnected.
    perform pg_advisory_xact_lock(hashtextextended('payment_account:' || p_tenant_id::text, 0));
    if not exists (select 1 from public.tenant_payment_accounts where tenant_id = p_tenant_id) then
      raise exception 'deposits need a Razorpay account: connect one in Settings, Online payments'
        using errcode = 'MZ008';
    end if;
  end if;

  -- Nothing changes: keep the current version.
  if v_current.id is not null
     and row(v_after.min_advance_min, v_after.max_advance_days, v_after.cancel_cutoff_hours,
             v_after.reschedule_cutoff_hours, v_after.max_reschedules, v_after.slot_interval_min,
             v_after.reminder_hours, v_after.online_booking, v_after.deposit_type, v_after.deposit_value,
             v_after.cancel_refund_percent, v_after.late_cancel_refund_percent, v_after.no_show_refund_percent)
         = row(v_current.min_advance_min, v_current.max_advance_days, v_current.cancel_cutoff_hours,
               v_current.reschedule_cutoff_hours, v_current.max_reschedules, v_current.slot_interval_min,
               v_current.reminder_hours, v_current.online_booking, v_current.deposit_type,
               v_current.deposit_value, v_current.cancel_refund_percent, v_current.late_cancel_refund_percent,
               v_current.no_show_refund_percent) then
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
    cancel_cutoff_hours, reschedule_cutoff_hours, max_reschedules, slot_interval_min, reminder_hours,
    online_booking, deposit_type, deposit_value, cancel_refund_percent, late_cancel_refund_percent,
    no_show_refund_percent, created_by)
  values (v_after.id, p_tenant_id, p_branch_id, v_after.version, v_after.min_advance_min, v_after.max_advance_days,
    v_after.cancel_cutoff_hours, v_after.reschedule_cutoff_hours, v_after.max_reschedules,
    v_after.slot_interval_min, v_after.reminder_hours, v_after.online_booking, v_after.deposit_type,
    v_after.deposit_value, v_after.cancel_refund_percent, v_after.late_cancel_refund_percent,
    v_after.no_show_refund_percent, v_user);

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'booking_policy.changed', 'booking_policy',
    v_after.id::text, jsonb_build_object('branch_id', p_branch_id, 'version', v_after.version,
      'before', jsonb_build_object('version', v_before.version, 'min_advance_min', v_before.min_advance_min,
        'max_advance_days', v_before.max_advance_days, 'cancel_cutoff_hours', v_before.cancel_cutoff_hours,
        'reschedule_cutoff_hours', v_before.reschedule_cutoff_hours, 'max_reschedules', v_before.max_reschedules,
        'slot_interval_min', v_before.slot_interval_min, 'reminder_hours', v_before.reminder_hours,
        'online_booking', v_before.online_booking, 'deposit_type', v_before.deposit_type,
        'deposit_value', v_before.deposit_value, 'cancel_refund_percent', v_before.cancel_refund_percent,
        'late_cancel_refund_percent', v_before.late_cancel_refund_percent,
        'no_show_refund_percent', v_before.no_show_refund_percent),
      'after', jsonb_build_object('min_advance_min', v_after.min_advance_min,
        'max_advance_days', v_after.max_advance_days, 'cancel_cutoff_hours', v_after.cancel_cutoff_hours,
        'reschedule_cutoff_hours', v_after.reschedule_cutoff_hours, 'max_reschedules', v_after.max_reschedules,
        'slot_interval_min', v_after.slot_interval_min, 'reminder_hours', v_after.reminder_hours,
        'online_booking', v_after.online_booking, 'deposit_type', v_after.deposit_type,
        'deposit_value', v_after.deposit_value, 'cancel_refund_percent', v_after.cancel_refund_percent,
        'late_cancel_refund_percent', v_after.late_cancel_refund_percent,
        'no_show_refund_percent', v_after.no_show_refund_percent)));

  if v_after.reminder_hours <> v_before.reminder_hours then
    perform app_private.sync_upcoming_reminders(p_tenant_id, p_branch_id);
  end if;
  return v_after.id;
end;
$$;

-- ── appointment_deposits: refunds under the rules ──────────────────────────
alter table public.appointment_deposits
  add column refund_amount       numeric(12, 2),
  add column refund_reason       text,
  add column refund_requested_at timestamptz;

-- Refunded before this: payments after the time to pay, in full.
update public.appointment_deposits
set refund_amount = amount, refund_reason = 'late', refund_requested_at = refunded_at
where status = 'refunded';

alter table public.appointment_deposits
  drop constraint appointment_deposits_status_check,
  drop constraint appointment_deposits_paid,
  add constraint appointment_deposits_status_check
    check (status in ('pending', 'paid', 'expired', 'refunding', 'refunded')),
  add constraint appointment_deposits_paid check (
    (status in ('paid', 'refunding', 'refunded')) = (payment_id is not null and paid_at is not null)
  ),
  add constraint appointment_deposits_refund check (
    (status in ('refunding', 'refunded'))
      = (refund_amount is not null and refund_reason is not null and refund_requested_at is not null)
  ),
  add constraint appointment_deposits_refund_amount check (refund_amount between 1 and amount),
  add constraint appointment_deposits_refund_reason_check
    check (refund_reason in ('late', 'cancelled', 'late_cancel', 'no_show', 'business'));

comment on column public.appointment_deposits.status is
  'pending: to pay by expires_at · paid · expired: not paid in time, or the booking ended first · refunding: '
  'a refund under the booking rules is to be made (refund_amount) · refunded.';
comment on column public.appointment_deposits.refund_reason is
  'late: paid after the time to pay (in full) · cancelled · late_cancel: after the cut-off · no_show · '
  'business: refunded in full by staff.';

-- What the job refunds.
create index appointment_deposits_refunding_idx on public.appointment_deposits (refund_requested_at)
  where status = 'refunding';

grant select (refund_amount, refund_reason, refund_requested_at) on public.appointment_deposits to authenticated;

-- "₹1,500.00" (another currency: "USD 1,500.00").
create or replace function app_private.deposit_money(p_amount numeric, p_currency text)
returns text
language sql
stable
set search_path = ''
as $$
  select case p_currency when 'INR' then '₹' else p_currency || ' ' end || to_char(p_amount, 'FM99G99G99G990D00')
$$;

revoke all on function app_private.deposit_money(numeric, text) from public;

-- ── When the visit won't happen ────────────────────────────────────────────
-- Called as the appointment (as it was, p_appointment) is cancelled or marked
-- a no-show (p_status). A deposit still to pay ends; a paid one is refunded
-- as the rules it was booked under say (p_late: cancelled after the cut-off),
-- or in full (p_in_full). Returns what to add to the status change's audit.
create or replace function app_private.end_appointment_deposit(
  p_appointment public.appointments, p_status text, p_late boolean, p_in_full boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dep     public.appointment_deposits;
  v_policy  public.booking_policies;
  v_reason  text;
  v_percent integer;
  v_amount  numeric;
begin
  select * into v_dep from public.appointment_deposits
  where tenant_id = p_appointment.tenant_id and appointment_id = p_appointment.id
  for update;
  if not found then
    return '{}'::jsonb;
  end if;
  if v_dep.status = 'pending' then
    update public.appointment_deposits set status = 'expired' where id = v_dep.id;
    return jsonb_build_object('deposit', 'not_paid');
  end if;
  if v_dep.status <> 'paid' then
    return '{}'::jsonb;
  end if;

  v_policy := app_private.appointment_booking_policy(p_appointment);
  v_reason := case when p_in_full then 'business'
                   when p_status = 'no_show' then 'no_show'
                   when p_late then 'late_cancel'
                   else 'cancelled' end;
  v_percent := case v_reason
                 when 'business' then 100
                 when 'no_show' then v_policy.no_show_refund_percent
                 when 'late_cancel' then v_policy.late_cancel_refund_percent
                 else v_policy.cancel_refund_percent end;
  v_amount := round(v_dep.amount * v_percent / 100, 2);
  if v_amount < 1 then
    return jsonb_build_object('deposit_kept', v_dep.amount);
  end if;

  update public.appointment_deposits
  set status = 'refunding', refund_amount = v_amount, refund_reason = v_reason, refund_requested_at = now()
  where id = v_dep.id;
  return jsonb_build_object('deposit_refund', v_amount, 'deposit_kept', v_dep.amount - v_amount);
end;
$$;

revoke all on function app_private.end_appointment_deposit(public.appointments, text, boolean, boolean) from public;

-- ── set_appointment_status: the deposit too ────────────────────────────────
-- As in 20261207140000_appointment_status, plus: p_change.refund_in_full
-- (true: refund the deposit in full, when cancelling or marking a no-show;
-- needs core.refund.create in the branch). A cancellation or no-show ends the
-- deposit (end_appointment_deposit).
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
  v_in_full  boolean := false;
  v_deposit  jsonb := '{}'::jsonb;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if p_change is null or jsonb_typeof(p_change) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_change, array['status', 'version', 'reason', 'refund_in_full']);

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
  if p_change ? 'refund_in_full' and jsonb_typeof(p_change -> 'refund_in_full') not in ('boolean', 'null') then
    raise exception 'refund_in_full: use true or false' using errcode = '22023';
  end if;
  v_in_full := coalesce((p_change ->> 'refund_in_full')::boolean, false);
  if v_in_full and v_status not in ('cancelled', 'no_show') then
    raise exception 'refund_in_full: only when cancelling or marking a no-show' using errcode = '22023';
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
  if v_in_full then
    perform app_private.require_branch_permission(v_appt.tenant_id, 'core.refund.create', v_appt.branch_id);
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

  if v_status in ('cancelled', 'no_show') then
    v_deposit := app_private.end_appointment_deposit(v_appt, v_status, v_late, v_in_full);
  end if;

  perform app_private.record_audit(v_appt.tenant_id, 'user', v_user, 'appointment.status_changed', 'appointment',
    v_appt.id::text,
    jsonb_build_object('from', v_appt.status, 'to', v_status)
      || case when v_reason is not null then jsonb_build_object('reason', v_reason) else '{}'::jsonb end
      || case when v_late then jsonb_build_object('late', true) else '{}'::jsonb end
      || v_deposit);
end;
$$;

-- ── settle_deposit: refunding, and bookings ended before paying ────────────
-- As in 20261230090000_booking_deposits, plus: another payment of a deposit
-- being refunded is a duplicate, and a payment for a booking that was
-- cancelled (or missed) before it came is late (refunded in full).
create or replace function public.settle_deposit(p_deposit_id uuid, p_payment jsonb default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dep      public.appointment_deposits;
  v_status   text;
  v_pay_id   text;
  v_minor    bigint;
  v_currency text;
begin
  select * into v_dep from public.appointment_deposits where id = p_deposit_id for update;
  if not found then
    raise exception 'deposit not found' using errcode = 'P0002';
  end if;
  update public.appointment_deposits set checked_at = now() where id = v_dep.id;

  if p_payment is null or jsonb_typeof(p_payment) = 'null' then
    if v_dep.status = 'pending' and v_dep.expires_at <= now() then
      perform app_private.expire_deposit(v_dep);
      return 'expired';
    end if;
    return v_dep.status;
  end if;

  if jsonb_typeof(p_payment) <> 'object' or nullif(btrim(p_payment ->> 'id'), '') is null then
    raise exception 'payment: expected { id, amount_minor, currency, method }' using errcode = '22023';
  end if;
  v_pay_id := btrim(p_payment ->> 'id');
  if v_pay_id = v_dep.payment_id then
    return v_dep.status;
  end if;
  if v_dep.status in ('paid', 'refunding', 'refunded') then
    return 'duplicate';
  end if;
  v_minor := case when jsonb_typeof(p_payment -> 'amount_minor') = 'number' then (p_payment ->> 'amount_minor')::bigint end;
  v_currency := upper(p_payment ->> 'currency');
  if v_minor is distinct from (v_dep.amount * 100)::bigint or v_currency is distinct from v_dep.currency then
    return 'mismatch';
  end if;

  -- The booking was cancelled (or missed) before it came: refunded in full.
  -- Expired but kept (confirmed meanwhile): still taken.
  if v_dep.status in ('pending', 'expired') then
    select a.status into v_status from public.appointments a
    where a.tenant_id = v_dep.tenant_id and a.id = v_dep.appointment_id;
    if v_status in ('cancelled', 'no_show') then
      if v_dep.status = 'pending' then
        update public.appointment_deposits set status = 'expired' where id = v_dep.id;
      end if;
      return 'late';
    end if;
  end if;

  update public.appointment_deposits
  set status = 'paid', payment_id = v_pay_id, payment_method = nullif(btrim(p_payment ->> 'method'), ''),
      paid_at = now()
  where id = v_dep.id;
  perform app_private.record_audit(v_dep.tenant_id, 'system', null, 'appointment.deposit_paid', 'appointment',
    v_dep.appointment_id::text, jsonb_build_object('deposit_id', v_dep.id, 'amount', v_dep.amount,
      'currency', v_dep.currency, 'payment_id', v_pay_id));
  perform app_private.portal_booking_notices(v_dep.tenant_id, v_dep.appointment_id, v_dep.contact_name,
                                             v_dep.contact_email);
  return 'paid';
end;
$$;

-- ── record_deposit_refund: refunds under the rules ─────────────────────────
-- A refund the app made. Of the deposit's own payment while it is refunding
-- (the booking rules): refunded, and the customer is emailed. Of a payment
-- after the time to pay (settle_deposit said late): refunded in full, as in
-- 20261230090000_booking_deposits. Others (duplicate, mismatch): audited.
create or replace function public.record_deposit_refund(p_deposit_id uuid, p_payment_id text, p_refund_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dep     public.appointment_deposits;
  v_appt    public.appointments;
  v_payload jsonb;
  v_payment text := btrim(p_payment_id);
  v_refund  text := btrim(p_refund_id);
  v_kind    text;
begin
  if nullif(v_payment, '') is null or nullif(v_refund, '') is null then
    raise exception 'payment_id and refund_id: required' using errcode = '22023';
  end if;
  select * into v_dep from public.appointment_deposits where id = p_deposit_id for update;
  if not found then
    raise exception 'deposit not found' using errcode = 'P0002';
  end if;

  v_kind := case
    when v_dep.status = 'refunding' and v_payment = v_dep.payment_id then 'rules'
    when v_dep.status = 'expired' then 'late'
  end;
  perform app_private.record_audit(v_dep.tenant_id, 'system', null, 'appointment.deposit_refunded', 'appointment',
    v_dep.appointment_id::text,
    jsonb_build_object('deposit_id', v_dep.id, 'payment_id', v_payment, 'refund_id', v_refund,
      'reason', case v_kind when 'rules' then v_dep.refund_reason when 'late' then 'late' else 'extra' end)
      || case when v_kind = 'rules' then jsonb_build_object('amount', v_dep.refund_amount) else '{}'::jsonb end);
  if v_kind is null then
    return;
  end if;

  if v_kind = 'rules' then
    update public.appointment_deposits set status = 'refunded', refund_id = v_refund, refunded_at = now()
    where id = v_dep.id
    returning * into v_dep;
  else
    update public.appointment_deposits
    set status = 'refunded', payment_id = v_payment, paid_at = now(), refund_id = v_refund, refunded_at = now(),
        refund_amount = amount, refund_reason = 'late', refund_requested_at = now()
    where id = v_dep.id
    returning * into v_dep;
  end if;
  if v_dep.contact_email is null then
    return;
  end if;

  select * into v_appt from public.appointments where tenant_id = v_dep.tenant_id and id = v_dep.appointment_id;
  v_payload := app_private.appointment_reminder_payload(v_appt) || jsonb_build_object(
    'customer_name', v_dep.contact_name,
    'amount', app_private.deposit_money(v_dep.amount, v_dep.currency));
  if v_kind = 'late' then
    perform app_private.enqueue_notification(v_dep.tenant_id, 'booking.deposit_refunded', 'email', null,
      v_dep.contact_email, v_payload, p_dedupe_key => 'booking.deposit_refunded:' || v_dep.id);
    return;
  end if;

  v_payload := v_payload || jsonb_build_object(
    'refunded', case when v_dep.refund_amount = v_dep.amount
                     then 'your deposit of ' || app_private.deposit_money(v_dep.amount, v_dep.currency) || ' in full'
                     else app_private.deposit_money(v_dep.refund_amount, v_dep.currency) || ' of your deposit of '
                          || app_private.deposit_money(v_dep.amount, v_dep.currency) end,
    'outcome', case v_dep.refund_reason
                 when 'no_show' then 'was marked as missed'
                 when 'business' then 'was cancelled by us'
                 else 'was cancelled' end,
    'contact', case when nullif(btrim(v_payload ->> 'branch_phone'), '') is not null
                    then 'Any questions? Call us on ' || btrim(v_payload ->> 'branch_phone') || '.'
                    else 'Any questions? Please contact us.' end);
  perform app_private.enqueue_notification(v_dep.tenant_id, 'booking.deposit_refund', 'email', null,
    v_dep.contact_email, v_payload, p_dedupe_key => 'booking.deposit_refund:' || v_dep.id);
end;
$$;

-- ── The refunds to make ────────────────────────────────────────────────────
-- [{ id, tenant_id, payment_id, amount, currency, reason }], oldest first.
-- With p_appointment_id (and its p_tenant_id): that booking's, straight after
-- it ended. Without: those still to make a minute on (the deposit job).
create or replace function public.deposit_refunds_due(
  p_limit integer default 100, p_tenant_id uuid default null, p_appointment_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'tenant_id', x.tenant_id, 'payment_id', x.payment_id,
                                               'amount', x.refund_amount, 'currency', x.currency,
                                               'reason', x.refund_reason)
                            order by x.refund_requested_at), '[]'::jsonb)
  from (
    select d.id, d.tenant_id, d.payment_id, d.refund_amount, d.currency, d.refund_reason, d.refund_requested_at
    from public.appointment_deposits d
    where d.status = 'refunding'
      and case when p_appointment_id is null then d.refund_requested_at <= now() - interval '1 minute'
               else d.tenant_id = p_tenant_id and d.appointment_id = p_appointment_id end
    order by d.refund_requested_at
    limit least(greatest(coalesce(p_limit, 100), 1), 500)
  ) x
$$;

-- ── disconnect_payment_account: not while refunds are due ──────────────────
create or replace function public.disconnect_payment_account(p_tenant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row  public.tenant_payment_accounts;
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.settings.manage');
  perform pg_advisory_xact_lock(hashtextextended('payment_account:' || p_tenant_id::text, 0));
  select * into v_row from public.tenant_payment_accounts where tenant_id = p_tenant_id for update;
  if not found then
    raise exception 'no Razorpay account is connected' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.booking_policies
             where tenant_id = p_tenant_id and superseded_at is null and deposit_type <> 'none') then
    raise exception 'the booking rules ask for deposits: turn them off first' using errcode = 'MZ008';
  end if;
  if exists (select 1 from public.appointment_deposits where tenant_id = p_tenant_id and status = 'pending') then
    raise exception 'customers are paying deposits now: try again in 15 minutes' using errcode = 'MZ008';
  end if;
  if exists (select 1 from public.appointment_deposits where tenant_id = p_tenant_id and status = 'refunding') then
    raise exception 'deposits are being refunded: try again in a few minutes' using errcode = 'MZ008';
  end if;

  delete from public.tenant_payment_accounts where tenant_id = p_tenant_id;
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'payment_account.disconnected', 'payment_account',
    p_tenant_id::text, jsonb_build_object('provider', v_row.provider, 'key_id', v_row.key_id));
end;
$$;

-- ── portal_business: the refund rules with the deposit ─────────────────────
-- As in 20261230090000_booking_deposits; each branch's deposit also has its
-- refunds: { cancel_cutoff_hours, cancel, late_cancel, no_show } (percent).
create or replace function public.portal_business(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_account boolean := exists (select 1 from public.tenant_payment_accounts where tenant_id = p_tenant_id);
begin
  if not app_private.portal_open(p_tenant_id) then
    return null;
  end if;
  return (
    select jsonb_build_object(
      'name', t.display_name,
      'currency', coalesce(s.currency, 'INR'),
      'branches', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', b.id, 'name', b.name, 'address', b.address, 'phone', b.phone,
                 'time_zone', app_private.branch_time_zone(p_tenant_id, b.id), 'services', x.services,
                 'deposit', case when v_account and p.deposit_type <> 'none'
                                 then jsonb_build_object('type', p.deposit_type, 'value', p.deposit_value,
                                        'refunds', jsonb_build_object(
                                          'cancel_cutoff_hours', p.cancel_cutoff_hours,
                                          'cancel', p.cancel_refund_percent,
                                          'late_cancel', p.late_cancel_refund_percent,
                                          'no_show', p.no_show_refund_percent)) end)
               order by b.is_default desc, b.name, b.id)
        from public.tenant_branches b
        cross join lateral (select app_private.portal_branch_services(p_tenant_id, b.id) as services) x
        cross join lateral app_private.effective_booking_policy(p_tenant_id, b.id) p
        where b.tenant_id = p_tenant_id
          and app_private.portal_branch_open(p_tenant_id, b.id)
          and jsonb_array_length(x.services) > 0
      ), '[]'::jsonb))
    from public.tenants t
    left join public.tenant_settings s on s.tenant_id = t.id
    where t.id = p_tenant_id
  );
end;
$$;

-- ── portal_booking_result: the refund ──────────────────────────────────────
-- As in 20261230090000_booking_deposits; the deposit also has refund_amount
-- and refund_reason (null until refunding).
create or replace function app_private.portal_booking_result(p_tenant_id uuid, p_appointment_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', a.id, 'status', a.status, 'start_at', a.start_at, 'end_at', a.end_at,
    'local_start', a.start_at at time zone app_private.branch_time_zone(a.tenant_id, a.branch_id),
    'staff_name', s.display_name,
    'business_name', (select t.display_name from public.tenants t where t.id = a.tenant_id),
    'service_name', (select string_agg(v.name, ', ' order by l.position)
                     from public.appointment_services l
                     join public.services v on v.tenant_id = l.tenant_id and v.id = l.service_id
                     where l.tenant_id = a.tenant_id and l.appointment_id = a.id),
    'deposit', (select jsonb_build_object('id', d.id, 'amount', d.amount, 'currency', d.currency,
                                          'status', d.status, 'expires_at', d.expires_at, 'order_id', d.order_id,
                                          'refund_amount', d.refund_amount, 'refund_reason', d.refund_reason)
                from public.appointment_deposits d
                where d.tenant_id = a.tenant_id and d.appointment_id = a.id))
  from public.appointments a
  left join public.staff s on s.tenant_id = a.tenant_id and s.id = a.primary_staff_id
  where a.tenant_id = p_tenant_id and a.id = p_appointment_id
$$;

-- ── invoice_appointment: what was kept comes off the bill ──────────────────
-- As in 20261230090000_booking_deposits; a deposit partly refunded (a no-show
-- that came after all) comes off the bill less what was refunded.
create or replace function public.invoice_appointment(p_appointment_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_appt     public.appointments;
  v_version  integer;
  v_invoice  public.invoices;
  v_line     public.appointment_services;
  v_service  public.services;
  v_lines    jsonb := '[]'::jsonb;
  v_customer uuid;
  v_tz       text;
  v_id       uuid;
  v_deposit  public.appointment_deposits;
  v_amount   numeric;
  v_payment  uuid;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_data, array['version', 'discount', 'discount_approval_code', 'notes']);

  -- Locked: two at once bill it once (the second finds the first's invoice).
  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if not found then
    raise exception 'appointment not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_appt.tenant_id, 'appointments.appointment.update', v_appt.branch_id);
  perform app_private.require_branch_permission(v_appt.tenant_id, 'core.invoice.create', v_appt.branch_id);
  perform app_private.require_active_tenant(v_appt.tenant_id);

  if p_data -> 'version' is null
     or not app_private.json_whole_number_between(p_data -> 'version', 1, 999999) then
    raise exception 'version: send the version you read' using errcode = '22023';
  end if;
  v_version := (p_data ->> 'version')::integer;

  select * into v_invoice from public.invoices
  where tenant_id = v_appt.tenant_id and source_type = 'appointment' and source_id = v_appt.id
    and status <> 'cancelled';
  if found then
    return jsonb_build_object('created', false, 'id', v_invoice.id, 'invoice_number', v_invoice.invoice_number,
      'status', v_invoice.status, 'grand_total', v_invoice.grand_total);
  end if;

  if v_version <> v_appt.version then
    raise exception 'this appointment was changed meanwhile; reload it' using errcode = 'MZ023';
  end if;
  if v_appt.status in ('cancelled', 'no_show') then
    raise exception 'this appointment is %, so it can''t be billed',
      case v_appt.status when 'no_show' then 'a no-show' else v_appt.status end
      using errcode = 'MZ025';
  end if;
  v_tz := app_private.branch_time_zone(v_appt.tenant_id, v_appt.branch_id);
  if (v_appt.start_at at time zone v_tz)::date > (now() at time zone v_tz)::date then
    raise exception 'it can be billed from the day of the appointment' using errcode = 'MZ025';
  end if;

  for v_line in
    select * from public.appointment_services
    where tenant_id = v_appt.tenant_id and appointment_id = v_appt.id
    order by position
  loop
    select * into v_service from public.services
    where tenant_id = v_appt.tenant_id and id = v_line.service_id;
    v_lines := v_lines || jsonb_build_array(jsonb_strip_nulls(
      case
        when v_service.deleted_at is null
             and not exists (select 1 from public.service_branches sb
                             where sb.service_id = v_service.id and sb.branch_id = v_appt.branch_id
                               and not sb.is_offered)
          then jsonb_build_object('service_id', v_service.id)
        else jsonb_build_object('description', v_service.name, 'tax_rate_id', v_service.tax_rate_id,
               'price_includes_tax', v_service.price_includes_tax, 'hsn_sac', v_service.sac_code)
      end
      || jsonb_build_object('qty', 1, 'unit_price', v_line.price,
           'staff_id', (select s.id from public.staff s
                        where s.tenant_id = v_appt.tenant_id and s.id = v_line.staff_id and s.is_active))));
  end loop;

  -- A customer since deleted: billed without one.
  select c.id into v_customer from public.customers c
  where c.tenant_id = v_appt.tenant_id and c.id = v_appt.customer_id and c.deleted_at is null;

  if v_appt.status <> 'completed' then
    perform public.set_appointment_status(v_appt.id,
      jsonb_build_object('status', 'completed', 'version', v_appt.version));
  end if;

  v_id := public.create_invoice(v_appt.tenant_id, jsonb_strip_nulls(jsonb_build_object(
    'branch_id', v_appt.branch_id,
    'customer_id', v_customer,
    'lines', v_lines,
    'notes', p_data -> 'notes',
    'discount', p_data -> 'discount',
    'discount_approval_code', p_data -> 'discount_approval_code')));

  update public.invoices set source_type = 'appointment', source_id = v_appt.id
  where id = v_id
  returning * into v_invoice;

  -- The deposit paid online (Task 10.6), less what was refunded (10.7),
  -- unless it is on a bill already.
  select * into v_deposit from public.appointment_deposits
  where tenant_id = v_appt.tenant_id and appointment_id = v_appt.id
    and status in ('paid', 'refunding', 'refunded') and amount > coalesce(refund_amount, 0)
  for update;
  if found and (v_deposit.invoice_payment_id is null or exists (
    select 1 from public.payments p where p.id = v_deposit.invoice_payment_id and p.status = 'reversed'
  )) then
    v_amount := least(v_deposit.amount - coalesce(v_deposit.refund_amount, 0),
                      v_invoice.grand_total - v_invoice.amount_paid);
    if v_amount > 0 then
      insert into public.payments (tenant_id, branch_id, invoice_id, customer_id, batch_id, method, amount,
                                   provider, reference, notes, received_at, received_on, received_by)
      values (v_invoice.tenant_id, v_invoice.branch_id, v_invoice.id, v_invoice.customer_id, gen_random_uuid(),
              'online', v_amount, 'razorpay', v_deposit.payment_id, 'Deposit paid online when booking',
              v_deposit.paid_at, (v_deposit.paid_at at time zone coalesce(
                (select s.timezone from public.tenant_settings s where s.tenant_id = v_invoice.tenant_id),
                'Asia/Kolkata'))::date,
              v_user)
      returning id into v_payment;
      update public.invoices
      set amount_paid = amount_paid + v_amount,
          status = case when amount_paid + v_amount >= grand_total then 'paid' else 'partially_paid' end,
          version = version + 1, updated_by = v_user
      where id = v_invoice.id
      returning * into v_invoice;
      update public.appointment_deposits set invoice_payment_id = v_payment where id = v_deposit.id;
    end if;
  end if;

  perform app_private.record_audit(v_appt.tenant_id, 'user', v_user, 'appointment.invoiced', 'appointment',
    v_appt.id::text,
    jsonb_build_object('invoice_id', v_invoice.id, 'invoice_number', v_invoice.invoice_number,
      'grand_total', v_invoice.grand_total)
      || case when v_payment is not null then jsonb_build_object('deposit', v_amount) else '{}'::jsonb end);

  return jsonb_build_object('created', true, 'id', v_invoice.id, 'invoice_number', v_invoice.invoice_number,
    'status', v_invoice.status, 'grand_total', v_invoice.grand_total);
end;
$$;

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.deposit_refunds_due(integer, uuid, uuid) from public, anon, authenticated;
grant execute on function public.deposit_refunds_due(integer, uuid, uuid) to service_role;

-- ── Templates (English) ────────────────────────────────────────────────────
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('booking.deposit_refund', 'email', 'en',
   'Your deposit to {{business_name}} has been refunded',
   E'Hi {{customer_name}},\n\nYour booking for {{services}} on {{date}} at {{time}} {{outcome}}, so we have refunded {{refunded}}. Your bank usually shows it within 5 to 7 working days.\n\n{{contact}}\n\n{{business_name}}');
