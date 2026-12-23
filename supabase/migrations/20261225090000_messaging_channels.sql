-- Phase 10 · Task 10.2: the business's channels, people's preferences and
-- customers' consent (§8.F preferences, §24.9, A11).
--
-- Who gets what:
--
--   Customers (no user account): only on the channels the business uses
--     (tenant_notification_channels; email on, SMS and WhatsApp off until
--     turned on) and the customer accepts (notification_preferences with
--     customer_id): email and SMS unless they said no (transactional
--     messages are allowed, A11); WhatsApp only once they agreed (Meta
--     requires opt-in). Marketing stays customers.marketing_consent.
--   Team members: everything, except the events they may turn off
--     (app_private.optional_notification_events) and did, per channel.
--     Account, billing and plan-limit messages can't be turned off.
--
-- Enforced where messages are queued (app_private.enqueue_notification): a
-- message the recipient turned off, or to a customer on a channel the
-- business doesn't use, is not queued.
--
-- Appointment reminders (FR-APT-15) now go by email and by one phone
-- message: WhatsApp when the business uses it, its template is approved and
-- the customer agreed; otherwise SMS when the business uses it and its DLT
-- template is registered. Never both. They follow every change: the
-- appointment, the customer (now their phone too), their choices, the
-- business's channels and the templates being registered.

-- ── tenant_notification_channels ───────────────────────────────────────────
create table public.tenant_notification_channels (
  tenant_id  uuid not null references public.tenants (id) on delete cascade,
  channel    text not null,
  is_enabled boolean not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,

  constraint tenant_notification_channels_pkey primary key (tenant_id, channel),
  constraint tenant_notification_channels_channel_check check (channel in ('email', 'sms', 'whatsapp'))
);

create index tenant_notification_channels_updated_by_idx on public.tenant_notification_channels (updated_by);

comment on table public.tenant_notification_channels is
  'The channels a business messages its customers on (§8.F). No row: email on, SMS and WhatsApp off.';

create trigger set_updated_at before update on public.tenant_notification_channels
  for each row execute function app_private.set_updated_at();

alter table public.tenant_notification_channels enable row level security;
grant select on public.tenant_notification_channels to authenticated;
grant select, insert, update, delete on public.tenant_notification_channels to service_role;
create policy tenant_notification_channels_select_permitted on public.tenant_notification_channels
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('notifications.template.view')));

-- ── notification_preferences ───────────────────────────────────────────────
create table public.notification_preferences (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  -- A team member's choice…
  user_id     uuid references auth.users (id) on delete cascade,
  -- …or a customer's (their consent record).
  customer_id uuid,
  -- Users: one event. Customers: null, every message on the channel.
  event_key   text,
  channel     text not null,
  enabled     boolean not null,
  -- self: a user's own · staff: recorded by the business · booking, customer
  -- (portal), reply (STOP): later
  source      text not null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users (id) on delete set null,

  constraint notification_preferences_tenant_id_id_key unique (tenant_id, id),
  constraint notification_preferences_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete cascade,
  constraint notification_preferences_one_recipient check ((user_id is null) <> (customer_id is null)),
  constraint notification_preferences_user_event check (user_id is null or event_key is not null),
  constraint notification_preferences_event_key_format
    check (event_key is null or event_key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  constraint notification_preferences_channel_check check (channel in ('email', 'in_app', 'sms', 'whatsapp')),
  constraint notification_preferences_source_check check (source in ('self', 'staff', 'booking', 'customer', 'reply'))
);

create unique index notification_preferences_user_key
  on public.notification_preferences (tenant_id, user_id, event_key, channel) where user_id is not null;
create unique index notification_preferences_customer_key
  on public.notification_preferences (tenant_id, customer_id, channel, coalesce(event_key, ''))
  where customer_id is not null;
create index notification_preferences_user_idx on public.notification_preferences (user_id);
create index notification_preferences_updated_by_idx on public.notification_preferences (updated_by);

comment on table public.notification_preferences is
  'What team members turned off, and what customers accept, per channel (§8.F). Written by functions only.';

create trigger set_updated_at before update on public.notification_preferences
  for each row execute function app_private.set_updated_at();

alter table public.notification_preferences enable row level security;
grant select on public.notification_preferences to authenticated;
grant select, insert, update, delete on public.notification_preferences to service_role;
create policy notification_preferences_select_own on public.notification_preferences
  for select to authenticated
  using (user_id = (select auth.uid()));
create policy notification_preferences_select_customers on public.notification_preferences
  for select to authenticated
  using (customer_id is not null
         and tenant_id in (select app_private.tenant_ids_with_permission('core.customer.view')));

-- ── Rules ──────────────────────────────────────────────────────────────────
-- Events a team member may turn off. Keep in step with USER_NOTIFICATION_EVENTS.
create or replace function app_private.optional_notification_events()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['booking.online', 'invitation.accepted', 'subscription.payment_received', 'usage.warning']
$$;

-- Whether the business messages customers on the channel.
create or replace function app_private.notification_channel_enabled(p_tenant_id uuid, p_channel text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select c.is_enabled from public.tenant_notification_channels c
     where c.tenant_id = p_tenant_id and c.channel = p_channel),
    p_channel in ('email', 'in_app'))
