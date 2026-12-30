-- Phase 11 · Task 11.10: birthday, anniversary and re-visit messages (FR-CRM-08).
--
-- A business can greet its customers on their birthday and anniversary, and
-- remind those who haven't been back for a while. Each kind is off until the
-- business turns it on (customer_reminder_settings; CRM module).
--
--   · To whom: customers who agreed to marketing messages
--     (customers.marketing_consent), not deleted, by email and by WhatsApp
--     else SMS: on the channels the business uses, that the customer accepts
--     and that have a template ready, as for feedback requests.
--   · Birthday and anniversary: on the day in the business's time zone
--     (customers.dob, customers.anniversary). Someone born on 29 February is
--     greeted on 28 February in other years. Once a year each.
--   · Re-visit: revisit_after_days (7–365, 45 by default) after the
--     customer's last completed appointment, unless they have booked again
--     since. Once per visit.
--   · When: the scheduler calls queue_customer_reminders() hourly. Each
--     business is done once a day, from send_hour (6–21, 10 by default) in
--     its time zone. Re-visits missed while the job didn't run are caught up
--     (up to 7 days); greetings are never sent late.
--
-- The messages (customer.birthday, customer.anniversary, customer.revisit)
-- are customer events, so they are linked to the customer and show in their
-- contact history (Task 11.6). Their emails can be changed by the business
-- like the other customer emails (Task 10.3).
--
-- The team: get_customer_reminder_settings / set_customer_reminder_settings
-- (crm.note.view / crm.note.update; audited) and upcoming_customer_dates
-- (birthdays and anniversaries coming up; core.customer.view and
-- crm.note.view).
--
-- Error codes: 22023 invalid input · 42501 not allowed.

-- ── Settings ───────────────────────────────────────────────────────────────
create table public.customer_reminder_settings (
  tenant_id           uuid primary key references public.tenants (id) on delete restrict,
  birthday_enabled    boolean not null default false,
  anniversary_enabled boolean not null default false,
  revisit_enabled     boolean not null default false,
  revisit_after_days  integer not null default 45,
  send_hour           integer not null default 10,
  -- The business's day (in its time zone) the job last did it for.
  last_run_on         date,
  -- When the settings last changed (set_customer_reminder_settings), not the job.
  updated_at          timestamptz not null default now(),
  updated_by          uuid references auth.users (id) on delete set null,

  constraint customer_reminder_settings_revisit_range check (revisit_after_days between 7 and 365),
  constraint customer_reminder_settings_send_hour_range check (send_hour between 6 and 21)
);

comment on table public.customer_reminder_settings is
  'Which birthday, anniversary and re-visit messages a business sends its customers, and when (Task 11.10). No row: none. Through get_customer_reminder_settings() / set_customer_reminder_settings(); queue_customer_reminders() keeps last_run_on.';

alter table public.customer_reminder_settings enable row level security;
revoke all on public.customer_reminder_settings from authenticated, anon;
grant select, insert, update, delete on public.customer_reminder_settings to service_role;

-- ── Helpers ────────────────────────────────────────────────────────────────
-- Whether a date (a birthday, an anniversary) falls on the day, whatever the
-- year; 29 February falls on 28 February in other years.
create or replace function app_private.same_day_of_year(p_date date, p_day date)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_date is not null and (
    (extract(month from p_date) = extract(month from p_day) and extract(day from p_date) = extract(day from p_day))
    or (extract(month from p_date) = 2 and extract(day from p_date) = 29
        and extract(month from p_day) = 2 and extract(day from p_day) = 28
        and extract(day from make_date(extract(year from p_day)::integer, 3, 1) - 1) = 28))
$$;

