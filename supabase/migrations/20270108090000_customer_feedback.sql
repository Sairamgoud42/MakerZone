-- Phase 11 · Task 11.7: customer feedback (FR-CRM-09).
--
-- After a visit, the customer is asked how it went: a rating from 1 to 5 and,
-- if they like, a comment, on a page of the business's own site.
--
--   1. When an appointment is marked completed and the business asks for
--      feedback (feedback_settings, off until turned on; CRM module), a
--      request is queued for delay_hours later (0–72, 2 by default): by email,
--      and by WhatsApp else SMS, on the channels the business uses, the
--      customer accepts and that have a template ready
--      (appointment.feedback_request). Not when the customer was asked in the
--      last 7 days, nor for a customer with no channel to reach them.
--   2. The message links to <site>/feedback/<token>. The token is random
--      (192 bits); only its hash is kept (appointment_feedback.token_hash).
--      The link works for 30 days after the request goes out; the answer can
--      be changed until then.
--   3. An appointment no longer completed loses its unanswered request (its
--      queued messages are cancelled); a deleted customer's queued requests
--      are cancelled too, and so are those of a request already answered.
--
-- The team reads it with list_feedback (core.customer.view and crm.note.view):
-- the answers, latest first, and a summary (asked, answered, average, how
-- many of each rating). get_feedback_settings / set_feedback_settings (the
-- latter crm.note.update) say whether and when to ask.
--
-- The site reads and answers a request with feedback_request /
-- submit_feedback, for the service role only (the customer has no account).
--
-- claim_notifications now gives the business's slug, for the dispatcher's
-- {{site_url}}.
--
-- Error codes: 22023 invalid input · P0002 not found · MZ028 the link has
-- expired · 42501 not allowed.

-- ── Settings ───────────────────────────────────────────────────────────────
create table public.feedback_settings (
  tenant_id   uuid primary key references public.tenants (id) on delete restrict,
  is_enabled  boolean not null default false,
  delay_hours integer not null default 2,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users (id) on delete set null,

  constraint feedback_settings_delay_range check (delay_hours between 0 and 72)
);

comment on table public.feedback_settings is
  'Whether and when a business asks customers for feedback after a visit (Task 11.7). No row: not asking. Through get_feedback_settings() / set_feedback_settings().';

alter table public.feedback_settings enable row level security;
revoke all on public.feedback_settings from authenticated, anon;
grant select, insert, update, delete on public.feedback_settings to service_role;

create trigger set_updated_at before update on public.feedback_settings
  for each row execute function app_private.set_updated_at();

-- ── Requests and answers ───────────────────────────────────────────────────
create table public.appointment_feedback (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id) on delete restrict,
  customer_id    uuid not null,
  appointment_id uuid not null,
  -- sha-256 (hex) of the token in the link.
  token_hash     text not null,
  -- When the request goes out, and until when its link works.
  requested_at   timestamptz not null,
  expires_at     timestamptz not null,
  rating         smallint,
  comment        text,
  submitted_at   timestamptz,
  created_at     timestamptz not null default now(),

  constraint appointment_feedback_tenant_id_id_key unique (tenant_id, id),
  constraint appointment_feedback_appointment_key unique (tenant_id, appointment_id),
  constraint appointment_feedback_token_key unique (token_hash),
  constraint appointment_feedback_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete cascade,
  constraint appointment_feedback_appointment_fkey foreign key (tenant_id, appointment_id)
    references public.appointments (tenant_id, id) on delete cascade,
  constraint appointment_feedback_rating_range check (rating between 1 and 5),
  constraint appointment_feedback_answered check ((rating is null) = (submitted_at is null)),
  constraint appointment_feedback_comment check (
    comment is null or (rating is not null and char_length(btrim(comment)) between 1 and 1000)),
  constraint appointment_feedback_window check (expires_at > requested_at)
);

create index appointment_feedback_customer_idx on public.appointment_feedback (tenant_id, customer_id, requested_at desc);
create index appointment_feedback_answered_idx on public.appointment_feedback (tenant_id, submitted_at desc)
  where submitted_at is not null;

comment on table public.appointment_feedback is
  'A request for feedback after a completed appointment, and the customer''s answer (Task 11.7). Read through list_feedback() and, on the site, feedback_request().';

