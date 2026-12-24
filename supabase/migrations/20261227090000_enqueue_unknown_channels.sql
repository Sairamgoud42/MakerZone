-- Fix to 20261225090000_messaging_channels (Task 10.2): enqueue_notification
-- skipped a message to a customer on any channel the business doesn't use,
-- and an unknown channel (say 'push') counted as one, so it was silently
-- dropped instead of refused. The check now applies to the channels a
-- business turns on (email, sms, whatsapp); anything else reaches the insert,
-- where notifications_channel_check refuses it (23514), as before 10.2.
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
  if p_recipient_user_id is null and p_channel in ('email', 'sms', 'whatsapp')
     and not app_private.notification_channel_enabled(p_tenant_id, p_channel) then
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