-- A message of the event can go to the customer on the channel.
create or replace function app_private.customer_message_ready(
  p_tenant_id uuid, p_customer_id uuid, p_event_key text, p_channel text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.notification_channel_enabled(p_tenant_id, p_channel)
     and app_private.customer_accepts(p_tenant_id, p_customer_id, p_channel)
     and app_private.notification_template_registered(p_tenant_id, p_event_key, p_channel)
$$;

-- Queues the event's message to the customer: by email, and by WhatsApp else
-- SMS. p_key makes it once only (the dedupe key is event:key:channel).
-- Whether anything was queued.
create or replace function app_private.queue_customer_message(
  p_customer public.customers, p_event_key text, p_key text, p_payload jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_sent  boolean := false;
begin
  if p_customer.email is not null
     and app_private.customer_message_ready(p_customer.tenant_id, p_customer.id, p_event_key, 'email') then
    v_sent := app_private.enqueue_notification(p_customer.tenant_id, p_event_key, 'email', null,
                p_customer.email::text, p_payload, now(),
                p_dedupe_key => p_event_key || ':' || p_key || ':email') is not null;
  end if;
  v_phone := case
    when p_customer.phone_e164 is null then null
    when app_private.customer_message_ready(p_customer.tenant_id, p_customer.id, p_event_key, 'whatsapp') then 'whatsapp'
    when app_private.customer_message_ready(p_customer.tenant_id, p_customer.id, p_event_key, 'sms') then 'sms'
  end;
  if v_phone is not null then
    v_sent := (app_private.enqueue_notification(p_customer.tenant_id, p_event_key, v_phone, null,
                 null, p_payload, now(), p_dedupe_key => p_event_key || ':' || p_key || ':' || v_phone,
                 p_recipient_phone => p_customer.phone_e164) is not null) or v_sent;
  end if;
  return v_sent;
end;
$$;

revoke all on function app_private.same_day_of_year(date, date) from public;
revoke all on function app_private.customer_message_ready(uuid, uuid, text, text) from public;
revoke all on function app_private.queue_customer_message(public.customers, text, text, jsonb) from public;

-- ── The job ────────────────────────────────────────────────────────────────
-- Queues the day's messages for each business whose send hour has come and
-- that hasn't had them today. { businesses, birthdays, anniversaries,
-- revisits }: the businesses done, and the customers messaged. Service role.
create or replace function public.queue_customer_reminders(p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings      record;
  v_local         timestamp;
  v_today         date;
  v_since         date;
  v_customer      public.customers;
  v_visit         record;
  v_businesses    integer := 0;
  v_birthdays     integer := 0;
  v_anniversaries integer := 0;
  v_revisits      integer := 0;
begin
  for v_settings in
    select s.*, coalesce(ts.timezone, 'Asia/Kolkata') as zone
    from public.customer_reminder_settings s
    join public.tenants t on t.id = s.tenant_id and t.status = 'active'
    left join public.tenant_settings ts on ts.tenant_id = s.tenant_id
    where s.birthday_enabled or s.anniversary_enabled or s.revisit_enabled
    order by s.tenant_id
    for update of s skip locked
  loop
    v_local := p_now at time zone v_settings.zone;
    v_today := v_local::date;
    continue when extract(hour from v_local) < v_settings.send_hour
               or v_settings.last_run_on >= v_today
               or not app_private.has_crm_module(v_settings.tenant_id);
    v_businesses := v_businesses + 1;

    if v_settings.birthday_enabled then
      for v_customer in
        select c.* from public.customers c
        where c.tenant_id = v_settings.tenant_id and c.deleted_at is null and c.marketing_consent
          and app_private.same_day_of_year(c.dob, v_today)
      loop
        if app_private.queue_customer_message(v_customer, 'customer.birthday',
             v_customer.id || ':' || extract(year from v_today)::integer,
             jsonb_build_object('customer_id', v_customer.id, 'customer_name', v_customer.full_name)) then
          v_birthdays := v_birthdays + 1;
        end if;
      end loop;
    end if;

    if v_settings.anniversary_enabled then
      for v_customer in
        select c.* from public.customers c
        where c.tenant_id = v_settings.tenant_id and c.deleted_at is null and c.marketing_consent
          and app_private.same_day_of_year(c.anniversary, v_today)
      loop
        if app_private.queue_customer_message(v_customer, 'customer.anniversary',
             v_customer.id || ':' || extract(year from v_today)::integer,
             jsonb_build_object('customer_id', v_customer.id, 'customer_name', v_customer.full_name)) then
          v_anniversaries := v_anniversaries + 1;
        end if;
      end loop;
    end if;

    if v_settings.revisit_enabled then
      -- Last visits that reached revisit_after_days since the last run (one
      -- day the first time; at most 7 days back).
      v_since := greatest(coalesce(v_settings.last_run_on, v_today - 1), v_today - 7);
      for v_visit in
        select c as customer, last.id as appointment_id, last.start_at, b.name as branch_name
        from public.customers c
        cross join lateral (
          select a.id, a.start_at, a.branch_id from public.appointments a
          where a.tenant_id = c.tenant_id and a.customer_id = c.id and a.status = 'completed'
          order by a.start_at desc
          limit 1
        ) last
        join public.tenant_branches b on b.tenant_id = c.tenant_id and b.id = last.branch_id
        where c.tenant_id = v_settings.tenant_id and c.deleted_at is null and c.marketing_consent
          and (last.start_at at time zone v_settings.zone)::date
              between v_since - v_settings.revisit_after_days + 1 and v_today - v_settings.revisit_after_days
          -- Booked again since: no reminder.
          and not exists (
            select 1 from public.appointments n
            where n.tenant_id = c.tenant_id and n.customer_id = c.id and n.start_at > last.start_at
              and n.status not in ('cancelled', 'no_show'))
      loop
        if app_private.queue_customer_message(v_visit.customer, 'customer.revisit', v_visit.appointment_id::text,
             jsonb_build_object('customer_id', (v_visit.customer).id,
                                'customer_name', (v_visit.customer).full_name,
                                'branch_name', v_visit.branch_name,
                                'last_visit', to_char(v_visit.start_at at time zone v_settings.zone, 'FMDD FMMonth YYYY'))) then
          v_revisits := v_revisits + 1;
        end if;
      end loop;
    end if;

    update public.customer_reminder_settings set last_run_on = v_today where tenant_id = v_settings.tenant_id;
  end loop;

  return jsonb_build_object('businesses', v_businesses, 'birthdays', v_birthdays,
                            'anniversaries', v_anniversaries, 'revisits', v_revisits);
end;
$$;

-- ── Settings, for the team ─────────────────────────────────────────────────
-- { birthday, anniversary, revisit, revisit_after_days, send_hour }.
create or replace function app_private.customer_reminder_settings_json(p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'birthday', coalesce(max(s.birthday_enabled::int), 0) = 1,
    'anniversary', coalesce(max(s.anniversary_enabled::int), 0) = 1,
    'revisit', coalesce(max(s.revisit_enabled::int), 0) = 1,
    'revisit_after_days', coalesce(max(s.revisit_after_days), 45),
    'send_hour', coalesce(max(s.send_hour), 10))
  from public.customer_reminder_settings s
  where s.tenant_id = p_tenant_id
$$;
revoke all on function app_private.customer_reminder_settings_json(uuid) from public;

-- Needs crm.note.view.
create or replace function public.get_customer_reminder_settings(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'crm.note.view');
  return app_private.customer_reminder_settings_json(p_tenant_id);
end;
$$;

-- p_settings: any of { birthday, anniversary, revisit, revisit_after_days,
-- send_hour }. Needs crm.note.update. Audited.
create or replace function public.set_customer_reminder_settings(p_tenant_id uuid, p_settings jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before jsonb;
  v_after  jsonb;
  v_key    text;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'crm.note.update');
  perform app_private.require_active_tenant(p_tenant_id);
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_settings,
    array['birthday', 'anniversary', 'revisit', 'revisit_after_days', 'send_hour']);
  foreach v_key in array array['birthday', 'anniversary', 'revisit'] loop
    if p_settings ? v_key and jsonb_typeof(p_settings -> v_key) <> 'boolean' then
      raise exception '%: expected true or false', v_key using errcode = '22023';
    end if;
  end loop;
  if p_settings ? 'revisit_after_days' and not coalesce(
       app_private.json_whole_number_between(p_settings -> 'revisit_after_days', 7, 365), false) then
    raise exception 'revisit_after_days: choose 7 to 365 days' using errcode = '22023';
  end if;
  if p_settings ? 'send_hour' and not coalesce(
       app_private.json_whole_number_between(p_settings -> 'send_hour', 6, 21), false) then
    raise exception 'send_hour: choose an hour from 6 to 21' using errcode = '22023';
  end if;

  v_before := app_private.customer_reminder_settings_json(p_tenant_id);
  v_after := v_before || p_settings;
  insert into public.customer_reminder_settings
    (tenant_id, birthday_enabled, anniversary_enabled, revisit_enabled, revisit_after_days, send_hour, updated_by)
  values (p_tenant_id, (v_after ->> 'birthday')::boolean, (v_after ->> 'anniversary')::boolean,
          (v_after ->> 'revisit')::boolean, (v_after ->> 'revisit_after_days')::integer,
          (v_after ->> 'send_hour')::integer, v_user)
  on conflict (tenant_id) do update
    set birthday_enabled = excluded.birthday_enabled, anniversary_enabled = excluded.anniversary_enabled,
        revisit_enabled = excluded.revisit_enabled, revisit_after_days = excluded.revisit_after_days,
        send_hour = excluded.send_hour, updated_at = now(), updated_by = excluded.updated_by;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'customer_reminders.settings_changed', 'tenant',
    p_tenant_id::text, jsonb_build_object('before', v_before, 'after', v_after));
  return v_after;
