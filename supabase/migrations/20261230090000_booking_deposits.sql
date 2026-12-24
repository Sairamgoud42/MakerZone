-- Phase 10 · Task 10.6: booking deposits (FR-APT-16; plan §34 A8 and question 5).
--
-- A business can ask customers who book online to pay a deposit, into its own
-- Razorpay account: the platform never holds the business's money (A8). The
-- business's own keys come first; Razorpay Route can come later.
--
--   1. The business connects its Razorpay account (Settings → Online
--      payments): the key id, and the key secret, kept in Supabase Vault and
--      never readable by members or through the Data API. The app checks the
--      keys with Razorpay before saving them.
--   2. Booking rules: a deposit, a fixed amount (at most the service's price)
--      or a percentage of the price, for the business or a branch. Only with a
--      connected account.
--   3. Booking online: the appointment is made as before (booked, its time
--      taken) with a deposit to pay within 15 minutes, in Razorpay Checkout
--      (an order in the business's account). The business and the customer
--      are told about the booking once it is paid.
--   4. The app asks Razorpay whether it was paid (it never takes the
--      browser's word) and records it (settle_deposit). Not paid in time: the
--      booking is cancelled and its time is free again. A payment that comes
--      after that is refunded in full.
--   5. Billing the appointment (invoice_appointment) takes the deposit off the
--      bill: a payment 'online', with Razorpay's payment id as its reference.
--
-- The app (service role) talks to Razorpay; these functions keep the state:
--   connect_payment_account / disconnect_payment_account   business_admin.settings.manage
--   payment_account_credentials(tenant)                     service role
--   portal_book (with the deposit), portal_booking           service role
--   set_deposit_order, release_deposit, settle_deposit,
--   record_deposit_refund, deposits_to_check                 service role
--
-- Refund rules for cancellations come with Task 10.7: until then a paid
-- deposit stays paid when the booking is cancelled.

create extension if not exists supabase_vault with schema vault;

-- ── tenant_payment_accounts ────────────────────────────────────────────────
create table public.tenant_payment_accounts (
  tenant_id     uuid primary key references public.tenants (id) on delete cascade,
  provider      text not null default 'razorpay',
  -- Public by design: Checkout opens with it.
  key_id        text not null,
  -- The key secret, in Vault (vault.secrets.id). Never granted to members.
  key_secret_id uuid not null,
  connected_at  timestamptz not null default now(),
  connected_by  uuid references auth.users (id) on delete set null,
  updated_at    timestamptz not null default now(),

  constraint tenant_payment_accounts_provider_check check (provider = 'razorpay'),
  constraint tenant_payment_accounts_key_id_format check (key_id ~ '^rzp_(test|live)_[A-Za-z0-9]{6,40}$')
);

create index tenant_payment_accounts_connected_by_idx on public.tenant_payment_accounts (connected_by);

comment on table public.tenant_payment_accounts is
  'The business''s own Razorpay account, for deposits (Task 10.6). The key secret is in Vault.';

create trigger set_updated_at before update on public.tenant_payment_accounts
  for each row execute function app_private.set_updated_at();

-- The secret goes with the account.
create or replace function app_private.forget_payment_account_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id = old.key_secret_id;
  return null;
end;
$$;

revoke all on function app_private.forget_payment_account_secret() from public;

create trigger forget_payment_account_secret after delete on public.tenant_payment_accounts
  for each row execute function app_private.forget_payment_account_secret();

alter table public.tenant_payment_accounts enable row level security;
revoke all on public.tenant_payment_accounts from authenticated, anon;
grant select (tenant_id, provider, key_id, connected_at, connected_by, updated_at)
  on public.tenant_payment_accounts to authenticated;
grant select, insert, update, delete on public.tenant_payment_accounts to service_role;
create policy tenant_payment_accounts_select_permitted on public.tenant_payment_accounts
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.settings.view')));

-- ── Connecting and disconnecting ───────────────────────────────────────────
-- Saves the keys (replacing any before). The app checks them with Razorpay
-- first; a wrong pair saved here only fails this business's deposits.
create or replace function public.connect_payment_account(p_tenant_id uuid, p_key_id text, p_key_secret text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_key_id text := btrim(p_key_id);
  v_secret text := btrim(p_key_secret);
  v_row    public.tenant_payment_accounts;
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.settings.manage');
  perform app_private.require_active_tenant(p_tenant_id);
  if v_key_id is null or v_key_id !~ '^rzp_(test|live)_[A-Za-z0-9]{6,40}$' then
    raise exception 'key_id: enter the key id from Razorpay (rzp_live_… or rzp_test_…)' using errcode = '22023';
  end if;
  if v_secret is null or char_length(v_secret) not between 8 and 100 or v_secret ~ '\s' then
    raise exception 'key_secret: enter the key secret from Razorpay' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('payment_account:' || p_tenant_id::text, 0));

  select * into v_row from public.tenant_payment_accounts where tenant_id = p_tenant_id for update;
  if found then
    perform vault.update_secret(v_row.key_secret_id, v_secret);
    update public.tenant_payment_accounts
    set key_id = v_key_id, connected_at = now(), connected_by = v_user
    where tenant_id = p_tenant_id;
  else
    insert into public.tenant_payment_accounts (tenant_id, key_id, key_secret_id, connected_by)
    values (p_tenant_id, v_key_id,
            vault.create_secret(v_secret, 'payment_account:' || p_tenant_id::text,
                                'Razorpay key secret of a business (Task 10.6)'),
            v_user);
  end if;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'payment_account.connected', 'payment_account',
    p_tenant_id::text, jsonb_build_object('provider', 'razorpay', 'key_id', v_key_id, 'replaced', v_row.key_id));
end;
$$;

-- Forgets the account (and its secret). Refused while the booking rules ask
-- for deposits, or while customers are paying one.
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

  delete from public.tenant_payment_accounts where tenant_id = p_tenant_id;
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'payment_account.disconnected', 'payment_account',
    p_tenant_id::text, jsonb_build_object('provider', v_row.provider, 'key_id', v_row.key_id));
end;
$$;

-- The keys, for the app's calls to Razorpay. Null: no account.
create or replace function public.payment_account_credentials(p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('provider', a.provider, 'key_id', a.key_id, 'key_secret', s.decrypted_secret)
  from public.tenant_payment_accounts a
  join vault.decrypted_secrets s on s.id = a.key_secret_id
  where a.tenant_id = p_tenant_id
$$;

-- ── booking_policies: the deposit ──────────────────────────────────────────
alter table public.booking_policies
  add column deposit_type  text not null default 'none',
  add column deposit_value numeric(12, 2) not null default 0,
  add constraint booking_policies_deposit_check check (
    (deposit_type = 'none' and deposit_value = 0)
    or (deposit_type = 'fixed' and deposit_value between 1 and 1000000)
    or (deposit_type = 'percent' and deposit_value between 1 and 100 and deposit_value = round(deposit_value))
  );

comment on column public.booking_policies.deposit_type is
  'Online bookings pay a deposit (Task 10.6): none · fixed (deposit_value, at most the price) · percent of the price.';

-- The built-in rules: no deposit. Keep in step with BOOKING_POLICY_DEFAULTS.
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
  return v_row;
end;
$$;

-- What a booking at that price pays now; null: nothing (no deposit, or
-- under ₹1, the least Razorpay takes).
create or replace function app_private.deposit_amount(p_policy public.booking_policies, p_price numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select nullif(x.amount, 0)
  from (select case p_policy.deposit_type
                 when 'fixed' then least(p_policy.deposit_value, p_price)
                 when 'percent' then round(p_price * p_policy.deposit_value / 100, 2)
               end as amount) x
  where x.amount >= 1
$$;

revoke all on function app_private.deposit_amount(public.booking_policies, numeric) from public;

-- ── set_booking_policy: the deposit too ────────────────────────────────────
-- As in 20261210090000_booking_portal, plus deposit_type (none, fixed,
-- percent) and deposit_value (fixed: 1 to 10,00,000; percent: 1 to 100). A
-- deposit needs a connected Razorpay account (MZ008).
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
    'online_booking', 'deposit_type', 'deposit_value']);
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
             v_after.reminder_hours, v_after.online_booking, v_after.deposit_type, v_after.deposit_value)
         = row(v_current.min_advance_min, v_current.max_advance_days, v_current.cancel_cutoff_hours,
               v_current.reschedule_cutoff_hours, v_current.max_reschedules, v_current.slot_interval_min,
               v_current.reminder_hours, v_current.online_booking, v_current.deposit_type,
               v_current.deposit_value) then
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
    online_booking, deposit_type, deposit_value, created_by)
  values (v_after.id, p_tenant_id, p_branch_id, v_after.version, v_after.min_advance_min, v_after.max_advance_days,
    v_after.cancel_cutoff_hours, v_after.reschedule_cutoff_hours, v_after.max_reschedules,
    v_after.slot_interval_min, v_after.reminder_hours, v_after.online_booking, v_after.deposit_type,
    v_after.deposit_value, v_user);

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'booking_policy.changed', 'booking_policy',
    v_after.id::text, jsonb_build_object('branch_id', p_branch_id, 'version', v_after.version,
      'before', jsonb_build_object('version', v_before.version, 'min_advance_min', v_before.min_advance_min,
        'max_advance_days', v_before.max_advance_days, 'cancel_cutoff_hours', v_before.cancel_cutoff_hours,
        'reschedule_cutoff_hours', v_before.reschedule_cutoff_hours, 'max_reschedules', v_before.max_reschedules,
        'slot_interval_min', v_before.slot_interval_min, 'reminder_hours', v_before.reminder_hours,
        'online_booking', v_before.online_booking, 'deposit_type', v_before.deposit_type,
        'deposit_value', v_before.deposit_value),
      'after', jsonb_build_object('min_advance_min', v_after.min_advance_min,
        'max_advance_days', v_after.max_advance_days, 'cancel_cutoff_hours', v_after.cancel_cutoff_hours,
        'reschedule_cutoff_hours', v_after.reschedule_cutoff_hours, 'max_reschedules', v_after.max_reschedules,
        'slot_interval_min', v_after.slot_interval_min, 'reminder_hours', v_after.reminder_hours,
        'online_booking', v_after.online_booking, 'deposit_type', v_after.deposit_type,
        'deposit_value', v_after.deposit_value)));

  if v_after.reminder_hours <> v_before.reminder_hours then
    perform app_private.sync_upcoming_reminders(p_tenant_id, p_branch_id);
  end if;
  return v_after.id;
