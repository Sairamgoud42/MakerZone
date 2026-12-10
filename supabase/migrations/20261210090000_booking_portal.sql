-- Task 7.11 (server side): the public booking portal (FR-APT-13, MVP guest booking).
--
--   A customer books one service on the business's own site without an
--   account: branch → service → staff member (or anyone) → a free time → name,
--   phone, email (optional). The booking arrives as source 'online', status
--   'booked': the business confirms it from the calendar. Members who can
--   change appointments at that branch get an in-app notice; the customer gets
--   an email that the request was received (when they gave an address).
--   Phone OTP needs SMS (Phase 10); until then the app's CAPTCHA and rate
--   limits keep bots out.
--
--   Off by default: booking_policies.online_booking, for the business or per
--   branch like the other booking rules. The portal is open when the business
--   is active, its subscription allows changes, it has the appointments module
--   (paid for and switched on) and a branch has online booking on.
--
--   portal_business(tenant)                             what can be booked where
--   portal_slots(tenant, branch, service, date, staff?) free start times
--   portal_book(tenant, {...}, ip?)                     books one
--   take_rate_limits([...])                             counts requests
-- All service_role only: the app calls them from /api/public/booking after
-- its own checks (CAPTCHA, rate limits), so nobody can go around those
-- through the Data API. The online rules (online-bookable services, lead
-- time, booking window, the grid) are the slot engine's (find_slots online).

-- ── booking_policies.online_booking ────────────────────────────────────────
alter table public.booking_policies add column online_booking boolean not null default false;

comment on column public.booking_policies.online_booking is
  'Customers can book on the business''s site (FR-APT-13). Off by default.';

-- The built-in rules: online booking off. Keep in step with BOOKING_POLICY_DEFAULTS.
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
  return v_row;
end;
$$;

-- ── set_booking_policy: online_booking too ─────────────────────────────────
-- As in 20261207160000_appointment_reminders, plus online_booking (true/false).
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
    'online_booking']);
  if jsonb_typeof(p_policy -> 'online_booking') not in ('boolean', 'null') then
    raise exception 'online_booking: use true or false' using errcode = '22023';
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
             v_after.reminder_hours, v_after.online_booking)
         = row(v_current.min_advance_min, v_current.max_advance_days, v_current.cancel_cutoff_hours,
               v_current.reschedule_cutoff_hours, v_current.max_reschedules, v_current.slot_interval_min,
               v_current.reminder_hours, v_current.online_booking) then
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
    online_booking, created_by)
  values (v_after.id, p_tenant_id, p_branch_id, v_after.version, v_after.min_advance_min, v_after.max_advance_days,
    v_after.cancel_cutoff_hours, v_after.reschedule_cutoff_hours, v_after.max_reschedules,
    v_after.slot_interval_min, v_after.reminder_hours, v_after.online_booking, v_user);

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'booking_policy.changed', 'booking_policy',
    v_after.id::text, jsonb_build_object('branch_id', p_branch_id, 'version', v_after.version,
      'before', jsonb_build_object('version', v_before.version, 'min_advance_min', v_before.min_advance_min,
        'max_advance_days', v_before.max_advance_days, 'cancel_cutoff_hours', v_before.cancel_cutoff_hours,
        'reschedule_cutoff_hours', v_before.reschedule_cutoff_hours, 'max_reschedules', v_before.max_reschedules,
        'slot_interval_min', v_before.slot_interval_min, 'reminder_hours', v_before.reminder_hours,
        'online_booking', v_before.online_booking),
      'after', jsonb_build_object('min_advance_min', v_after.min_advance_min,
        'max_advance_days', v_after.max_advance_days, 'cancel_cutoff_hours', v_after.cancel_cutoff_hours,
        'reschedule_cutoff_hours', v_after.reschedule_cutoff_hours, 'max_reschedules', v_after.max_reschedules,
        'slot_interval_min', v_after.slot_interval_min, 'reminder_hours', v_after.reminder_hours,
        'online_booking', v_after.online_booking)));

  if v_after.reminder_hours <> v_before.reminder_hours then
    perform app_private.sync_upcoming_reminders(p_tenant_id, p_branch_id);
  end if;
  return v_after.id;