end;
$$;

-- ── Coming up, for the team ────────────────────────────────────────────────
-- Birthdays and anniversaries in the next p_days days (1–31, today first), in
-- the business's time zone: [{ customer_id, full_name, kind, on, years,
-- marketing_consent }], by day then name, at most 200. years: how old they
-- turn, or how many years married; null when the year isn't known (before
-- 1901 is taken as unknown). Needs core.customer.view and crm.note.view.
create or replace function public.upcoming_customer_dates(p_tenant_id uuid, p_days integer default 7)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date;
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'core.customer.view');
  perform app_private.require_permission(p_tenant_id, 'crm.note.view');
  if p_days is null or p_days not between 1 and 31 then
    raise exception 'days: choose 1 to 31' using errcode = '22023';
  end if;
  v_today := (now() at time zone app_private.branch_time_zone(p_tenant_id, null))::date;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'customer_id', u.id, 'full_name', u.full_name, 'kind', u.kind, 'on', u.day,
      'years', case when extract(year from u.date) > 1900 then extract(year from u.day)::integer - extract(year from u.date)::integer end,
      'marketing_consent', u.marketing_consent
    ) order by u.day, u.full_name, u.kind)
    from (
      select c.id, c.full_name, c.marketing_consent, k.kind, k.date, d.day::date as day
      from public.customers c
      cross join lateral (values ('birthday', c.dob), ('anniversary', c.anniversary)) k (kind, date)
      cross join generate_series(v_today, v_today + (p_days - 1), interval '1 day') d (day)
      where c.tenant_id = p_tenant_id and c.deleted_at is null and k.date is not null
        and app_private.same_day_of_year(k.date, d.day::date)
      order by d.day, c.full_name, k.kind
      limit 200
    ) u
  ), '[]'::jsonb);