end;
$$;

-- ── appointment_deposits ───────────────────────────────────────────────────
create table public.appointment_deposits (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete restrict,
  appointment_id     uuid not null,
  amount             numeric(12, 2) not null,
  currency           char(3) not null default 'INR',
  -- pending: to pay by expires_at · paid · expired: not paid in time (the
  -- booking was cancelled) · refunded: paid after that, given back in full
  status             text not null default 'pending',
  provider           text not null default 'razorpay',
  order_id           text,
  payment_id         text,
  payment_method     text,
  expires_at         timestamptz not null,
  paid_at            timestamptz,
  refund_id          text,
  refunded_at        timestamptz,
  -- When the app last asked the provider.
  checked_at         timestamptz,
  -- Who the booking messages go to: the name and address typed when booking.
  contact_name       text not null,
  contact_email      text,
  -- The payment that took it off the appointment's bill.
  invoice_payment_id uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint appointment_deposits_tenant_id_id_key unique (tenant_id, id),
  constraint appointment_deposits_appointment_key unique (tenant_id, appointment_id),
  constraint appointment_deposits_appointment_fkey foreign key (tenant_id, appointment_id)
    references public.appointments (tenant_id, id) on delete restrict,
  constraint appointment_deposits_invoice_payment_fkey foreign key (tenant_id, invoice_payment_id)
    references public.payments (tenant_id, id) on delete restrict,
  constraint appointment_deposits_amount_range check (amount between 1 and 10000000),
  constraint appointment_deposits_currency_format check (currency ~ '^[A-Z]{3}$'),
  constraint appointment_deposits_status_check check (status in ('pending', 'paid', 'expired', 'refunded')),
  constraint appointment_deposits_provider_check check (provider = 'razorpay'),
  constraint appointment_deposits_paid check (
    (status in ('paid', 'refunded')) = (payment_id is not null and paid_at is not null)
  ),
  constraint appointment_deposits_refunded check (
    (status = 'refunded') = (refund_id is not null and refunded_at is not null)
  ),
  constraint appointment_deposits_contact_name_length check (char_length(contact_name) between 1 and 200)
);