end;
$$;

-- ── Rate limits ────────────────────────────────────────────────────────────
-- Fixed windows: hits per (bucket, key) since the window began. Keys are kept
-- as SHA-256 only (they hold IP addresses and phone numbers).
create table app_private.rate_limit_hits (
  bucket       text not null,
  key_hash     bytea not null,
  window_start timestamptz not null,
  hits         integer not null,

  primary key (bucket, key_hash, window_start)
);

create index rate_limit_hits_window_start_idx on app_private.rate_limit_hits (window_start);

comment on table app_private.rate_limit_hits is
  'Request counts per fixed window (take_rate_limits). Keys hashed; windows over 8 days old are removed.';

alter table app_private.rate_limit_hits enable row level security;
revoke all on app_private.rate_limit_hits from public, anon, authenticated;

-- p_limits: [{ bucket, key, window_seconds, max }, …] (1–10). Counts this
-- request against each. Returns 0 while every one is within its max, else
-- the seconds until the latest of those over it starts a new window.
create or replace function public.take_rate_limits(p_limits jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit  jsonb;
  v_window integer;
  v_max    integer;
  v_start  timestamptz;
  v_hits   integer;
  v_wait   integer := 0;
begin
  if p_limits is null or jsonb_typeof(p_limits) <> 'array' or jsonb_array_length(p_limits) not between 1 and 10 then
    raise exception 'limits: expected a list of 1 to 10' using errcode = '22023';
  end if;
  for v_limit in select t.e from jsonb_array_elements(p_limits) as t (e) loop
    perform app_private.reject_unknown_keys(v_limit, array['bucket', 'key', 'window_seconds', 'max']);
    if jsonb_typeof(v_limit -> 'bucket') is distinct from 'string'
       or (v_limit ->> 'bucket') !~ '^[a-z][a-z0-9._-]{0,49}$' then
      raise exception 'bucket: 1 to 50 lower-case letters, digits, dots, dashes or underscores' using errcode = '22023';
    end if;
    if jsonb_typeof(v_limit -> 'key') is distinct from 'string'
       or char_length(v_limit ->> 'key') not between 1 and 500 then
      raise exception 'key: 1 to 500 characters' using errcode = '22023';
    end if;
    if v_limit -> 'window_seconds' is null
       or not app_private.json_whole_number_between(v_limit -> 'window_seconds', 1, 604800) then
      raise exception 'window_seconds: a whole number from 1 to 604800' using errcode = '22023';
    end if;
    if v_limit -> 'max' is null or not app_private.json_whole_number_between(v_limit -> 'max', 1, 100000) then
      raise exception 'max: a whole number from 1 to 100000' using errcode = '22023';
    end if;
    v_window := (v_limit ->> 'window_seconds')::integer;
    v_max := (v_limit ->> 'max')::integer;
    v_start := to_timestamp(floor(extract(epoch from now()) / v_window) * v_window);

    insert into app_private.rate_limit_hits as h (bucket, key_hash, window_start, hits)
    values (v_limit ->> 'bucket', extensions.digest(v_limit ->> 'key', 'sha256'), v_start, 1)
    on conflict (bucket, key_hash, window_start) do update set hits = h.hits + 1
    returning h.hits into v_hits;

    if v_hits > v_max then
      v_wait := greatest(v_wait, 1,
        ceil(extract(epoch from (v_start + make_interval(secs => v_window) - now())))::integer);
    end if;
  end loop;

  -- Old windows go now and then (the longest window is a week).
  if random() < 0.01 then
    delete from app_private.rate_limit_hits where window_start < now() - interval '8 days';
  end if;
  return v_wait;
end;
$$;

revoke all on function public.take_rate_limits(jsonb) from public, anon, authenticated;
grant execute on function public.take_rate_limits(jsonb) to service_role;

-- ── Is the portal open? ────────────────────────────────────────────────────
-- The business is active, its subscription allows changes (as the access
-- guard reads it: trialing, active, past due or in grace, not past their end)
-- and it has the appointments module, paid for and switched on.
create or replace function app_private.portal_open(p_tenant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.tenants t where t.id = p_tenant_id and t.status = 'active')
     and coalesce((
           select case s.status
                    when 'trialing' then s.trial_ends_at > now()
                    when 'active' then not (s.cancel_at_period_end and s.current_period_end <= now())
                    when 'past_due' then true
                    when 'grace' then s.grace_ends_at > now()
                    else false
                  end
           from public.subscriptions s
           where s.tenant_id = p_tenant_id
           order by s.status in ('expired', 'closed'), s.created_at desc
           limit 1), false)
     and exists (select 1 from public.tenant_entitlements te
                 where te.tenant_id = p_tenant_id and te.module_key = 'appointments'
                   and (te.valid_until is null or te.valid_until > now()))
     and exists (select 1 from public.tenant_modules tm
                 where tm.tenant_id = p_tenant_id and tm.module_key = 'appointments' and tm.is_enabled)
$$;

-- An active branch of the business with online booking on (its rules, else the business's).
create or replace function app_private.portal_branch_open(p_tenant_id uuid, p_branch_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.tenant_branches b
                 where b.tenant_id = p_tenant_id and b.id = p_branch_id and b.is_active)
     and coalesce((app_private.effective_booking_policy(p_tenant_id, p_branch_id)).online_booking, false)
$$;

-- The services customers can book at a branch: online-bookable, offered
-- there, with someone bookable who performs them. Price: the branch's.
create or replace function app_private.portal_branch_services(p_tenant_id uuid, p_branch_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', v.id, 'name', v.name, 'description', v.description, 'category', c.name,
           'duration_min', v.duration_min, 'price', coalesce(sb.price_override, v.price), 'staff', st.staff)
         order by c.sort nulls last, c.name nulls last, v.name, v.id), '[]'::jsonb)
  from public.services v
  left join public.service_categories c
    on c.tenant_id = v.tenant_id and c.id = v.category_id and c.deleted_at is null
  left join public.service_branches sb
    on sb.tenant_id = v.tenant_id and sb.service_id = v.id and sb.branch_id = p_branch_id
  cross join lateral (
    select jsonb_agg(jsonb_build_object('id', b.staff_id, 'name', b.display_name)
                     order by b.display_name, b.staff_id) as staff
    from app_private.bookable_staff(p_tenant_id, p_branch_id, v.id, null) b
  ) st
  where v.tenant_id = p_tenant_id and v.deleted_at is null and v.is_online_bookable
    and coalesce(sb.is_offered, true)
    and st.staff is not null
