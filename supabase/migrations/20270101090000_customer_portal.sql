-- Phase 10 · Task 10.8: customer portal sign-in (phone OTP) and my bookings
-- (FR-APT-14; plan §3.1 "Customer role", A4).
--
-- Customers are not staff: they never get a tenant_users membership or a
-- Supabase Auth user, so they can never reach the workspace. On a business's
-- site (its own host) a customer signs in with the phone number they booked
-- with: a 6-digit code, then a session (a cookie on that host only). Each
-- business is its own sign-in, as its site is its own host; one login across
-- businesses (A4) needs a shared customer domain and comes later.
--
--   1. customer_login_start(tenant, phone): for a number that booked here (a
--      customer of the business), a code by SMS, else WhatsApp (if they agreed
--      to it), else email (if they gave one), through the notification queue
--      (SMS and WhatsApp are paid for as messages, Task 10.5). Any other
--      number gets the same answer and nothing is sent, so the page never
--      tells who is a customer. 5 codes per number per hour; a code works for
--      10 minutes, for 5 tries, once; a new one ends the one before.
--   2. customer_login_verify(tenant, phone, code): a session for 30 days. Only
--      its hash is kept (customer_sessions.token_hash), as for the code.
--   3. customer_session(tenant, token): who it is (null: signed out).
--   4. customer_bookings(tenant, customer): their bookings (a year back, the
--      latest 50), each with whether it can be cancelled online now and what of
--      the deposit would come back.
--   5. customer_cancel_booking(tenant, customer, appointment, reason): until the
--      booking rules' cut-off it was booked under (customers can't cancel late
--      online: they call). The deposit is refunded as the rules say (Task
--      10.7), and the team is told in the app (booking.cancelled_online).
--
-- All of them are the app's (service role): the routes find the business from
-- the host and the customer from the session cookie.
--
-- Error codes: 22023 invalid input · P0002 not found (or the portal closed) ·
-- MZ025 a booking that can't be cancelled online (now).

-- ── customer_login_codes ───────────────────────────────────────────────────
create table public.customer_login_codes (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  phone_e164  text not null,
  -- Null: not a customer here (nothing was sent; the row only counts the try).
  customer_id uuid,
  channel     text,
  -- sha256 of "<id>:<code>"; null when nothing was sent.
  code_hash   text,
  expires_at  timestamptz not null,
  attempts    smallint not null default 0,
  consumed_at timestamptz,
  created_at  timestamptz not null default now(),

  constraint customer_login_codes_tenant_id_id_key unique (tenant_id, id),
  constraint customer_login_codes_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete cascade,
  constraint customer_login_codes_phone_format check (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  constraint customer_login_codes_channel_check check (channel in ('sms', 'whatsapp', 'email')),
  constraint customer_login_codes_sent check ((code_hash is null) = (channel is null)),
  constraint customer_login_codes_customer check (channel is null or customer_id is not null),
  constraint customer_login_codes_attempts_range check (attempts between 0 and 5)
);

create index customer_login_codes_phone_idx on public.customer_login_codes (tenant_id, phone_e164, created_at desc);
create index customer_login_codes_customer_idx on public.customer_login_codes (tenant_id, customer_id);

comment on table public.customer_login_codes is
  'Sign-in codes for the customer portal (Task 10.8): hashes only, 10 minutes, 5 tries, once. Service role only.';

alter table public.customer_login_codes enable row level security;
revoke all on public.customer_login_codes from authenticated, anon;
grant select, insert, update, delete on public.customer_login_codes to service_role;

-- ── customer_sessions ──────────────────────────────────────────────────────
create table public.customer_sessions (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id) on delete restrict,
  customer_id  uuid not null,
  -- sha256 of the cookie's token.
  token_hash   text not null,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  last_seen_at timestamptz not null default now(),
  revoked_at   timestamptz,
  user_agent   text,

  constraint customer_sessions_tenant_id_id_key unique (tenant_id, id),
  constraint customer_sessions_token_key unique (token_hash),
  constraint customer_sessions_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete cascade,
  constraint customer_sessions_token_hash_format check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint customer_sessions_user_agent_length check (char_length(user_agent) <= 500)
);

create index customer_sessions_customer_idx on public.customer_sessions (tenant_id, customer_id);

comment on table public.customer_sessions is
  'Signed-in customers of the portal (Task 10.8), 30 days: the token''s hash only. Service role only.';