create unique index appointment_deposits_order_key on public.appointment_deposits (provider, order_id)
  where order_id is not null;
-- What the job looks at: pending, and expired ones recently.
create index appointment_deposits_due_idx on public.appointment_deposits (status, expires_at)
  where status in ('pending', 'expired');
create index appointment_deposits_invoice_payment_idx
  on public.appointment_deposits (tenant_id, invoice_payment_id);

comment on table public.appointment_deposits is
  'A deposit an online booking pays (Task 10.6), into the business''s Razorpay account. Written by functions only.';

create trigger set_updated_at before update on public.appointment_deposits
  for each row execute function app_private.set_updated_at();

alter table public.appointment_deposits enable row level security;
revoke all on public.appointment_deposits from authenticated, anon;
-- Not the contact: that is the customer's, which needs core.customer.view.
grant select (id, tenant_id, appointment_id, amount, currency, status, provider, order_id, payment_id,
              payment_method, expires_at, paid_at, refund_id, refunded_at, invoice_payment_id, created_at,
              updated_at)
  on public.appointment_deposits to authenticated;
grant select, insert, update, delete on public.appointment_deposits to service_role;
create policy appointment_deposits_select_with_appointment on public.appointment_deposits
  for select to authenticated
  using (exists (
    select 1 from public.appointments a
    where a.tenant_id = appointment_deposits.tenant_id and a.id = appointment_deposits.appointment_id
  ));

