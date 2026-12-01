-- Phase 3 · Task 3.9: notification service v1 (§8.F, §20) — email + in-app.
--
--   enqueue (same transaction as the change) → notifications (status queued, send_at)
--   → dispatcher (cron route, service role): claim_notifications() → render
--     template → send (Resend) or deliver in-app → complete / fail_notification()
--   → notification_logs (every status change) · retries with backoff · dead letter
--
-- Templates: platform defaults (tenant_id null) overridable per business, per
-- event + channel + locale, with {{variables}}. Tenant branding goes into the
-- variables. Preferences and channel settings come later (CR, with SMS/WhatsApp).

-- ── notification_templates ─────────────────────────────────────────────────
create table public.notification_templates (
  id         uuid primary key default gen_random_uuid(),
  -- null = platform default
  tenant_id  uuid references public.tenants (id) on delete cascade,
  event_key  text not null,
  channel    text not null,
  locale     text not null default 'en',
  -- email: the subject · in_app: the title
  subject    text not null,
  -- Plain text with {{variable}} placeholders (escaped when rendered as HTML).
  body       text not null,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,

  -- Target for composite FKs (tenant overrides).
  constraint notification_templates_tenant_id_id_key unique (tenant_id, id),
  constraint notification_templates_event_key_format check (event_key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  constraint notification_templates_channel_check check (channel in ('email', 'in_app')),
  constraint notification_templates_locale_format check (locale ~ '^[a-z]{2,3}(-[A-Z]{2})?$'),
  constraint notification_templates_subject_length check (char_length(subject) between 1 and 200),
  constraint notification_templates_body_length check (char_length(body) between 1 and 10000)
);

create unique index notification_templates_platform_key
  on public.notification_templates (event_key, channel, locale) where tenant_id is null;
create unique index notification_templates_tenant_key
  on public.notification_templates (tenant_id, event_key, channel, locale) where tenant_id is not null;

comment on table public.notification_templates is
  'Notification templates per event, channel and locale. tenant_id null = platform default (§8.F).';

-- ── notifications (the queue) ──────────────────────────────────────────────
create table public.notifications (
  id                  uuid primary key default gen_random_uuid(),
  -- Every notification belongs to a business (platform-level ones can come later).
  tenant_id           uuid not null references public.tenants (id) on delete restrict,
  event_key           text not null,
  channel             text not null,
  -- A user (email looked up when sending) or a plain address (e.g. a customer).
  recipient_user_id   uuid references auth.users (id) on delete cascade,
  recipient_email     extensions.citext,
  locale              text not null default 'en',
  payload             jsonb not null default '{}'::jsonb,
  -- queued → sending → sent (→ delivered / bounced via provider webhooks, later)
  -- queued again after a failure (with backoff) · dead after max_attempts · cancelled
  status              text not null default 'queued',
  send_at             timestamptz not null default now(),
  attempts            integer not null default 0,
  max_attempts        integer not null default 5,
  locked_until        timestamptz,
  last_error          text,
  provider_message_id text,
  sent_at             timestamptz,
  -- Optional idempotency key: the same key is queued only once.
  dedupe_key          text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint notifications_tenant_id_id_key unique (tenant_id, id),
  constraint notifications_event_key_format check (event_key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  constraint notifications_channel_check check (channel in ('email', 'in_app')),
  constraint notifications_status_check check (
    status in ('queued', 'sending', 'sent', 'delivered', 'bounced', 'cancelled', 'dead')
  ),
  constraint notifications_recipient check (
    case channel
      when 'in_app' then recipient_user_id is not null
      else recipient_user_id is not null or recipient_email is not null
    end
  ),
  constraint notifications_payload_object check (jsonb_typeof(payload) = 'object'),
  constraint notifications_attempts_range check (attempts >= 0 and max_attempts between 1 and 20),
  constraint notifications_sent_has_time check (status not in ('sent', 'delivered') or sent_at is not null)
);

create index notifications_due_idx on public.notifications (send_at) where status in ('queued', 'sending');
create index notifications_tenant_created_idx on public.notifications (tenant_id, created_at desc);
create index notifications_recipient_idx on public.notifications (recipient_user_id);
create unique index notifications_dedupe_key on public.notifications (dedupe_key) where dedupe_key is not null;

comment on table public.notifications is
  'Notification queue and history (§8.F, §20). Written by functions; sent by the dispatcher.';

-- ── notification_logs ──────────────────────────────────────────────────────
create table public.notification_logs (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete restrict,
  notification_id uuid not null,
  status          text not null,
  detail          text,
  occurred_at     timestamptz not null default now(),

  constraint notification_logs_tenant_id_id_key unique (tenant_id, id),
  -- Composite FK: the log row and its notification belong to the same business (§13.1).
  constraint notification_logs_notification_fkey foreign key (tenant_id, notification_id)
    references public.notifications (tenant_id, id) on delete cascade
);

create index notification_logs_notification_idx on public.notification_logs (notification_id, occurred_at);
create index notification_logs_tenant_idx on public.notification_logs (tenant_id, occurred_at desc);

-- ── in_app_notifications ───────────────────────────────────────────────────
create table public.in_app_notifications (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  notification_id uuid,
  title           text not null,
  body            text not null,
  -- App-relative path only ("/settings/users"), never an external URL.
  link            text,
  read_at         timestamptz,
  created_at      timestamptz not null default now(),

  constraint in_app_notifications_tenant_id_id_key unique (tenant_id, id),
  constraint in_app_notifications_notification_fkey foreign key (tenant_id, notification_id)
    references public.notifications (tenant_id, id) on delete set null (notification_id),
  constraint in_app_notifications_link_relative check (link is null or link ~ '^/([^/\\].*)?$'),
  constraint in_app_notifications_title_length check (char_length(title) between 1 and 200)
);

create index in_app_notifications_user_idx on public.in_app_notifications (user_id, created_at desc);
create index in_app_notifications_tenant_idx on public.in_app_notifications (tenant_id, notification_id);
create index in_app_notifications_unread_idx on public.in_app_notifications (user_id) where read_at is null;

create trigger set_updated_at before update on public.notification_templates
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.notifications
  for each row execute function app_private.set_updated_at();

-- ── RLS ────────────────────────────────────────────────────────────────────
alter table public.notification_templates enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_logs enable row level security;
alter table public.in_app_notifications enable row level security;

-- Templates: platform defaults for everyone signed in; a business's own with notifications.template.view.
grant select on public.notification_templates to authenticated;
create policy notification_templates_select on public.notification_templates
  for select to authenticated
  using (tenant_id is null
         or tenant_id in (select app_private.tenant_ids_with_permission('notifications.template.view')));

-- Queue and logs: read-only history for notifications.template.view (writes: functions only).
grant select (id, tenant_id, event_key, channel, recipient_user_id, recipient_email, locale, status,
              send_at, attempts, last_error, sent_at, created_at, updated_at)
  on public.notifications to authenticated;
create policy notifications_select_permitted on public.notifications
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('notifications.template.view')));