$$;

-- Whether the customer accepts messages on the channel: email and SMS unless
-- they said no, WhatsApp once they agreed.
create or replace function app_private.customer_accepts(p_tenant_id uuid, p_customer_id uuid, p_channel text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.enabled from public.notification_preferences p
     where p.tenant_id = p_tenant_id and p.customer_id = p_customer_id and p.channel = p_channel
       and p.event_key is null),
    p_channel <> 'whatsapp')
$$;

-- Whether the event can be sent on the channel: the template the dispatcher
-- would use (the business's, else the platform's; English, as queued) is
-- active and, for SMS and WhatsApp, registered with the provider.
create or replace function app_private.notification_template_registered(
  p_tenant_id uuid, p_event_key text, p_channel text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select t.channel in ('email', 'in_app') or t.provider_template_id is not null
     from public.notification_templates t
     where t.event_key = p_event_key and t.channel = p_channel and t.is_active and t.locale = 'en'
       and (t.tenant_id = p_tenant_id or t.tenant_id is null)
     order by t.tenant_id is null
     limit 1),
    false)
$$;

-- A reminder can go to the customer on the channel.
create or replace function app_private.reminder_channel_ready(p_tenant_id uuid, p_customer_id uuid, p_channel text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.notification_channel_enabled(p_tenant_id, p_channel)
     and app_private.customer_accepts(p_tenant_id, p_customer_id, p_channel)
     and app_private.notification_template_registered(p_tenant_id, 'appointment.reminder', p_channel)
$$;

revoke all on function app_private.optional_notification_events() from public;
revoke all on function app_private.notification_channel_enabled(uuid, text) from public;
revoke all on function app_private.customer_accepts(uuid, uuid, text) from public;
revoke all on function app_private.notification_template_registered(uuid, text, text) from public;
revoke all on function app_private.reminder_channel_ready(uuid, uuid, text) from public;

-- ── Enqueue: what the recipient turned off is not queued ───────────────────
-- As in 20261224090000_sms_whatsapp_channels, plus the two checks. Returns
-- null when nothing was queued.
create or replace function app_private.enqueue_notification(
  p_tenant_id         uuid,
  p_event_key         text,
  p_channel           text,
  p_recipient_user_id uuid,
  p_recipient_email   text default null,
  p_payload           jsonb default '{}'::jsonb,
  p_send_at           timestamptz default now(),
  p_dedupe_key        text default null,
  p_locale            text default 'en',
  p_recipient_phone   text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  -- A team member turned this event off on this channel.
  if p_recipient_user_id is not null and exists (
    select 1 from public.notification_preferences p
    where p.tenant_id = p_tenant_id and p.user_id = p_recipient_user_id
      and p.event_key = p_event_key and p.channel = p_channel and not p.enabled
  ) then
    return null;
  end if;
  -- Someone outside the team (a customer): only on the channels the business uses.
  if p_recipient_user_id is null and not app_private.notification_channel_enabled(p_tenant_id, p_channel) then
    return null;
  end if;

  insert into public.notifications (
    tenant_id, event_key, channel, recipient_user_id, recipient_email, recipient_phone,
    payload, send_at, dedupe_key, locale
  ) values (
    p_tenant_id, p_event_key, p_channel, p_recipient_user_id, nullif(btrim(p_recipient_email), ''),
    nullif(btrim(p_recipient_phone), ''),
    coalesce(p_payload, '{}'::jsonb), coalesce(p_send_at, now()), p_dedupe_key, coalesce(p_locale, 'en')
  )
  on conflict (dedupe_key) where dedupe_key is not null do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.notifications where dedupe_key = p_dedupe_key;
    return v_id;
  end if;

  insert into public.notification_logs (tenant_id, notification_id, status)
  values (p_tenant_id, v_id, 'queued');
  return v_id;
end;
$$;

-- ── Reminders: email, and WhatsApp or SMS ──────────────────────────────────
alter table public.appointment_reminders
  drop constraint appointment_reminders_channel,
  add constraint appointment_reminders_channel check (channel in ('email', 'sms', 'whatsapp'));

comment on table public.appointment_reminders is
  'Reminders of an appointment (FR-APT-15), by email and WhatsApp or SMS: the queued notifications, cancelled when anything they depend on changes.';

-- The reminders the appointment should have now: reminder_hours (in force at
-- its branch now) before the start, while it is booked or confirmed and that
-- time is still ahead, on each channel that can reach the customer (see the
-- top). The ones it has are kept when nothing in them changed; any other
-- queued one is cancelled (its reminder follows:
-- appointment_reminder_follows_notification).
create or replace function app_private.sync_appointment_reminders(p_tenant_id uuid, p_appointment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_appt         public.appointments;
  v_customer     public.customers;
  v_hours        integer;
  v_send_at      timestamptz;
  v_payload      jsonb;
  v_phone        text;
  -- channel → recipient (email address or phone number)
  v_wanted       jsonb := '{}'::jsonb;
  v_new          jsonb;
  v_kept         uuid[] := '{}';
  v_channel      text;
  v_recipient    text;
  v_id           uuid;
  v_notification uuid;
begin
  select * into v_appt from public.appointments where tenant_id = p_tenant_id and id = p_appointment_id;
  if not found then
    return;
  end if;

  if v_appt.status in ('booked', 'confirmed') then
    v_hours := (app_private.effective_booking_policy(p_tenant_id, v_appt.branch_id)).reminder_hours;
    select * into v_customer from public.customers c
    where c.tenant_id = p_tenant_id and c.id = v_appt.customer_id and c.deleted_at is null;
    if v_customer.id is not null and v_hours > 0
       and v_appt.start_at - make_interval(hours => v_hours) > now() then
      v_send_at := v_appt.start_at - make_interval(hours => v_hours);
      v_payload := app_private.appointment_reminder_payload(v_appt);
    end if;
  end if;

  if v_send_at is not null then
    if v_customer.email is not null
       and app_private.reminder_channel_ready(p_tenant_id, v_customer.id, 'email') then
      v_wanted := v_wanted || jsonb_build_object('email', v_customer.email::text);
    end if;
    if v_customer.phone_e164 is not null then
      v_phone := case
        when app_private.reminder_channel_ready(p_tenant_id, v_customer.id, 'whatsapp') then 'whatsapp'
        when app_private.reminder_channel_ready(p_tenant_id, v_customer.id, 'sms') then 'sms'
      end;
      if v_phone is not null then
        v_wanted := v_wanted || jsonb_build_object(v_phone, v_customer.phone_e164);
      end if;
    end if;
  end if;

  -- Keep what is already right.
  v_new := v_wanted;
  for v_channel, v_recipient in select key, value from jsonb_each_text(v_wanted) loop
    select r.id into v_id
    from public.appointment_reminders r
    join public.notifications n on n.tenant_id = r.tenant_id and n.id = r.notification_id
    where r.tenant_id = p_tenant_id and r.appointment_id = p_appointment_id and r.status = 'scheduled'
      and r.channel = v_channel and r.send_at = v_send_at and n.payload = v_payload
      and (case when v_channel = 'email' then n.recipient_email::text else n.recipient_phone end) = v_recipient
    limit 1;
    if v_id is not null then
      v_kept := v_kept || v_id;
      v_new := v_new - v_channel;
    end if;
  end loop;

  with cancelled as (
    update public.notifications n
       set status = 'cancelled', locked_until = null
      from public.appointment_reminders r
     where r.tenant_id = p_tenant_id and r.appointment_id = p_appointment_id and r.status = 'scheduled'
       and r.id <> all (v_kept)
       and n.tenant_id = r.tenant_id and n.id = r.notification_id and n.status = 'queued'
    returning n.tenant_id, n.id
  )
  insert into public.notification_logs (tenant_id, notification_id, status, detail)
  select tenant_id, id, 'cancelled', 'the appointment changed' from cancelled;

  for v_channel, v_recipient in select key, value from jsonb_each_text(v_new) loop
    v_notification := app_private.enqueue_notification(p_tenant_id, 'appointment.reminder', v_channel, null,
      p_recipient_email => case when v_channel = 'email' then v_recipient end,
      p_payload => v_payload, p_send_at => v_send_at,
      p_recipient_phone => case when v_channel <> 'email' then v_recipient end);
    if v_notification is not null then
      insert into public.appointment_reminders (tenant_id, appointment_id, channel, hours_before, send_at,
                                                notification_id)
      values (p_tenant_id, p_appointment_id, v_channel, v_hours, v_send_at, v_notification);
    end if;
  end loop;
end;
$$;

-- Every upcoming appointment of a customer, or of the whole business.
create or replace function app_private.sync_customer_reminders(p_tenant_id uuid, p_customer_id uuid)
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
    where a.tenant_id = p_tenant_id and a.customer_id = p_customer_id
      and a.status in ('booked', 'confirmed') and a.start_at > now()
    order by a.start_at, a.id
    for update
  loop
    perform app_private.sync_appointment_reminders(p_tenant_id, v_id);
  end loop;
end;
$$;

create or replace function app_private.sync_tenant_reminders(p_tenant_id uuid)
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
    order by a.start_at, a.id
    for update
  loop
    perform app_private.sync_appointment_reminders(p_tenant_id, v_id);
  end loop;
end;
$$;

revoke all on function app_private.sync_customer_reminders(uuid, uuid) from public;
revoke all on function app_private.sync_tenant_reminders(uuid) from public;

-- The customer's name, email address or phone number changed, or they were deleted.
create or replace function app_private.appointment_reminders_on_customer_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.sync_customer_reminders(new.tenant_id, new.id);
  return null;
end;
$$;

drop trigger appointment_reminders_on_customer_change on public.customers;
create trigger appointment_reminders_on_customer_change
  after update of full_name, email, phone_e164, deleted_at on public.customers
  for each row when (old.full_name is distinct from new.full_name or old.email is distinct from new.email
                     or old.phone_e164 is distinct from new.phone_e164
                     or old.deleted_at is distinct from new.deleted_at)
  execute function app_private.appointment_reminders_on_customer_change();

-- An SMS or WhatsApp reminder template was registered, changed or removed:
-- the businesses using that channel (that one, for its own template) follow.
create or replace function app_private.reminders_follow_templates()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row    public.notification_templates;
  v_tenant uuid;
begin
  if tg_op = 'DELETE' then
    v_row := old;
  else
    v_row := new;
  end if;
  if v_row.event_key <> 'appointment.reminder' or v_row.channel not in ('sms', 'whatsapp') then
    return null;
  end if;
  if tg_op = 'UPDATE'
     and old.provider_template_id is not distinct from new.provider_template_id
     and old.is_active = new.is_active and old.locale = new.locale then
    return null;
  end if;

  for v_tenant in
    select c.tenant_id from public.tenant_notification_channels c
    where c.channel = v_row.channel and c.is_enabled
      and (v_row.tenant_id is null or c.tenant_id = v_row.tenant_id)
    order by c.tenant_id
  loop
    perform app_private.sync_tenant_reminders(v_tenant);
  end loop;
  return null;
end;
$$;

revoke all on function app_private.reminders_follow_templates() from public;

create trigger reminders_follow_templates
  after insert or update or delete on public.notification_templates
  for each row execute function app_private.reminders_follow_templates();

-- ── The business's channels ────────────────────────────────────────────────
-- [{ channel, enabled, reminders_ready, updated_at }] for email, sms and
-- whatsapp. reminders_ready: appointment reminders can go on it (for SMS and
-- WhatsApp: the template is registered with the provider).
create or replace function public.notification_settings(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.require_permission(p_tenant_id, 'notifications.template.view');
  return (
    select jsonb_agg(jsonb_build_object(
      'channel', u.channel,
      'enabled', app_private.notification_channel_enabled(p_tenant_id, u.channel),
      'reminders_ready', app_private.notification_template_registered(p_tenant_id, 'appointment.reminder', u.channel),
      'updated_at', c.updated_at
    ) order by u.position)
    from unnest(array['email', 'sms', 'whatsapp']) with ordinality as u(channel, position)
    left join public.tenant_notification_channels c on c.tenant_id = p_tenant_id and c.channel = u.channel
  );
end;
$$;

-- Turns a channel on or off for messages to customers. Upcoming reminders follow.
create or replace function public.set_notification_channel(p_tenant_id uuid, p_channel text, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before boolean;
begin
  perform app_private.require_permission(p_tenant_id, 'notifications.template.manage');
  perform app_private.require_active_tenant(p_tenant_id);
  if p_channel is null or p_channel not in ('email', 'sms', 'whatsapp') then
    raise exception 'channel: use email, sms or whatsapp' using errcode = '22023';
  end if;
  if p_enabled is null then
    raise exception 'enabled: say true or false' using errcode = '22023';
  end if;
  -- One change at a time per business.
  perform pg_advisory_xact_lock(hashtextextended('notification_channels:' || p_tenant_id::text, 0));

  v_before := app_private.notification_channel_enabled(p_tenant_id, p_channel);
  insert into public.tenant_notification_channels (tenant_id, channel, is_enabled, updated_by)
  values (p_tenant_id, p_channel, p_enabled, v_user)
  on conflict (tenant_id, channel) do update
    set is_enabled = excluded.is_enabled, updated_by = excluded.updated_by;

  if v_before is distinct from p_enabled then
    perform app_private.record_audit(p_tenant_id, 'user', v_user, 'notification_channel.changed',
      'notification_channel', p_channel, jsonb_build_object('before', v_before, 'after', p_enabled));
    perform app_private.sync_tenant_reminders(p_tenant_id);
  end if;
end;
$$;

-- ── A team member's own preferences ────────────────────────────────────────
-- Turns an optional event off (or on again) on one of its channels, for the
-- caller in this business. Read them from notification_preferences (own rows).
create or replace function public.set_my_notification_preference(
  p_tenant_id uuid, p_event_key text, p_channel text, p_enabled boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if p_tenant_id is null or p_tenant_id not in (select app_private.current_user_tenant_ids()) then
    raise exception 'you are not a member of this business' using errcode = '42501';
  end if;
  if p_event_key is null or not (p_event_key = any (app_private.optional_notification_events())) then
    raise exception 'event_key: these messages can''t be turned off' using errcode = '22023';
  end if;
  if p_channel is null or not exists (
    select 1 from public.notification_templates t
    where t.tenant_id is null and t.event_key = p_event_key and t.channel = p_channel
  ) then
    raise exception 'channel: these messages aren''t sent that way' using errcode = '22023';
  end if;
  if p_enabled is null then
    raise exception 'enabled: say true or false' using errcode = '22023';
  end if;

  if p_enabled then
    delete from public.notification_preferences
    where tenant_id = p_tenant_id and user_id = v_user and event_key = p_event_key and channel = p_channel;
  else
    insert into public.notification_preferences (tenant_id, user_id, event_key, channel, enabled, source, updated_by)
    values (p_tenant_id, v_user, p_event_key, p_channel, false, 'self', v_user)
    on conflict (tenant_id, user_id, event_key, channel) where user_id is not null do nothing;
  end if;
end;
$$;

-- ── A customer's consent ───────────────────────────────────────────────────
-- Records what the customer accepts on a channel, as told to the business
-- (source staff). Kept either way, with who and when: the consent record.
-- Their upcoming reminders follow.
create or replace function public.set_customer_notification_channel(
  p_tenant_id uuid, p_customer_id uuid, p_channel text, p_enabled boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before boolean;
begin
  perform app_private.require_permission(p_tenant_id, 'core.customer.update');
  perform app_private.require_active_tenant(p_tenant_id);
  if p_channel is null or p_channel not in ('email', 'sms', 'whatsapp') then
    raise exception 'channel: use email, sms or whatsapp' using errcode = '22023';
  end if;
  if p_enabled is null then
    raise exception 'enabled: say true or false' using errcode = '22023';
  end if;
  -- The customer's row lock also orders changes to their choices.
  perform 1 from public.customers
  where tenant_id = p_tenant_id and id = p_customer_id and deleted_at is null
  for update;
  if not found then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;

  v_before := app_private.customer_accepts(p_tenant_id, p_customer_id, p_channel);
  update public.notification_preferences
     set enabled = p_enabled, source = 'staff', updated_by = v_user
   where tenant_id = p_tenant_id and customer_id = p_customer_id and channel = p_channel and event_key is null;
  if not found then
    insert into public.notification_preferences (tenant_id, customer_id, channel, enabled, source, updated_by)
    values (p_tenant_id, p_customer_id, p_channel, p_enabled, 'staff', v_user);
  end if;

  if v_before is distinct from p_enabled then
    perform app_private.record_audit(p_tenant_id, 'user', v_user, 'customer.channel_changed', 'customer',
      p_customer_id::text, jsonb_build_object('channel', p_channel, 'before', v_before, 'after', p_enabled));
    perform app_private.sync_customer_reminders(p_tenant_id, p_customer_id);
  end if;
end;
$$;

revoke all on function public.notification_settings(uuid) from public, anon;
revoke all on function public.set_notification_channel(uuid, text, boolean) from public, anon;
revoke all on function public.set_my_notification_preference(uuid, text, text, boolean) from public, anon;
revoke all on function public.set_customer_notification_channel(uuid, uuid, text, boolean) from public, anon;
grant execute on function public.notification_settings(uuid) to authenticated;
grant execute on function public.set_notification_channel(uuid, text, boolean) to authenticated;
grant execute on function public.set_my_notification_preference(uuid, text, text, boolean) to authenticated;
grant execute on function public.set_customer_notification_channel(uuid, uuid, text, boolean) to authenticated;