-- ── The booking messages ───────────────────────────────────────────────────
-- As portal_book sent them (20261210090000_booking_portal): the customer's
-- "we have your request" email, and an in-app notice to everyone who can
-- confirm it at the branch. With a deposit, once it is paid.
create or replace function app_private.portal_booking_notices(
  p_tenant_id uuid, p_appointment_id uuid, p_name text, p_email text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_appt    public.appointments;
  v_tz      text;
  v_payload jsonb;
  v_member  uuid;
begin
  select * into v_appt from public.appointments where tenant_id = p_tenant_id and id = p_appointment_id;
  v_tz := app_private.branch_time_zone(p_tenant_id, v_appt.branch_id);
  v_payload := app_private.appointment_reminder_payload(v_appt) || jsonb_build_object('customer_name', p_name);
  if p_email is not null then
    perform app_private.enqueue_notification(p_tenant_id, 'booking.received', 'email', null, p_email,
      v_payload, p_dedupe_key => 'booking.received:' || v_appt.id);
  end if;
  v_payload := v_payload || jsonb_build_object('link',
    '/calendar?branchId=' || v_appt.branch_id || '&date=' || to_char(v_appt.start_at at time zone v_tz, 'YYYY-MM-DD'));
  for v_member in
    select tu.user_id from public.tenant_users tu
    where tu.tenant_id = p_tenant_id and tu.status = 'active'
      and (tu.all_branches or exists (
            select 1 from public.tenant_user_branches tub
            where tub.tenant_user_id = tu.id and tub.branch_id = v_appt.branch_id))
      and exists (select 1 from app_private.user_permission_keys(tu.user_id, p_tenant_id) k
                  where k = 'appointments.appointment.update')
  loop
    perform app_private.enqueue_notification(p_tenant_id, 'booking.online', 'in_app', v_member, null,
      v_payload, p_dedupe_key => 'booking.online:' || v_appt.id || ':' || v_member);
  end loop;
end;
$$;

revoke all on function app_private.portal_booking_notices(uuid, uuid, text, text) from public;

-- ── portal_business: the deposit at each branch ────────────────────────────
-- As in 20261210090000_booking_portal, plus each branch's deposit: null, or
-- { type: fixed | percent, value } (with a connected account only).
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
                                 then jsonb_build_object('type', p.deposit_type, 'value', p.deposit_value) end)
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

