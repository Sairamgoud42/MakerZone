-- Phase 10 · Task 10.1: SMS and WhatsApp providers (§8.F, §20, §25
-- SmsProvider / WhatsAppProvider).
--
-- Two more channels in the same queue as email and in-app:
--
--   sms        MSG91, with a template registered on DLT (TRAI rules: every
--              business SMS in India uses a registered template and header)
--   whatsapp   Meta's WhatsApp Cloud API, with a template Meta approved
--              (messages a business starts must use one)
--
-- So a template for these channels needs the provider's id for it:
-- notification_templates.provider_template_id (MSG91's template id; the
-- WhatsApp template's name). Until it is set, the message cannot be sent and
-- the dispatcher gives up on it at once. The template's body is our copy of
-- the registered text, with {{variables}}: it is what we log and show, and
-- the order of its variables is the order of WhatsApp's {{1}}, {{2}}, ….
--
-- Recipients: a phone number (E.164, like customers.phone_e164) in
-- notifications.recipient_phone. Who gets SMS or WhatsApp, and with what
-- consent, is the next task (tenant channels, preferences, consent); nothing
-- queues these channels yet.

-- ── notification_templates ─────────────────────────────────────────────────
alter table public.notification_templates
  drop constraint notification_templates_channel_check,
  add constraint notification_templates_channel_check check (channel in ('email', 'in_app', 'sms', 'whatsapp')),
  add column provider_template_id text,
  -- Length apart: Postgres regex repetition counts stop at 255.
  add constraint notification_templates_provider_template_id_format
    check (provider_template_id is null
           or (char_length(provider_template_id) between 1 and 512
               and provider_template_id ~ '^[A-Za-z0-9_.:-]+$')),
  add constraint notification_templates_provider_template_id_channel
    check (provider_template_id is null or channel in ('sms', 'whatsapp'));

comment on column public.notification_templates.subject is
  'email: the subject · in_app: the title · sms, whatsapp: a label for people (not sent).';
comment on column public.notification_templates.provider_template_id is
  'sms: the MSG91 template id (tied to its DLT template) · whatsapp: the approved template''s name. '
  'Null: not registered yet, so it cannot be sent.';

-- ── notifications ──────────────────────────────────────────────────────────
alter table public.notifications
  add column recipient_phone text,
  add constraint notifications_recipient_phone_format
    check (recipient_phone is null or recipient_phone ~ '^\+[1-9][0-9]{6,14}$'),
  drop constraint notifications_channel_check,
  add constraint notifications_channel_check check (channel in ('email', 'in_app', 'sms', 'whatsapp')),
  drop constraint notifications_recipient,
  add constraint notifications_recipient check (
    case channel
      when 'in_app' then recipient_user_id is not null
      when 'email' then recipient_user_id is not null or recipient_email is not null
      else recipient_phone is not null
    end
  );

comment on column public.notifications.recipient_phone is
  'sms, whatsapp: the number to send to (E.164).';

-- Part of the history, like recipient_email.
grant select (recipient_phone) on public.notifications to authenticated;

-- ── Enqueue: one more argument, the phone ──────────────────────────────────
-- A new trailing argument would make the old signature an ambiguous overload,
-- so both functions are replaced. Callers pass the extra arguments by name.
drop function public.enqueue_notification(uuid, text, text, uuid, text, jsonb, timestamptz, text, text);
drop function app_private.enqueue_notification(uuid, text, text, uuid, text, jsonb, timestamptz, text, text);

create function app_private.enqueue_notification(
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

revoke all on function app_private.enqueue_notification(uuid, text, text, uuid, text, jsonb, timestamptz, text, text, text) from public;

create function public.enqueue_notification(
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
language sql
security definer
set search_path = ''
as $$
  select app_private.enqueue_notification(
    p_tenant_id, p_event_key, p_channel, p_recipient_user_id, p_recipient_email,
    p_payload, p_send_at, p_dedupe_key, p_locale, p_recipient_phone)
$$;

revoke all on function public.enqueue_notification(uuid, text, text, uuid, text, jsonb, timestamptz, text, text, text) from public, anon, authenticated;
grant execute on function public.enqueue_notification(uuid, text, text, uuid, text, jsonb, timestamptz, text, text, text) to service_role;

-- ── Claim: the phone, and the template's provider id and locale ────────────
-- As before (20261201042943_notifications), plus recipient_phone and, in the
-- template, provider_template_id and the locale it was written in (WhatsApp
-- needs the approved template's language, which is the 'en' fallback's when
-- there is none in the notification's locale).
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
          'email_from_name', b.email_from_name)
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

-- ── Platform templates (English) ───────────────────────────────────────────
-- The texts to register: on DLT through MSG91 (variables become its ##name##
-- fields), and with Meta (variables become {{1}}…{{7}} in this order). Meta
-- refuses templates that start or end with a variable. provider_template_id
-- is set once each is approved.
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('appointment.reminder', 'sms', 'en',
   'Appointment reminder',
   'Hi {{customer_name}}, a reminder of your appointment at {{business_name}} on {{date}} at {{time}}. {{contact}} See you soon.'),
  ('appointment.reminder', 'whatsapp', 'en',
   'Appointment reminder',
   E'Hi {{customer_name}}, this is a reminder of your appointment at {{business_name}}.\n\nWhen: {{date}} at {{time}}\nWhere: {{branch_name}}\nServices: {{services}}\n\n{{contact}}\n\nSee you soon!');