alter table public.customer_sessions enable row level security;
revoke all on public.customer_sessions from authenticated, anon;
grant select, insert, update, delete on public.customer_sessions to service_role;

-- ── Helpers ────────────────────────────────────────────────────────────────
create or replace function app_private.customer_secret_hash(p_value text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(p_value, 'sha256'), 'hex')
$$;

revoke all on function app_private.customer_secret_hash(text) from public;

-- Whether a sign-in code can go to the customer on the channel: the business
-- uses it, its messages are paid for, the template is registered and, for
-- WhatsApp, the customer agreed to it.
create or replace function app_private.customer_code_channel_ready(
  p_tenant_id uuid, p_customer_id uuid, p_channel text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.notification_channel_enabled(p_tenant_id, p_channel)
     and app_private.messaging_open(p_tenant_id)
     and app_private.notification_template_registered(p_tenant_id, 'customer.login_code', p_channel)
     and (p_channel <> 'whatsapp' or app_private.customer_accepts(p_tenant_id, p_customer_id, p_channel))
$$;

revoke all on function app_private.customer_code_channel_ready(uuid, uuid, text) from public;

-- ── Signing in ─────────────────────────────────────────────────────────────
-- p_phone in E.164 (the app normalises it). Returns { sent, channel? }:
-- sent false for a number that isn't a customer's or too many codes (the app
-- answers the same either way).
create or replace function public.customer_login_start(p_tenant_id uuid, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone    text := btrim(p_phone);
  v_customer public.customers;
  v_channel  text;
  v_code     text;
  v_id       uuid := gen_random_uuid();
begin
  if not app_private.portal_open(p_tenant_id) then
    raise exception 'this business takes no online bookings' using errcode = 'P0002';
  end if;
  if v_phone is null or v_phone !~ '^\+[1-9][0-9]{6,14}$' then
    raise exception 'phone: enter a valid phone number' using errcode = '22023';
  end if;
  -- One at a time per number.
  perform pg_advisory_xact_lock(hashtextextended('customer_login:' || p_tenant_id::text || ':' || v_phone, 0));
  delete from public.customer_login_codes where tenant_id = p_tenant_id and created_at < now() - interval '1 day';

  if (select count(*) from public.customer_login_codes
      where tenant_id = p_tenant_id and phone_e164 = v_phone and created_at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('sent', false, 'reason', 'too_many');
  end if;

  select * into v_customer from public.customers c
  where c.tenant_id = p_tenant_id and c.phone_e164 = v_phone and c.deleted_at is null;
  if found then
    v_channel := case
      when app_private.customer_code_channel_ready(p_tenant_id, v_customer.id, 'sms') then 'sms'
      when app_private.customer_code_channel_ready(p_tenant_id, v_customer.id, 'whatsapp') then 'whatsapp'
      when v_customer.email is not null and app_private.notification_channel_enabled(p_tenant_id, 'email')
        then 'email'
    end;
  end if;
  if v_channel is not null then
    v_code := lpad((('x' || lpad(encode(extensions.gen_random_bytes(4), 'hex'), 16, '0'))::bit(64)::bigint
                    % 1000000)::text, 6, '0');
  end if;

  -- A new code ends the ones before.
  update public.customer_login_codes set consumed_at = now()
  where tenant_id = p_tenant_id and phone_e164 = v_phone and consumed_at is null;
  insert into public.customer_login_codes (id, tenant_id, phone_e164, customer_id, channel, code_hash, expires_at)
  values (v_id, p_tenant_id, v_phone, v_customer.id, v_channel,
          case when v_code is not null then app_private.customer_secret_hash(v_id::text || ':' || v_code) end,
          now() + interval '10 minutes');
  if v_channel is null then
    return jsonb_build_object('sent', false, 'reason', 'unknown');
  end if;

  perform app_private.enqueue_notification(p_tenant_id, 'customer.login_code', v_channel, null,
    case when v_channel = 'email' then v_customer.email::text end,
    jsonb_build_object('code', v_code, 'minutes', '10', 'customer_name', v_customer.full_name),
    p_dedupe_key => 'customer.login_code:' || v_id,
    p_recipient_phone => case when v_channel <> 'email' then v_phone end);
  return jsonb_build_object('sent', true, 'channel', v_channel);
end;
$$;

-- The code typed for the number: { ok: true, token, expires_at, customer_id }
-- (a new session; the token is given once, only its hash is kept) or
-- { ok: false } (wrong, expired, used, or tried 5 times).
create or replace function public.customer_login_verify(
  p_tenant_id uuid, p_phone text, p_code text, p_ip inet default null, p_user_agent text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row     public.customer_login_codes;
  v_token   text;
  v_expires timestamptz := now() + interval '30 days';
begin
  if not app_private.portal_open(p_tenant_id) then
    raise exception 'this business takes no online bookings' using errcode = 'P0002';
  end if;
  select * into v_row from public.customer_login_codes
  where tenant_id = p_tenant_id and phone_e164 = btrim(p_phone) and consumed_at is null
    and code_hash is not null and expires_at > now()
  order by created_at desc
  limit 1
  for update;
  if not found then
    return jsonb_build_object('ok', false);
  end if;

  if coalesce(btrim(p_code), '') !~ '^[0-9]{6}$'
     or app_private.customer_secret_hash(v_row.id::text || ':' || btrim(p_code)) <> v_row.code_hash then
    update public.customer_login_codes
    set attempts = attempts + 1, consumed_at = case when attempts + 1 >= 5 then now() end
    where id = v_row.id;
    return jsonb_build_object('ok', false);
  end if;

  update public.customer_login_codes set consumed_at = now() where id = v_row.id;
  if not exists (select 1 from public.customers c
                 where c.tenant_id = p_tenant_id and c.id = v_row.customer_id and c.deleted_at is null) then
    return jsonb_build_object('ok', false);
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.customer_sessions (tenant_id, customer_id, token_hash, expires_at, user_agent)
  values (p_tenant_id, v_row.customer_id, app_private.customer_secret_hash(v_token), v_expires,
          left(nullif(btrim(p_user_agent), ''), 500));
  perform app_private.record_audit(p_tenant_id, 'system', null, 'customer.signed_in', 'customer',
    v_row.customer_id::text, jsonb_build_object('channel', v_row.channel), p_ip, left(p_user_agent, 500));
  return jsonb_build_object('ok', true, 'token', v_token, 'expires_at', v_expires, 'customer_id', v_row.customer_id);
end;
$$;

-- Who the session is: { customer_id, name, phone, email }; null when signed
-- out, expired, the customer was deleted or the portal closed.
create or replace function public.customer_session(p_tenant_id uuid, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session  public.customer_sessions;
  v_customer public.customers;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select * into v_session from public.customer_sessions
  where token_hash = app_private.customer_secret_hash(p_token) and tenant_id = p_tenant_id
    and revoked_at is null and expires_at > now();
  if not found then
    return null;
  end if;
  select * into v_customer from public.customers
  where tenant_id = p_tenant_id and id = v_session.customer_id and deleted_at is null;
  if not found or not app_private.portal_open(p_tenant_id) then
    return null;
  end if;
  if v_session.last_seen_at < now() - interval '5 minutes' then
    update public.customer_sessions set last_seen_at = now() where id = v_session.id;
  end if;
  return jsonb_build_object('customer_id', v_customer.id, 'name', v_customer.full_name,
    'phone', v_customer.phone_e164, 'email', v_customer.email::text);
end;
$$;

-- Signing out: the session ends.
create or replace function public.customer_logout(p_tenant_id uuid, p_token text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.customer_sessions set revoked_at = now()
  where tenant_id = p_tenant_id and token_hash = app_private.customer_secret_hash(coalesce(p_token, ''))
    and revoked_at is null
$$;

-- ── My bookings ────────────────────────────────────────────────────────────
-- Whether the customer can cancel it online now: { allowed, until (the
-- cut-off), refund (what of a paid deposit would come back, as the rules it
-- was booked under say; null without one), reason (when not: status, past,
-- late) }.
create or replace function app_private.customer_cancel_terms(p_appointment public.appointments)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_policy public.booking_policies := app_private.appointment_booking_policy(p_appointment);
  v_until  timestamptz := p_appointment.start_at - make_interval(hours => v_policy.cancel_cutoff_hours);
  v_dep    public.appointment_deposits;
  v_refund numeric;
  v_reason text;
begin
  select * into v_dep from public.appointment_deposits
  where tenant_id = p_appointment.tenant_id and appointment_id = p_appointment.id;
  if v_dep.status = 'paid' then
    v_refund := round(v_dep.amount * v_policy.cancel_refund_percent / 100, 2);
    v_refund := case when v_refund >= 1 then v_refund else 0 end;
  end if;
  v_reason := case
    when p_appointment.status not in ('booked', 'confirmed') then 'status'
    when now() >= p_appointment.start_at then 'past'
    when cardinality(app_private.late_change_rules(p_appointment, 'cancel')) > 0 then 'late'
  end;
  return jsonb_build_object('allowed', v_reason is null, 'until', v_until, 'refund', v_refund, 'reason', v_reason);
end;
$$;

revoke all on function app_private.customer_cancel_terms(public.appointments) from public;

-- A booking as the customer sees it: { id, status, start_at, end_at,
-- local_start, branch_name, branch_phone, staff_name, services, total,
-- currency, deposit: null | { amount, currency, status, refund_amount,
-- refund_reason }, cancel: customer_cancel_terms }.
create or replace function app_private.customer_booking(p_appointment public.appointments)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_appointment.id, 'status', p_appointment.status,
    'start_at', p_appointment.start_at, 'end_at', p_appointment.end_at,
    'local_start', p_appointment.start_at at time zone
                   app_private.branch_time_zone(p_appointment.tenant_id, p_appointment.branch_id),
    'branch_name', b.name, 'branch_phone', b.phone,
    'staff_name', (select s.display_name from public.staff s
                   where s.tenant_id = p_appointment.tenant_id and s.id = p_appointment.primary_staff_id),
    'services', (select string_agg(v.name, ', ' order by l.position)
                 from public.appointment_services l
                 join public.services v on v.tenant_id = l.tenant_id and v.id = l.service_id
                 where l.tenant_id = p_appointment.tenant_id and l.appointment_id = p_appointment.id),
    'total', (select coalesce(sum(l.price), 0) from public.appointment_services l
              where l.tenant_id = p_appointment.tenant_id and l.appointment_id = p_appointment.id),
    'currency', coalesce((select s.currency from public.tenant_settings s where s.tenant_id = p_appointment.tenant_id),
                         'INR'),
    'deposit', (select jsonb_build_object('amount', d.amount, 'currency', d.currency, 'status', d.status,
                                          'refund_amount', d.refund_amount, 'refund_reason', d.refund_reason)
                from public.appointment_deposits d
                where d.tenant_id = p_appointment.tenant_id and d.appointment_id = p_appointment.id),
    'cancel', app_private.customer_cancel_terms(p_appointment))
  from public.tenant_branches b
  where b.tenant_id = p_appointment.tenant_id and b.id = p_appointment.branch_id
$$;

revoke all on function app_private.customer_booking(public.appointments) from public;

-- The customer's bookings, newest first: from a year back, at most 50.
create or replace function public.customer_bookings(p_tenant_id uuid, p_customer_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(app_private.customer_booking(a) order by a.start_at desc, a.id), '[]'::jsonb)
  from public.appointments a
  where a.tenant_id = p_tenant_id
    and a.id in (select l.id from public.appointments l
                 where l.tenant_id = p_tenant_id and l.customer_id = p_customer_id
                   and l.start_at > now() - interval '1 year'
                 order by l.start_at desc
                 limit 50)
$$;

-- Cancels one of the customer's bookings online, until the cut-off. Returns
-- it as customer_booking.
create or replace function public.customer_cancel_booking(
  p_tenant_id uuid, p_customer_id uuid, p_appointment_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_appt    public.appointments;
  v_terms   jsonb;
  v_reason  text := left(nullif(btrim(p_reason), ''), 500);
  v_deposit jsonb;
  v_name    text;
  v_tz      text;
  v_payload jsonb;
  v_member  uuid;
begin
  if not app_private.portal_open(p_tenant_id) then
    raise exception 'this business takes no online bookings' using errcode = 'P0002';
  end if;
  select * into v_appt from public.appointments
  where tenant_id = p_tenant_id and id = p_appointment_id and customer_id = p_customer_id
  for update;
  if not found then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  v_terms := app_private.customer_cancel_terms(v_appt);
  if not (v_terms ->> 'allowed')::boolean then
    raise exception '%', case v_terms ->> 'reason'
        when 'late' then 'it is too late to cancel online: please call the business'
        when 'past' then 'this booking has already started'
        else 'this booking can''t be cancelled online'
      end
      using errcode = 'MZ025';
  end if;

  update public.appointments
  set status = 'cancelled', version = version + 1, updated_by = null,
      cancelled_reason = coalesce(v_reason, 'Cancelled online by the customer.')
  where id = v_appt.id;
  insert into public.appointment_status_history
    (tenant_id, appointment_id, from_status, to_status, changed_by_name, reason)
  values (v_appt.tenant_id, v_appt.id, v_appt.status, 'cancelled', 'The customer (online)',
          coalesce(v_reason, 'Cancelled online by the customer.'));
  v_deposit := app_private.end_appointment_deposit(v_appt, 'cancelled', false, false);
  perform app_private.record_audit(v_appt.tenant_id, 'system', null, 'appointment.status_changed', 'appointment',
    v_appt.id::text,
    jsonb_build_object('from', v_appt.status, 'to', 'cancelled', 'by', 'customer', 'customer_id', p_customer_id)
      || case when v_reason is not null then jsonb_build_object('reason', v_reason) else '{}'::jsonb end
      || v_deposit);

  -- Everyone who can change it at the branch is told.
  select c.full_name into v_name from public.customers c where c.tenant_id = p_tenant_id and c.id = p_customer_id;
  v_tz := app_private.branch_time_zone(p_tenant_id, v_appt.branch_id);
  v_payload := app_private.appointment_reminder_payload(v_appt) || jsonb_build_object(
    'customer_name', v_name,
    'link', '/calendar?branchId=' || v_appt.branch_id || '&date='
            || to_char(v_appt.start_at at time zone v_tz, 'YYYY-MM-DD'));
  for v_member in
    select tu.user_id from public.tenant_users tu
    where tu.tenant_id = p_tenant_id and tu.status = 'active'
      and (tu.all_branches or exists (
            select 1 from public.tenant_user_branches tub
            where tub.tenant_user_id = tu.id and tub.branch_id = v_appt.branch_id))
      and exists (select 1 from app_private.user_permission_keys(tu.user_id, p_tenant_id) k
                  where k = 'appointments.appointment.update')
  loop
    perform app_private.enqueue_notification(p_tenant_id, 'booking.cancelled_online', 'in_app', v_member, null,
      v_payload, p_dedupe_key => 'booking.cancelled_online:' || v_appt.id || ':' || v_member);
  end loop;

  select * into v_appt from public.appointments where id = v_appt.id;
  return app_private.customer_booking(v_appt);
end;
$$;

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.customer_login_start(uuid, text) from public, anon, authenticated;
revoke all on function public.customer_login_verify(uuid, text, text, inet, text) from public, anon, authenticated;
revoke all on function public.customer_session(uuid, text) from public, anon, authenticated;
revoke all on function public.customer_logout(uuid, text) from public, anon, authenticated;
revoke all on function public.customer_bookings(uuid, uuid) from public, anon, authenticated;
revoke all on function public.customer_cancel_booking(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.customer_login_start(uuid, text) to service_role;
grant execute on function public.customer_login_verify(uuid, text, text, inet, text) to service_role;
grant execute on function public.customer_session(uuid, text) to service_role;
grant execute on function public.customer_logout(uuid, text) to service_role;
grant execute on function public.customer_bookings(uuid, uuid) to service_role;
grant execute on function public.customer_cancel_booking(uuid, uuid, uuid, text) to service_role;

-- ── Templates (English) ────────────────────────────────────────────────────
-- SMS and WhatsApp: to register (DLT through MSG91, Meta); provider_template_id
-- is set once each is approved. Until then codes go by email, to customers
-- who gave one.
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('customer.login_code', 'sms', 'en',
   'Sign-in code',
   'Your code to sign in to {{business_name}} is {{code}}. It works for {{minutes}} minutes. Do not share it with anyone.'),
  ('customer.login_code', 'whatsapp', 'en',
   'Sign-in code',
   'Your code to sign in to {{business_name}} is {{code}}. It works for {{minutes}} minutes. Do not share it with anyone.'),
  ('customer.login_code', 'email', 'en',
   'Your code to sign in to {{business_name}}',
   E'Hi {{customer_name}},\n\nYour code to see your bookings with {{business_name}} is:\n\n{{code}}\n\nIt works for {{minutes}} minutes. If you didn''t ask for it, you can ignore this email.\n\n{{business_name}}'),
  ('booking.cancelled_online', 'in_app', 'en',
   'Booking cancelled online',
   E'{{customer_name}} cancelled {{services}} on {{date}} at {{time}} ({{branch_name}}) online. The time is free again.');