-- ── portal_book: the deposit ───────────────────────────────────────────────
-- What the portal shows after booking: { id, status, start_at, end_at,
-- local_start, staff_name, business_name, service_name, deposit: null | { id,
-- amount, currency, status, expires_at, order_id } }.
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
                                          'status', d.status, 'expires_at', d.expires_at, 'order_id', d.order_id)
                from public.appointment_deposits d
                where d.tenant_id = a.tenant_id and d.appointment_id = a.id))
  from public.appointments a
  left join public.staff s on s.tenant_id = a.tenant_id and s.id = a.primary_staff_id
  where a.tenant_id = p_tenant_id and a.id = p_appointment_id
$$;

-- As in 20261210090000_booking_portal. When the branch's rules ask for a
-- deposit (and an account is connected), the booking gets one to pay within
-- 15 minutes, and the booking messages wait for it.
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
  v_deposit   numeric;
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

  -- A deposit to pay now (Task 10.6): the messages wait for it.
  v_deposit := app_private.deposit_amount(v_policy, v_line.price);
  if v_deposit is not null and exists (select 1 from public.tenant_payment_accounts where tenant_id = p_tenant_id) then
    insert into public.appointment_deposits (tenant_id, appointment_id, amount, currency, expires_at,
                                             contact_name, contact_email)
    values (p_tenant_id, v_id, v_deposit,
            coalesce((select s.currency from public.tenant_settings s where s.tenant_id = p_tenant_id), 'INR'),
            now() + interval '15 minutes', v_name, v_email);
  else
    perform app_private.portal_booking_notices(p_tenant_id, v_id, v_name, v_email);
  end if;

  return app_private.portal_booking_result(p_tenant_id, v_id);
end;
$$;

-- An online booking, as the portal shows it (after paying, or checking).
create or replace function public.portal_booking(p_tenant_id uuid, p_appointment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.appointments
                 where tenant_id = p_tenant_id and id = p_appointment_id and source = 'online') then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  return app_private.portal_booking_result(p_tenant_id, p_appointment_id);
end;
$$;