$$;

revoke all on function app_private.portal_open(uuid) from public;
revoke all on function app_private.portal_branch_open(uuid, uuid) from public;
revoke all on function app_private.portal_branch_services(uuid, uuid) from public;

-- ── portal_business ────────────────────────────────────────────────────────
-- What the portal offers: { name, currency, branches: [{ id, name, address,
-- phone, time_zone, services: [{ id, name, description, category,
-- duration_min, price, staff: [{ id, name }] }] }] }, branches with online
-- booking on and something to book. Null when the portal is closed.
create or replace function public.portal_business(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
                 'time_zone', app_private.branch_time_zone(p_tenant_id, b.id), 'services', x.services)
               order by b.is_default desc, b.name, b.id)
        from public.tenant_branches b
        cross join lateral (select app_private.portal_branch_services(p_tenant_id, b.id) as services) x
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

-- ── portal_slots ───────────────────────────────────────────────────────────
-- Free start times on a local date at the branch, as customers see them
-- (the slot engine, online): [{ start_at, local_start }] by start, each time
-- once (someone is free then; p_staff_id: that person). P0002 when the
-- portal or the branch is closed, or the service can't be booked online.
create or replace function public.portal_slots(p_tenant_id uuid, p_branch_id uuid, p_service_id uuid, p_date date,
                                               p_staff_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.portal_open(p_tenant_id) or not app_private.portal_branch_open(p_tenant_id, p_branch_id) then
    raise exception 'online booking is not available here' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.services
    where tenant_id = p_tenant_id and id = p_service_id and deleted_at is null and is_online_bookable
  ) then
    raise exception 'service not found' using errcode = 'P0002';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('start_at', x.start_at, 'local_start', x.local_start) order by x.start_at)
    from (select distinct f.start_at, f.local_start
          from app_private.find_slots(p_tenant_id, p_branch_id, p_service_id, p_date, p_staff_id, true, now()) f) x
  ), '[]'::jsonb);