end;
$$;

-- ── Templates (English) ────────────────────────────────────────────────────
-- SMS and WhatsApp go out once registered (provider_template_id).
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('customer.birthday', 'email', 'en',
   'Happy birthday from {{business_name}}',
   E'Hi {{customer_name}},\n\nEveryone at {{business_name}} wishes you a very happy birthday!\n\nWe''d love to see you soon: {{site_url}}/book\n\n{{business_name}}'),
  ('customer.birthday', 'sms', 'en',
   'Birthday greeting',
   'Happy birthday, {{customer_name}}! Best wishes from all of us at {{business_name}}.'),
  ('customer.birthday', 'whatsapp', 'en',
   'Birthday greeting',
   'Happy birthday, {{customer_name}}! Best wishes from all of us at {{business_name}}. We''d love to see you soon: {{site_url}}/book'),
  ('customer.anniversary', 'email', 'en',
   'Happy anniversary from {{business_name}}',
   E'Hi {{customer_name}},\n\nHappy anniversary! Everyone at {{business_name}} wishes you a wonderful day.\n\nWe''d love to see you soon: {{site_url}}/book\n\n{{business_name}}'),
  ('customer.anniversary', 'sms', 'en',
   'Anniversary greeting',
   'Happy anniversary, {{customer_name}}! Best wishes from all of us at {{business_name}}.'),
  ('customer.anniversary', 'whatsapp', 'en',
   'Anniversary greeting',
   'Happy anniversary, {{customer_name}}! Best wishes from all of us at {{business_name}}. We''d love to see you soon: {{site_url}}/book'),
  ('customer.revisit', 'email', 'en',
   'We miss you at {{business_name}}',
   E'Hi {{customer_name}},\n\nIt''s been a while since your last visit to {{branch_name}} on {{last_visit}}. Whenever you''re ready, book your next one here: {{site_url}}/book\n\n{{business_name}}'),
  ('customer.revisit', 'sms', 'en',
   'Re-visit reminder',
   'Hi {{customer_name}}, it''s been a while since your last visit to {{business_name}}. Book your next one: {{site_url}}/book'),
  ('customer.revisit', 'whatsapp', 'en',
   'Re-visit reminder',
   'Hi {{customer_name}}, it''s been a while since your last visit to {{branch_name}} on {{last_visit}}. Book your next one whenever you''re ready: {{site_url}}/book');

-- ── Their emails can be changed by the business (Task 10.3) ────────────────
create or replace function app_private.editable_notification_templates()
returns table (event_key text, channel text)
language sql
immutable
set search_path = ''
as $$
  select * from (values ('appointment.reminder', 'email'), ('booking.received', 'email'),
                        ('customer.birthday', 'email'), ('customer.anniversary', 'email'),
                        ('customer.revisit', 'email')) as e (event_key, channel)
$$;
revoke all on function app_private.editable_notification_templates() from public;

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.queue_customer_reminders(timestamptz) from public, anon, authenticated;
revoke all on function public.get_customer_reminder_settings(uuid) from public, anon;
revoke all on function public.set_customer_reminder_settings(uuid, jsonb) from public, anon;
revoke all on function public.upcoming_customer_dates(uuid, integer) from public, anon;
grant execute on function public.queue_customer_reminders(timestamptz) to service_role;
grant execute on function public.get_customer_reminder_settings(uuid) to authenticated;
grant execute on function public.set_customer_reminder_settings(uuid, jsonb) to authenticated;
grant execute on function public.upcoming_customer_dates(uuid, integer) to authenticated;