alter table public.appointment_feedback enable row level security;
revoke all on public.appointment_feedback from authenticated, anon;
grant select, insert, update, delete on public.appointment_feedback to service_role;

-- ── Helpers ────────────────────────────────────────────────────────────────
-- Whether the business has the CRM module, on.
create or replace function app_private.has_crm_module(p_tenant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.tenant_entitlements te
                 where te.tenant_id = p_tenant_id and te.module_key = 'crm'
                   and (te.valid_until is null or te.valid_until > now()))
     and exists (select 1 from public.tenant_modules tm
                 where tm.tenant_id = p_tenant_id and tm.module_key = 'crm' and tm.is_enabled)
$$;

-- A feedback request can go to the customer on the channel.
create or replace function app_private.feedback_channel_ready(p_tenant_id uuid, p_customer_id uuid, p_channel text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.notification_channel_enabled(p_tenant_id, p_channel)
     and app_private.customer_accepts(p_tenant_id, p_customer_id, p_channel)
     and app_private.notification_template_registered(p_tenant_id, 'appointment.feedback_request', p_channel)
$$;

-- The dedupe keys of a request's messages, one per channel.
create or replace function app_private.feedback_dedupe_keys(p_feedback_id uuid)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array(select 'appointment.feedback_request:' || p_feedback_id || ':' || c
               from unnest(array['email', 'sms', 'whatsapp']) c)
$$;

-- Cancels a request's messages not sent yet.
create or replace function app_private.cancel_feedback_messages(p_tenant_id uuid, p_feedback_id uuid, p_why text)
returns void
language sql
security definer
set search_path = ''
as $$
  with cancelled as (
    update public.notifications n
       set status = 'cancelled', locked_until = null
     where n.tenant_id = p_tenant_id and n.status = 'queued'
       and n.dedupe_key = any (app_private.feedback_dedupe_keys(p_feedback_id))
    returning n.tenant_id, n.id
  )
  insert into public.notification_logs (tenant_id, notification_id, status, detail)
  select tenant_id, id, 'cancelled', p_why from cancelled
$$;

revoke all on function app_private.has_crm_module(uuid) from public;
revoke all on function app_private.feedback_channel_ready(uuid, uuid, text) from public;
revoke all on function app_private.feedback_dedupe_keys(uuid) from public;
revoke all on function app_private.cancel_feedback_messages(uuid, uuid, text) from public;

-- ── Asking ─────────────────────────────────────────────────────────────────
-- Queues the request for a completed appointment, if the business asks for
-- feedback and the customer can be reached. At most one per appointment, and
-- none when the customer was asked in the last 7 days.
create or replace function app_private.request_appointment_feedback(p_appointment public.appointments)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.feedback_settings;
  v_customer public.customers;
  v_send_at  timestamptz;
  v_phone    text;
  v_token    text;
  v_id       uuid;
  v_payload  jsonb;
  v_sent     integer := 0;
begin
  select * into v_settings from public.feedback_settings where tenant_id = p_appointment.tenant_id;
  if not coalesce(v_settings.is_enabled, false) or not app_private.has_crm_module(p_appointment.tenant_id) then
    return;
  end if;
  select * into v_customer from public.customers
  where tenant_id = p_appointment.tenant_id and id = p_appointment.customer_id and deleted_at is null;
  if not found then
    return;
  end if;
  if exists (select 1 from public.appointment_feedback f
             where f.tenant_id = p_appointment.tenant_id
               and (f.appointment_id = p_appointment.id
                    or (f.customer_id = v_customer.id and f.requested_at > now() - interval '7 days'))) then
    return;
  end if;

  v_phone := case
    when v_customer.phone_e164 is null then null
    when app_private.feedback_channel_ready(p_appointment.tenant_id, v_customer.id, 'whatsapp') then 'whatsapp'
    when app_private.feedback_channel_ready(p_appointment.tenant_id, v_customer.id, 'sms') then 'sms'
  end;
  if v_phone is null and (v_customer.email is null
     or not app_private.feedback_channel_ready(p_appointment.tenant_id, v_customer.id, 'email')) then
    return;
  end if;

  v_send_at := now() + make_interval(hours => v_settings.delay_hours);
  -- 24 random bytes, base64url: 32 characters.
  v_token := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_');
  insert into public.appointment_feedback (tenant_id, customer_id, appointment_id, token_hash, requested_at, expires_at)
  values (p_appointment.tenant_id, v_customer.id, p_appointment.id, app_private.customer_secret_hash(v_token),
          v_send_at, v_send_at + interval '30 days')
  returning id into v_id;

  v_payload := jsonb_build_object('feedback_id', v_id, 'token', v_token)
    || (select jsonb_object_agg(e.key, e.value)
        from jsonb_each(app_private.appointment_reminder_payload(p_appointment)) e
        where e.key in ('appointment_id', 'customer_name', 'date', 'services', 'branch_name'));

  if v_customer.email is not null
     and app_private.feedback_channel_ready(p_appointment.tenant_id, v_customer.id, 'email') then
    if app_private.enqueue_notification(p_appointment.tenant_id, 'appointment.feedback_request', 'email', null,
         v_customer.email::text, v_payload, v_send_at,
         p_dedupe_key => 'appointment.feedback_request:' || v_id || ':email') is not null then
      v_sent := v_sent + 1;
    end if;
  end if;
  if v_phone is not null then
    if app_private.enqueue_notification(p_appointment.tenant_id, 'appointment.feedback_request', v_phone, null,
         null, v_payload, v_send_at, p_dedupe_key => 'appointment.feedback_request:' || v_id || ':' || v_phone,
         p_recipient_phone => v_customer.phone_e164) is not null then
      v_sent := v_sent + 1;
    end if;
  end if;
  -- Nothing could be queued after all: no request.
  if v_sent = 0 then
    delete from public.appointment_feedback where id = v_id;
  end if;
end;
$$;

-- An appointment marked completed is asked about; one no longer completed
-- loses its unanswered request.
create or replace function app_private.appointment_feedback_on_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if new.status = 'completed' then
    perform app_private.request_appointment_feedback(new);
  elsif old.status = 'completed' then
    select id into v_id from public.appointment_feedback
    where tenant_id = new.tenant_id and appointment_id = new.id and submitted_at is null;
    if v_id is not null then
      perform app_private.cancel_feedback_messages(new.tenant_id, v_id, 'the appointment is no longer completed');
      delete from public.appointment_feedback where id = v_id;
    end if;
  end if;
  return null;
end;
$$;

create trigger appointment_feedback_on_status
  after update of status on public.appointments
  for each row when (old.status is distinct from new.status)
  execute function app_private.appointment_feedback_on_status();

-- A deleted customer is not asked.
create or replace function app_private.appointment_feedback_on_customer_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  for v_id in
    select id from public.appointment_feedback
    where tenant_id = new.tenant_id and customer_id = new.id
  loop
    perform app_private.cancel_feedback_messages(new.tenant_id, v_id, 'the customer was deleted');
  end loop;
  return null;
end;
$$;

create trigger appointment_feedback_on_customer_delete
  after update of deleted_at on public.customers
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function app_private.appointment_feedback_on_customer_delete();

revoke all on function app_private.request_appointment_feedback(public.appointments) from public;
revoke all on function app_private.appointment_feedback_on_status() from public;
revoke all on function app_private.appointment_feedback_on_customer_delete() from public;

-- ── Settings, for the team ─────────────────────────────────────────────────
-- { enabled, delay_hours }. Needs crm.note.view.
create or replace function public.get_feedback_settings(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_settings public.feedback_settings;
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'crm.note.view');
  select * into v_settings from public.feedback_settings where tenant_id = p_tenant_id;
  return jsonb_build_object('enabled', coalesce(v_settings.is_enabled, false),
                            'delay_hours', coalesce(v_settings.delay_hours, 2));
end;
$$;

-- p_settings: { enabled?, delay_hours? }. Needs crm.note.update. Audited.
create or replace function public.set_feedback_settings(p_tenant_id uuid, p_settings jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_before  jsonb;
  v_enabled boolean;
  v_hours   integer;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'crm.note.update');
  perform app_private.require_active_tenant(p_tenant_id);
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_settings, array['enabled', 'delay_hours']);
  select jsonb_build_object('enabled', coalesce(max(s.is_enabled::int), 0) = 1, 'delay_hours', coalesce(max(s.delay_hours), 2))
    into v_before
  from public.feedback_settings s where s.tenant_id = p_tenant_id;
  v_enabled := (v_before ->> 'enabled')::boolean;
  v_hours := (v_before ->> 'delay_hours')::integer;

  if p_settings ? 'enabled' then
    if jsonb_typeof(p_settings -> 'enabled') <> 'boolean' then
      raise exception 'enabled: expected true or false' using errcode = '22023';
    end if;
    v_enabled := (p_settings ->> 'enabled')::boolean;
  end if;
  if p_settings ? 'delay_hours' then
    if jsonb_typeof(p_settings -> 'delay_hours') <> 'number'
       or (p_settings ->> 'delay_hours')::numeric not between 0 and 72
       or (p_settings ->> 'delay_hours')::numeric <> trunc((p_settings ->> 'delay_hours')::numeric) then
      raise exception 'delay_hours: choose 0 to 72 hours' using errcode = '22023';
    end if;
    v_hours := (p_settings ->> 'delay_hours')::integer;
  end if;

  insert into public.feedback_settings (tenant_id, is_enabled, delay_hours, updated_by)
  values (p_tenant_id, v_enabled, v_hours, v_user)
  on conflict (tenant_id) do update
    set is_enabled = excluded.is_enabled, delay_hours = excluded.delay_hours, updated_by = excluded.updated_by;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'feedback.settings_changed', 'tenant',
    p_tenant_id::text, jsonb_build_object('before', v_before,
                                          'after', jsonb_build_object('enabled', v_enabled, 'delay_hours', v_hours)));
  return jsonb_build_object('enabled', v_enabled, 'delay_hours', v_hours);