end;
$$;

-- ── portal_book ────────────────────────────────────────────────────────────
-- What the portal shows after booking: { id, status, start_at, end_at,
-- local_start, staff_name }.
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
    'staff_name', s.display_name)
  from public.appointments a
  left join public.staff s on s.tenant_id = a.tenant_id and s.id = a.primary_staff_id
  where a.tenant_id = p_tenant_id and a.id = p_appointment_id
$$;

revoke all on function app_private.portal_booking_result(uuid, uuid) from public;

-- p_booking: { branch_id, service_id, staff_id? (null: anyone), start_at (an
-- instant with its offset, one of portal_slots' times), name, phone (E.164),
-- email?, notes?, idempotency_key? }. p_ip: the customer's, for the audit.
--
-- The customer: the business's live customer with that phone number, kept as
-- it is (a different name or email address typed goes into the appointment's
-- notes, so the desk sees who booked); else a new customer (source
-- 'booking'), with the email address unless another customer has it.
--
-- Raises P0002 when the portal or the branch is closed, 22023 for a bad
-- field, MZ022 when the time isn't (or is no longer) free, MZ016 when the
-- plan's customers or appointments per month are used up. A repeated
-- idempotency_key returns the first booking.
create or replace function public.portal_book(p_tenant_id uuid, p_booking jsonb, p_ip inet default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key       text;
  v_existing  uuid;
  v_branch_id uuid;
  v_service   public.services;
  v_staff_id  uuid;
  v_start_raw text;
  v_start     timestamptz;
  v_name      text;
  v_phone     text;
  v_email     text;
  v_notes     text;
  v_tz        text;
  v_policy    public.booking_policies;
  v_customer  public.customers;
  v_used      bigint;
  v_line      public.appointment_services;
  v_id        uuid := gen_random_uuid();
  v_appt      public.appointments;
  v_payload   jsonb;
  v_member    uuid;
begin
  if p_booking is null or jsonb_typeof(p_booking) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_booking, array['branch_id', 'service_id', 'staff_id', 'start_at',
    'name', 'phone', 'email', 'notes', 'idempotency_key']);
  if not app_private.portal_open(p_tenant_id) then
    raise exception 'online booking is not available here' using errcode = 'P0002';
  end if;
  v_branch_id := app_private.json_uuid(p_booking -> 'branch_id');
  if v_branch_id is null or not app_private.portal_branch_open(p_tenant_id, v_branch_id) then
    raise exception 'online booking is not available at this branch' using errcode = 'P0002';
  end if;

  -- A repeated request (double click, retry) gets the booking it made.
  if p_booking ? 'idempotency_key' and jsonb_typeof(p_booking -> 'idempotency_key') not in ('string', 'null') then
    raise exception 'idempotency key: expected text' using errcode = '22023';
  end if;
  v_key := nullif(btrim(p_booking ->> 'idempotency_key'), '');
  if v_key is not null then
    if char_length(v_key) > 64 then
      raise exception 'idempotency key: at most 64 characters' using errcode = '22023';
    end if;
    v_key := 'online:' || v_key;
    perform pg_advisory_xact_lock(hashtextextended('appointment:' || p_tenant_id::text || ':' || v_key, 0));
    select a.id into v_existing from public.appointments a
    where a.tenant_id = p_tenant_id and a.idempotency_key = v_key and a.source = 'online';
    if found then
      return app_private.portal_booking_result(p_tenant_id, v_existing);
    end if;
  end if;

  select * into v_service from public.services
  where tenant_id = p_tenant_id and id = app_private.json_uuid(p_booking -> 'service_id')
    and deleted_at is null and is_online_bookable;
  if not found then
    raise exception 'choose a service' using errcode = '22023';
  end if;
  v_staff_id := app_private.json_uuid(p_booking -> 'staff_id');
  if v_staff_id is null and p_booking ? 'staff_id' and jsonb_typeof(p_booking -> 'staff_id') <> 'null' then
    raise exception 'choose a staff member' using errcode = '22023';
  end if;

  v_start_raw := case when jsonb_typeof(p_booking -> 'start_at') = 'string' then p_booking ->> 'start_at' end;
  if v_start_raw is null
     or v_start_raw !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}(:?\d{2})?)$' then
    raise exception 'choose a time' using errcode = '22023';
  end if;
  begin
    v_start := v_start_raw::timestamptz;
  exception when others then
    raise exception 'choose a time' using errcode = '22023';
  end;

  if jsonb_typeof(p_booking -> 'name') is distinct from 'string' then
    raise exception 'name: enter your name' using errcode = '22023';
  end if;
  v_name := regexp_replace(btrim(p_booking ->> 'name'), '\s+', ' ', 'g');
  if char_length(v_name) not between 1 and 200 then
    raise exception 'name: enter your name (at most 200 characters)' using errcode = '22023';
  end if;
  v_phone := case when jsonb_typeof(p_booking -> 'phone') = 'string' then btrim(p_booking ->> 'phone') end;
  if v_phone is null or v_phone !~ '^\+[1-9][0-9]{6,14}$' then
    raise exception 'phone: enter a phone number with its country code' using errcode = '22023';
  end if;
  if p_booking ? 'email' and jsonb_typeof(p_booking -> 'email') not in ('string', 'null') then
    raise exception 'email: expected text' using errcode = '22023';
  end if;
  v_email := nullif(lower(btrim(p_booking ->> 'email')), '');
  if v_email is not null and (char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'email: enter a valid email address' using errcode = '22023';
  end if;
  if p_booking ? 'notes' and jsonb_typeof(p_booking -> 'notes') not in ('string', 'null') then
    raise exception 'notes: expected text' using errcode = '22023';
  end if;
  v_notes := nullif(btrim(p_booking ->> 'notes'), '');
  if char_length(v_notes) > 500 then
    raise exception 'notes: at most 500 characters' using errcode = '22023';
  end if;

  -- One of the times the portal offers now (grid, lead time, window, the
  -- staff member's hours); placing it below checks it is still free.
  v_tz := app_private.branch_time_zone(p_tenant_id, v_branch_id);
  if not exists (
    select 1
    from app_private.find_slots(p_tenant_id, v_branch_id, v_service.id, (v_start at time zone v_tz)::date,
                                v_staff_id, true, now()) f
    where f.start_at = v_start
  ) then
    raise exception 'that time is no longer available' using errcode = 'MZ022';
  end if;

  -- The customer, by phone number; else a new one.
  select * into v_customer from public.customers
  where tenant_id = p_tenant_id and deleted_at is null and phone_e164 = v_phone;
  if not found then
    -- One create at a time per business, so the limit and duplicate checks hold.
    perform 1 from public.tenants where id = p_tenant_id for update;
    select * into v_customer from public.customers
    where tenant_id = p_tenant_id and deleted_at is null and phone_e164 = v_phone;
  end if;
  if v_customer.id is null then
    select count(*) into v_used from public.customers where tenant_id = p_tenant_id and deleted_at is null;
    perform app_private.check_gauge_limit(p_tenant_id, 'customers', v_used);
    insert into public.customers (tenant_id, full_name, phone_e164, email, source)
    values (p_tenant_id, v_name, v_phone,
            case when v_email is not null and not exists (
                   select 1 from public.customers c
                   where c.tenant_id = p_tenant_id and c.deleted_at is null
                     and c.email operator(extensions.=) v_email::extensions.citext)
                 then v_email end,
            'booking')
    returning * into v_customer;
    perform app_private.record_audit(p_tenant_id, 'system', null, 'customer.created', 'customer',
      v_customer.id::text, jsonb_build_object('after', to_jsonb(v_customer), 'via', 'online_booking'), p_ip);
  elsif lower(v_customer.full_name) <> lower(v_name)
        or (v_email is not null and lower(v_customer.email::text) is distinct from v_email) then
    v_notes := concat_ws(E'\n', v_notes,
      'Booked online as ' || v_name || coalesce(' (' || v_email || ')', '') || '.');
  end if;

  v_policy := app_private.effective_booking_policy(p_tenant_id, v_branch_id);
  v_line := app_private.place_appointment_line(p_tenant_id, v_branch_id, v_service, v_staff_id, v_start, v_tz,
                                               v_service.name);
  v_line.position := 1;

  insert into public.appointments (
    id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at, status, source, notes,
    booking_policy_id, idempotency_key
  ) values (
    v_id, p_tenant_id, v_branch_id, v_customer.id, v_line.staff_id, v_line.start_at, v_line.end_at,
    'booked', 'online', v_notes, v_policy.id, v_key
  )
  returning * into v_appt;
  insert into public.appointment_services (
    tenant_id, appointment_id, position, service_id, staff_id, resource_id, start_at, end_at,
    buffer_before_min, buffer_after_min, price
  ) values (
    p_tenant_id, v_id, 1, v_line.service_id, v_line.staff_id, v_line.resource_id, v_line.start_at, v_line.end_at,
    v_line.buffer_before_min, v_line.buffer_after_min, v_line.price
  );

  perform app_private.record_audit(p_tenant_id, 'system', null, 'appointment.created', 'appointment', v_id::text,
    jsonb_build_object('branch_id', v_branch_id, 'customer_id', v_customer.id, 'start_at', v_line.start_at,
                       'services', 1, 'source', 'online'), p_ip);

  -- The customer: their request is in (to the address they typed).
  v_payload := app_private.appointment_reminder_payload(v_appt) || jsonb_build_object('customer_name', v_name);
  if v_email is not null then
    perform app_private.enqueue_notification(p_tenant_id, 'booking.received', 'email', null, v_email,
      v_payload, p_dedupe_key => 'booking.received:' || v_id);
  end if;
  -- The desk: everyone who can confirm it at that branch.
  v_payload := v_payload || jsonb_build_object('link',
    '/calendar?branchId=' || v_branch_id || '&date=' || to_char(v_line.start_at at time zone v_tz, 'YYYY-MM-DD'));
  for v_member in
    select tu.user_id from public.tenant_users tu
    where tu.tenant_id = p_tenant_id and tu.status = 'active'
      and (tu.all_branches or exists (
            select 1 from public.tenant_user_branches tub
            where tub.tenant_user_id = tu.id and tub.branch_id = v_branch_id))
      and exists (select 1 from app_private.user_permission_keys(tu.user_id, p_tenant_id) k
                  where k = 'appointments.appointment.update')
  loop
    perform app_private.enqueue_notification(p_tenant_id, 'booking.online', 'in_app', v_member, null,
      v_payload, p_dedupe_key => 'booking.online:' || v_id || ':' || v_member);
  end loop;

  return app_private.portal_booking_result(p_tenant_id, v_id);
end;
$$;

revoke all on function public.portal_business(uuid) from public, anon, authenticated;
revoke all on function public.portal_slots(uuid, uuid, uuid, date, uuid) from public, anon, authenticated;
revoke all on function public.portal_book(uuid, jsonb, inet) from public, anon, authenticated;
grant execute on function public.portal_business(uuid) to service_role;
grant execute on function public.portal_slots(uuid, uuid, uuid, date, uuid) to service_role;
grant execute on function public.portal_book(uuid, jsonb, inet) to service_role;

-- ── Templates (English) ────────────────────────────────────────────────────
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('booking.received', 'email', 'en',
   'We have your booking request for {{date}} at {{time}}',
   E'Hi {{customer_name}},\n\nThank you for booking with {{business_name}}. We have your request:\n\nWhen: {{date}} at {{time}}\nWhere: {{branch_name}}\nService: {{services}}\n\nWe will confirm it soon. {{contact}}\n\n{{business_name}}'),
  ('booking.online', 'in_app', 'en',
   'New online booking',
   E'{{customer_name}} booked {{services}} on {{date}} at {{time}} ({{branch_name}}). Confirm it in the calendar.');