-- ── Paying the deposit ─────────────────────────────────────────────────────
-- The provider's order for it (created by the app). Returns the order in
-- effect: the first one saved; null when the deposit isn't pending.
create or replace function public.set_deposit_order(p_deposit_id uuid, p_order_id text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order text;
begin
  if nullif(btrim(p_order_id), '') is null then
    raise exception 'order_id: required' using errcode = '22023';
  end if;
  update public.appointment_deposits set order_id = coalesce(order_id, btrim(p_order_id))
  where id = p_deposit_id and status = 'pending'
  returning order_id into v_order;
  return v_order;
end;
$$;

-- Not paid in time: the deposit expires and the booking, if still only
-- booked, is cancelled (its time is free again). One the business already
-- confirmed or started is kept.
create or replace function app_private.expire_deposit(p_deposit public.appointment_deposits)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_appt   public.appointments;
  v_reason text := 'The deposit wasn''t paid in time.';
begin
  update public.appointment_deposits set status = 'expired' where id = p_deposit.id;
  select * into v_appt from public.appointments
  where tenant_id = p_deposit.tenant_id and id = p_deposit.appointment_id
  for update;
  if v_appt.status <> 'booked' then
    return;
  end if;
  update public.appointments
  set status = 'cancelled', version = version + 1, updated_by = null, cancelled_reason = v_reason
  where id = v_appt.id;
  insert into public.appointment_status_history (tenant_id, appointment_id, from_status, to_status, reason)
  values (v_appt.tenant_id, v_appt.id, v_appt.status, 'cancelled', v_reason);
  perform app_private.record_audit(v_appt.tenant_id, 'system', null, 'appointment.status_changed', 'appointment',
    v_appt.id::text, jsonb_build_object('from', v_appt.status, 'to', 'cancelled', 'reason', v_reason));
end;
$$;

revoke all on function app_private.expire_deposit(public.appointment_deposits) from public;

-- The order couldn't be made: the hold is given up at once.
create or replace function public.release_deposit(p_deposit_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dep public.appointment_deposits;
begin
  select * into v_dep from public.appointment_deposits where id = p_deposit_id for update;
  if found and v_dep.status = 'pending' then
    perform app_private.expire_deposit(v_dep);
  end if;
end;
$$;

-- What the provider says about the deposit's order. p_payment: the order's
-- captured payment { id, amount_minor, currency, method }, or null when there
-- is none. Returns what to do:
--   pending    not paid yet, still time
--   paid       recorded (now or before); the booking messages go out
--   expired    not paid in time (the booking was cancelled)
--   late       paid after the booking was cancelled: refund it in full
--   duplicate  a second payment of a paid deposit: refund it
--   mismatch   a payment not of the deposit's amount: refund it
--   refunded   refunded already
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
  if v_dep.status in ('paid', 'refunded') then
    return 'duplicate';
  end if;
  v_minor := case when jsonb_typeof(p_payment -> 'amount_minor') = 'number' then (p_payment ->> 'amount_minor')::bigint end;
  v_currency := upper(p_payment ->> 'currency');
  if v_minor is distinct from (v_dep.amount * 100)::bigint or v_currency is distinct from v_dep.currency then
    return 'mismatch';
  end if;

  -- Expired: still taken when the booking wasn't cancelled meanwhile.
  if v_dep.status = 'expired' then
    select a.status into v_status from public.appointments a
    where a.tenant_id = v_dep.tenant_id and a.id = v_dep.appointment_id;
    if v_status in ('cancelled', 'no_show') then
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

-- A payment the app refunded (settle_deposit said late, duplicate or
-- mismatch). Late: the deposit is refunded and the customer told by email.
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
begin
  if nullif(btrim(p_payment_id), '') is null or nullif(btrim(p_refund_id), '') is null then
    raise exception 'payment_id and refund_id: required' using errcode = '22023';
  end if;
  select * into v_dep from public.appointment_deposits where id = p_deposit_id for update;
  if not found then
    raise exception 'deposit not found' using errcode = 'P0002';
  end if;

  perform app_private.record_audit(v_dep.tenant_id, 'system', null, 'appointment.deposit_refunded', 'appointment',
    v_dep.appointment_id::text, jsonb_build_object('deposit_id', v_dep.id, 'payment_id', btrim(p_payment_id),
      'refund_id', btrim(p_refund_id), 'reason', case when v_dep.status = 'expired' then 'late' else 'extra' end));
  if v_dep.status <> 'expired' then
    return;
  end if;

  update public.appointment_deposits
  set status = 'refunded', payment_id = btrim(p_payment_id), paid_at = now(), refund_id = btrim(p_refund_id),
      refunded_at = now()
  where id = v_dep.id;
  if v_dep.contact_email is not null then
    select * into v_appt from public.appointments where tenant_id = v_dep.tenant_id and id = v_dep.appointment_id;
    v_payload := app_private.appointment_reminder_payload(v_appt) || jsonb_build_object(
      'customer_name', v_dep.contact_name,
      'amount', case v_dep.currency when 'INR' then '₹' else v_dep.currency || ' ' end
                || to_char(v_dep.amount, 'FM99G99G99G990D00'));
    perform app_private.enqueue_notification(v_dep.tenant_id, 'booking.deposit_refunded', 'email', null,
      v_dep.contact_email, v_payload, p_dedupe_key => 'booking.deposit_refunded:' || v_dep.id);
  end if;
end;
$$;

-- What the job asks the provider about (oldest first): deposits past their
-- time, those still pending not asked about for 4 minutes (a customer who
-- paid and closed the page), and expired ones for a day, hourly (a payment
-- that came late). [{ id, tenant_id, order_id, status }]
create or replace function public.deposits_to_check(p_limit integer default 100)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'tenant_id', x.tenant_id, 'order_id', x.order_id,
                                               'status', x.status) order by x.expires_at), '[]'::jsonb)
  from (
    select d.id, d.tenant_id, d.order_id, d.status, d.expires_at
    from public.appointment_deposits d
    where (d.status = 'pending'
           and (d.expires_at <= now() or d.checked_at is null or d.checked_at <= now() - interval '4 minutes'))
       or (d.status = 'expired' and d.order_id is not null and d.expires_at > now() - interval '24 hours'
           and (d.checked_at is null or d.checked_at <= now() - interval '1 hour'))
    order by d.expires_at
    limit least(greatest(coalesce(p_limit, 100), 1), 500)
  ) x