end;
$$;

-- ── The answers, for the team ──────────────────────────────────────────────
-- { items, total, summary }: answers latest first, p_limit (1–100) from
-- p_offset; of one customer when given, of one rating when given.
--   items: [{ id, customer_id, customer_name, rating, comment, submitted_at,
--             visit_at, services, branch_name }]
--   summary (of the customer when given, of every rating): { asked (requests
--     gone out), answered, average (one decimal, null with none), ratings:
--     [how many 1s, 2s, 3s, 4s, 5s] }
-- Needs core.customer.view and crm.note.view. Deleted customers' are left out.
create or replace function public.list_feedback(
  p_tenant_id uuid, p_customer_id uuid default null, p_rating integer default null,
  p_limit integer default 25, p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit  integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'core.customer.view');
  perform app_private.require_permission(p_tenant_id, 'crm.note.view');
  if p_customer_id is not null then
    perform app_private.visible_customer(p_tenant_id, p_customer_id);
  end if;
  if p_rating is not null and p_rating not between 1 and 5 then
    raise exception 'rating: choose 1 to 5' using errcode = '22023';
  end if;

  return (
    with mine as (
      select f.* from public.appointment_feedback f
      join public.customers c on c.tenant_id = f.tenant_id and c.id = f.customer_id and c.deleted_at is null
      where f.tenant_id = p_tenant_id and (p_customer_id is null or f.customer_id = p_customer_id)
    ),
    answered as (
      select f.* from mine f where f.submitted_at is not null and (p_rating is null or f.rating = p_rating)
    )
    select jsonb_build_object(
      'items', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', f.id, 'customer_id', f.customer_id, 'customer_name', c.full_name, 'rating', f.rating,
                 'comment', f.comment, 'submitted_at', f.submitted_at, 'visit_at', a.start_at,
                 'services', (select string_agg(s.name, ', ' order by l.position)
                              from public.appointment_services l
                              join public.services s on s.tenant_id = l.tenant_id and s.id = l.service_id
                              where l.tenant_id = a.tenant_id and l.appointment_id = a.id),
                 'branch_name', b.name)
               order by f.submitted_at desc, f.id desc)
        from (select * from answered order by submitted_at desc, id desc limit v_limit offset v_offset) f
        join public.customers c on c.tenant_id = f.tenant_id and c.id = f.customer_id
        join public.appointments a on a.tenant_id = f.tenant_id and a.id = f.appointment_id
        join public.tenant_branches b on b.tenant_id = a.tenant_id and b.id = a.branch_id), '[]'::jsonb),
      'total', (select count(*) from answered),
      'summary', (
        select jsonb_build_object(
          'asked', count(*) filter (where m.requested_at <= now()),
          'answered', count(m.rating),
          'average', round(avg(m.rating), 1),
          'ratings', jsonb_build_array(count(*) filter (where m.rating = 1), count(*) filter (where m.rating = 2),
                                       count(*) filter (where m.rating = 3), count(*) filter (where m.rating = 4),
                                       count(*) filter (where m.rating = 5)))
        from mine m))
  );