grant select on public.notification_logs to authenticated;
create policy notification_logs_select_permitted on public.notification_logs
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('notifications.template.view')));

-- In-app: each user reads their own and can only mark them read.
grant select on public.in_app_notifications to authenticated;
grant update (read_at) on public.in_app_notifications to authenticated;
create policy in_app_notifications_select_own on public.in_app_notifications
  for select to authenticated
  using (user_id = (select auth.uid()));
create policy in_app_notifications_update_own on public.in_app_notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ── Enqueue ────────────────────────────────────────────────────────────────
-- For database functions and triggers (same transaction as the change) and,
-- through public.enqueue_notification, for server code with the service role.
create or replace function app_private.enqueue_notification(
  p_tenant_id         uuid,
  p_event_key         text,
  p_channel           text,
  p_recipient_user_id uuid,
  p_recipient_email   text default null,
  p_payload           jsonb default '{}'::jsonb,
  p_send_at           timestamptz default now(),
  p_dedupe_key        text default null,
  p_locale            text default 'en'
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
    tenant_id, event_key, channel, recipient_user_id, recipient_email, payload, send_at, dedupe_key, locale
  ) values (
    p_tenant_id, p_event_key, p_channel, p_recipient_user_id, nullif(btrim(p_recipient_email), ''),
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

revoke all on function app_private.enqueue_notification(uuid, text, text, uuid, text, jsonb, timestamptz, text, text) from public;

create or replace function public.enqueue_notification(
  p_tenant_id         uuid,
  p_event_key         text,
  p_channel           text,
  p_recipient_user_id uuid,
  p_recipient_email   text default null,
  p_payload           jsonb default '{}'::jsonb,
  p_send_at           timestamptz default now(),
  p_dedupe_key        text default null,
  p_locale            text default 'en'
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select app_private.enqueue_notification(
    p_tenant_id, p_event_key, p_channel, p_recipient_user_id, p_recipient_email,
    p_payload, p_send_at, p_dedupe_key, p_locale)
$$;

-- ── Dispatch (service role only) ───────────────────────────────────────────
-- Claims due notifications (queued, or stuck in sending past their lock) and
-- returns everything needed to send them: recipient email, the template
-- (business override → platform default; exact locale → 'en') and branding.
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
      'template', (
        select jsonb_build_object('subject', t.subject, 'body', t.body)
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

-- Marks a claimed notification sent. In-app notifications are delivered here
-- (p_in_app: { title, body, link }).
create or replace function public.complete_notification(
  p_id uuid, p_provider_message_id text default null, p_in_app jsonb default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n public.notifications%rowtype;
begin
  select * into v_n from public.notifications where id = p_id and status = 'sending' for update;
  if not found then
    raise exception 'notification % is not being sent', p_id using errcode = 'P0002';
  end if;

  if v_n.channel = 'in_app' then
    insert into public.in_app_notifications (tenant_id, user_id, notification_id, title, body, link)
    values (v_n.tenant_id, v_n.recipient_user_id, v_n.id,
            left(p_in_app ->> 'title', 200), coalesce(p_in_app ->> 'body', ''), p_in_app ->> 'link');
  end if;

  update public.notifications
     set status = 'sent', sent_at = now(), locked_until = null, last_error = null,
         provider_message_id = p_provider_message_id
   where id = p_id;
  insert into public.notification_logs (tenant_id, notification_id, status, detail)
  values (v_n.tenant_id, p_id, 'sent', p_provider_message_id);
end;
$$;

-- Records a failed attempt: queued again with exponential backoff (2, 4, 8, …
-- minutes, at most an hour), or dead after max_attempts / a permanent error.
create or replace function public.fail_notification(p_id uuid, p_error text, p_permanent boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n      public.notifications%rowtype;
  v_status text;
begin
  select * into v_n from public.notifications where id = p_id and status = 'sending' for update;
  if not found then
    raise exception 'notification % is not being sent', p_id using errcode = 'P0002';
  end if;

  v_status := case when p_permanent or v_n.attempts >= v_n.max_attempts then 'dead' else 'queued' end;
  update public.notifications
     set status = v_status,
         locked_until = null,
         last_error = left(p_error, 1000),
         send_at = case when v_status = 'queued'
                        then now() + make_interval(mins => least(60, power(2, v_n.attempts)::int))
                        else send_at end
   where id = p_id;
  insert into public.notification_logs (tenant_id, notification_id, status, detail)
  values (v_n.tenant_id, p_id, case when v_status = 'dead' then 'dead' else 'retry' end, left(p_error, 1000));
  return v_status;
end;
$$;

revoke all on function public.enqueue_notification(uuid, text, text, uuid, text, jsonb, timestamptz, text, text) from public, anon, authenticated;
revoke all on function public.claim_notifications(integer, integer) from public, anon, authenticated;
revoke all on function public.complete_notification(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.fail_notification(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.enqueue_notification(uuid, text, text, uuid, text, jsonb, timestamptz, text, text) to service_role;
grant execute on function public.claim_notifications(integer, integer) to service_role;
grant execute on function public.complete_notification(uuid, text, jsonb) to service_role;
grant execute on function public.fail_notification(uuid, text, boolean) to service_role;

-- ── Events ─────────────────────────────────────────────────────────────────
-- tenant.welcome: the owner of a new business (email + in-app).
create or replace function app_private.notify_tenant_welcome()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
begin
  select jsonb_build_object('business_name', t.display_name, 'slug', t.slug::text)
    into v_payload from public.tenants t where t.id = new.tenant_id;
  perform app_private.enqueue_notification(new.tenant_id, 'tenant.welcome', 'email', new.user_id,
    p_payload => v_payload, p_dedupe_key => 'tenant.welcome:email:' || new.tenant_id);
  perform app_private.enqueue_notification(new.tenant_id, 'tenant.welcome', 'in_app', new.user_id,
    p_payload => v_payload, p_dedupe_key => 'tenant.welcome:in_app:' || new.tenant_id);
  return null;
end;
$$;

create trigger notify_tenant_welcome
  after insert on public.tenant_users
  for each row when (new.is_owner and new.status = 'active')
  execute function app_private.notify_tenant_welcome();

-- invitation.accepted: tell the person who sent the invitation (in-app).
create or replace function app_private.notify_invitation_accepted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.enqueue_notification(new.tenant_id, 'invitation.accepted', 'in_app', new.invited_by,
    p_payload => jsonb_build_object('email', new.email::text),
    p_dedupe_key => 'invitation.accepted:' || new.id);
  return null;
end;
$$;

create trigger notify_invitation_accepted
  after update of status on public.invitations
  for each row when (new.status = 'accepted' and old.status is distinct from 'accepted' and new.invited_by is not null)
  execute function app_private.notify_invitation_accepted();

revoke all on function app_private.notify_tenant_welcome() from public;
revoke all on function app_private.notify_invitation_accepted() from public;

-- ── Platform templates (English) ───────────────────────────────────────────
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('tenant.welcome', 'email', 'en',
   'Welcome to MakerZone, {{business_name}}',
   E'Hi,\n\nYour business {{business_name}} is set up on MakerZone. Your free trial has started.\n\nNext: add your services, invite your team and share your booking page.\n\nOpen your workspace: {{app_url}}\n\nThe MakerZone team'),
  ('tenant.welcome', 'in_app', 'en',
   'Welcome to MakerZone',
   E'{{business_name}} is ready. Start by adding your services and inviting your team.'),
  ('invitation.accepted', 'in_app', 'en',
   'Invitation accepted',
   E'{{email}} accepted your invitation and joined {{business_name}}.');