$$;

-- ── invoice_appointment: the deposit comes off the bill ────────────────────
-- As in 20261207150000_appointment_invoice, plus: a deposit paid online is a
-- payment on the new invoice ('online', Razorpay's payment id as its
-- reference), up to the bill. Billed again after that payment was reversed
-- (and the invoice cancelled): it comes off the new bill.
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

  -- The deposit paid online (Task 10.6), unless it is on a bill already.
  select * into v_deposit from public.appointment_deposits
  where tenant_id = v_appt.tenant_id and appointment_id = v_appt.id and status = 'paid'
  for update;
  if found and (v_deposit.invoice_payment_id is null or exists (
    select 1 from public.payments p where p.id = v_deposit.invoice_payment_id and p.status = 'reversed'
  )) then
    v_amount := least(v_deposit.amount, v_invoice.grand_total - v_invoice.amount_paid);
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
revoke all on function public.connect_payment_account(uuid, text, text) from public, anon;
revoke all on function public.disconnect_payment_account(uuid) from public, anon;
grant execute on function public.connect_payment_account(uuid, text, text) to authenticated;
grant execute on function public.disconnect_payment_account(uuid) to authenticated;

revoke all on function public.payment_account_credentials(uuid) from public, anon, authenticated;
revoke all on function public.portal_booking(uuid, uuid) from public, anon, authenticated;
revoke all on function public.set_deposit_order(uuid, text) from public, anon, authenticated;
revoke all on function public.release_deposit(uuid) from public, anon, authenticated;
revoke all on function public.settle_deposit(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.record_deposit_refund(uuid, text, text) from public, anon, authenticated;
revoke all on function public.deposits_to_check(integer) from public, anon, authenticated;
grant execute on function public.payment_account_credentials(uuid) to service_role;
grant execute on function public.portal_booking(uuid, uuid) to service_role;
grant execute on function public.set_deposit_order(uuid, text) to service_role;
grant execute on function public.release_deposit(uuid) to service_role;
grant execute on function public.settle_deposit(uuid, jsonb) to service_role;
grant execute on function public.record_deposit_refund(uuid, text, text) to service_role;
grant execute on function public.deposits_to_check(integer) to service_role;

-- ── Templates (English) ────────────────────────────────────────────────────
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('booking.deposit_refunded', 'email', 'en',
   'Your payment to {{business_name}} has been refunded',
   E'Hi {{customer_name}},\n\nYour deposit of {{amount}} for {{services}} on {{date}} at {{time}} came after the time to pay it had ended, so that booking was already cancelled. We have refunded the payment in full: your bank usually shows it within 5 to 7 working days.\n\nTo book again, please use the booking page. {{contact}}\n\n{{business_name}}');