end;
$$;

-- ── On the site (service role) ─────────────────────────────────────────────
-- The request behind a link: { business_name, branch_name, date, services,
-- rating, comment, submitted_at, expires_at, open }. P0002 for a link that
-- isn't this business's, or whose visit or customer is gone.
create or replace function public.feedback_request(p_tenant_id uuid, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{32}$' then
    raise exception 'feedback link not found' using errcode = 'P0002';
  end if;
  select jsonb_build_object(
           'business_name', t.display_name,
           'branch_name', b.name,
           'date', to_char(a.start_at at time zone app_private.branch_time_zone(a.tenant_id, a.branch_id),
                           'FMDay, FMDD FMMonth YYYY'),
           'services', (select string_agg(s.name, ', ' order by l.position)
                        from public.appointment_services l
                        join public.services s on s.tenant_id = l.tenant_id and s.id = l.service_id
                        where l.tenant_id = a.tenant_id and l.appointment_id = a.id),
           'rating', f.rating, 'comment', f.comment, 'submitted_at', f.submitted_at,
           'expires_at', f.expires_at, 'open', now() < f.expires_at)
    into v_result
  from public.appointment_feedback f
  join public.tenants t on t.id = f.tenant_id
  join public.customers c on c.tenant_id = f.tenant_id and c.id = f.customer_id and c.deleted_at is null
  join public.appointments a on a.tenant_id = f.tenant_id and a.id = f.appointment_id and a.status = 'completed'
  join public.tenant_branches b on b.tenant_id = a.tenant_id and b.id = a.branch_id
  where f.tenant_id = p_tenant_id and f.token_hash = app_private.customer_secret_hash(p_token);
  if v_result is null then
    raise exception 'feedback link not found' using errcode = 'P0002';
  end if;
  return v_result;
end;
$$;

-- p_feedback: { rating (1–5), comment? (up to 1000 characters) }. Until the
-- link expires (MZ028) the answer can be changed. Messages of the request
-- not sent yet are cancelled: it has its answer.
create or replace function public.submit_feedback(p_tenant_id uuid, p_token text, p_feedback jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request jsonb := public.feedback_request(p_tenant_id, p_token);
  v_rating  integer;
  v_comment text;
  v_id      uuid;
begin
  if not (v_request ->> 'open')::boolean then
    raise exception 'this link has expired' using errcode = 'MZ028';
  end if;
  if p_feedback is null or jsonb_typeof(p_feedback) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_feedback, array['rating', 'comment']);
  if jsonb_typeof(p_feedback -> 'rating') is distinct from 'number'
     or (p_feedback ->> 'rating')::numeric not in (1, 2, 3, 4, 5) then
    raise exception 'rating: choose 1 to 5 stars' using errcode = '22023';
  end if;
  v_rating := (p_feedback ->> 'rating')::integer;
  if p_feedback ? 'comment' and jsonb_typeof(p_feedback -> 'comment') <> 'null' then
    if jsonb_typeof(p_feedback -> 'comment') <> 'string' then
      raise exception 'comment: expected text' using errcode = '22023';
    end if;
    v_comment := nullif(btrim(p_feedback ->> 'comment'), '');
    if char_length(v_comment) > 1000 then
      raise exception 'comment: at most 1000 characters' using errcode = '22023';
    end if;
  end if;

  update public.appointment_feedback
     set rating = v_rating, comment = v_comment, submitted_at = now()
   where tenant_id = p_tenant_id and token_hash = app_private.customer_secret_hash(p_token)
  returning id into v_id;
  perform app_private.cancel_feedback_messages(p_tenant_id, v_id, 'the customer has answered');
end;
$$;

-- ── Templates (English) ────────────────────────────────────────────────────
-- SMS and WhatsApp go out once registered (provider_template_id), as for
-- reminders. {{site_url}} is the business's site, filled in when sending.
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('appointment.feedback_request', 'email', 'en',
   'How was your visit to {{business_name}}?',
   E'Hi {{customer_name}},\n\nThank you for visiting {{branch_name}} on {{date}} for {{services}}.\n\nHow did we do? Rating your visit takes a few seconds: {{site_url}}/feedback/{{token}}\n\n{{business_name}}'),
  ('appointment.feedback_request', 'sms', 'en',
   'Feedback request',
   'Hi {{customer_name}}, thank you for visiting {{business_name}} on {{date}}. Rate your visit: {{site_url}}/feedback/{{token}} Thank you!'),
  ('appointment.feedback_request', 'whatsapp', 'en',
   'Feedback request',
   'Hi {{customer_name}}, thank you for visiting {{business_name}} on {{date}} for {{services}}. How did we do? Rate your visit here: {{site_url}}/feedback/{{token}} Thank you!');

-- ── The business's slug for {{site_url}} ───────────────────────────────────
-- As in 20261224090000_sms_whatsapp_channels, with branding.slug.
create or replace function public.claim_notifications(p_limit integer default 25, p_lock_seconds integer default 120)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  select array_agg(id) into v_ids from (
    select n.id from public.notifications n
    where (n.status = 'queued' and n.send_at <= now())
       or (n.status = 'sending' and n.locked_until < now())
    order by n.send_at
    limit greatest(1, least(p_limit, 100))
    for update skip locked
  ) due;

  if v_ids is null then
    return '[]'::jsonb;
  end if;

  update public.notifications
     set status = 'sending', attempts = attempts + 1,
         locked_until = now() + make_interval(secs => greatest(30, p_lock_seconds))
   where id = any (v_ids);

  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', n.id,
      'tenant_id', n.tenant_id,
      'event_key', n.event_key,
      'channel', n.channel,
      'locale', n.locale,
      'payload', n.payload,
      'attempts', n.attempts,
      'max_attempts', n.max_attempts,
      'recipient_user_id', n.recipient_user_id,
      'recipient_email', coalesce(n.recipient_email::text, u.email::text),
      'recipient_phone', n.recipient_phone,
      'template', (
        select jsonb_build_object(
          'subject', t.subject, 'body', t.body, 'locale', t.locale,
          'provider_template_id', t.provider_template_id)
        from public.notification_templates t
        where t.event_key = n.event_key and t.channel = n.channel and t.is_active
          and (t.tenant_id = n.tenant_id or t.tenant_id is null)
          and t.locale in (n.locale, 'en')
        order by t.tenant_id is null, t.locale <> n.locale
        limit 1
      ),
      'branding', (
        select jsonb_build_object(
          'business_name', coalesce(b.app_name, tn.display_name),
          'primary_colour', b.primary_colour,
          'email_from_name', b.email_from_name,
          'slug', tn.slug::text)
        from public.tenants tn
        left join public.tenant_branding b on b.tenant_id = tn.id
        where tn.id = n.tenant_id
      )
    ) order by n.send_at), '[]'::jsonb)
    from public.notifications n
    left join auth.users u on u.id = n.recipient_user_id
    where n.id = any (v_ids)
  );
end;
$$;

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.get_feedback_settings(uuid) from public, anon;
revoke all on function public.set_feedback_settings(uuid, jsonb) from public, anon;
revoke all on function public.list_feedback(uuid, uuid, integer, integer, integer) from public, anon;
revoke all on function public.feedback_request(uuid, text) from public, anon, authenticated;
revoke all on function public.submit_feedback(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.get_feedback_settings(uuid) to authenticated;
grant execute on function public.set_feedback_settings(uuid, jsonb) to authenticated;
grant execute on function public.list_feedback(uuid, uuid, integer, integer, integer) to authenticated;
grant execute on function public.feedback_request(uuid, text) to service_role;
grant execute on function public.submit_feedback(uuid, text, jsonb) to service_role;
