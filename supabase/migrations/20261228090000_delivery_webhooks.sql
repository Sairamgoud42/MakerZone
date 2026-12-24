-- Phase 10 · Task 10.4: delivery webhooks (§8.F delivery tracking, §16.3).
--
-- Resend (email), MSG91 (SMS) and Meta (WhatsApp) report what happened to a
-- message after they took it. The webhook routes check each report's
-- signature, store it once in webhook_events and apply it here, by the
-- provider's id for the message (notifications.provider_message_id, saved
-- by complete_notification):
--
--   sent → delivered          the recipient got it (WhatsApp "read" too)
--   sent / delivered → bounced the provider couldn't deliver it (an email
--                              bounce, an undelivered SMS, a failed WhatsApp)
--   complained                 the recipient marked the email as spam: a
--                              customer's email consent is withdrawn
--
-- Reports only move a message forward: a late "delivered" after a bounce
-- changes nothing, and the same report twice is one report. The appointment
-- reminder follows its notification (appointment_reminder_follows_notification:
-- delivered stays sent, bounced is failed).
--
-- A WhatsApp reply of STOP withdraws the sender's WhatsApp consent with every
-- business they are a customer of: the platform's one number sends for all of
-- them, so the customer can't tell them apart (source 'reply').

-- ── Lookups for the webhooks ───────────────────────────────────────────────
create index notifications_provider_message_idx on public.notifications (provider_message_id)
  where provider_message_id is not null;

-- A phone number across businesses (a WhatsApp STOP).
create index customers_phone_e164_idx on public.customers (phone_e164)
  where deleted_at is null and phone_e164 is not null;

comment on column public.notifications.provider_message_id is
  'The provider''s id for the message (Resend email id, MSG91 request id, WhatsApp message id): delivery reports find it by this.';

-- ── Withdrawing a customer's consent ───────────────────────────────────────
-- The customer no longer accepts messages on the channel (they replied STOP,
-- or marked an email as spam): recorded with source reply, audited, and their
-- upcoming reminders follow. False when they had already said no.
create or replace function app_private.withdraw_customer_consent(
  p_tenant_id uuid, p_customer_id uuid, p_channel text, p_reason text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app_private.customer_accepts(p_tenant_id, p_customer_id, p_channel) then
    return false;
  end if;

  update public.notification_preferences
     set enabled = false, source = 'reply', updated_by = null
   where tenant_id = p_tenant_id and customer_id = p_customer_id and channel = p_channel and event_key is null;
  if not found then
    insert into public.notification_preferences (tenant_id, customer_id, channel, enabled, source)
    values (p_tenant_id, p_customer_id, p_channel, false, 'reply');
  end if;

  perform app_private.record_audit(p_tenant_id, 'system', null, 'customer.channel_changed', 'customer',
    p_customer_id::text,
    jsonb_build_object('channel', p_channel, 'before', true, 'after', false, 'reason', p_reason));
  perform app_private.sync_customer_reminders(p_tenant_id, p_customer_id);
  return true;
end;
$$;

revoke all on function app_private.withdraw_customer_consent(uuid, uuid, text, text) from public;

-- ── Delivery reports ───────────────────────────────────────────────────────
-- Applies one report to the message the provider knows as
-- p_provider_message_id. Returns what it did:
--   delivered · bounced · complained   the report was applied
--   unchanged                          the message is already past that
--   not_found                          no message has that id (yet: the
--                                      report can beat complete_notification)
create or replace function public.record_notification_delivery(
  p_channel text, p_provider_message_id text, p_status text, p_detail text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n        public.notifications%rowtype;
  v_detail   text := left(nullif(btrim(p_detail), ''), 1000);
  v_customer uuid;
begin
  if p_channel is null or p_channel not in ('email', 'sms', 'whatsapp') then
    raise exception 'channel: use email, sms or whatsapp' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('delivered', 'bounced', 'complained') then
    raise exception 'status: use delivered, bounced or complained' using errcode = '22023';
  end if;
  if p_status = 'complained' and p_channel <> 'email' then
    raise exception 'status: only emails are complained about' using errcode = '22023';
  end if;
  if nullif(btrim(p_provider_message_id), '') is null then
    raise exception 'provider_message_id: required' using errcode = '22023';
  end if;

  select * into v_n from public.notifications n
  where n.provider_message_id = btrim(p_provider_message_id) and n.channel = p_channel
  order by n.created_at desc
  limit 1
  for update;
  if not found then
    return 'not_found';
  end if;

  if p_status = 'complained' then
    if exists (select 1 from public.notification_logs l
               where l.tenant_id = v_n.tenant_id and l.notification_id = v_n.id and l.status = 'complained') then
      return 'unchanged';
    end if;
    insert into public.notification_logs (tenant_id, notification_id, status, detail)
    values (v_n.tenant_id, v_n.id, 'complained', v_detail);
    -- A customer (not a team member): no more email from this business.
    if v_n.recipient_user_id is null and v_n.recipient_email is not null then
      for v_customer in
        select c.id from public.customers c
        where c.tenant_id = v_n.tenant_id and c.email operator(extensions.=) v_n.recipient_email
          and c.deleted_at is null
        order by c.id
        for update
      loop
        perform app_private.withdraw_customer_consent(v_n.tenant_id, v_customer, 'email',
          'marked an email as spam');
      end loop;
    end if;
    return 'complained';
  end if;

  if (p_status = 'delivered' and v_n.status <> 'sent')
     or (p_status = 'bounced' and v_n.status not in ('sent', 'delivered')) then
    return 'unchanged';
  end if;

  update public.notifications
     set status = p_status,
         last_error = case when p_status = 'bounced' then coalesce(v_detail, 'not delivered') else last_error end
   where id = v_n.id;
  insert into public.notification_logs (tenant_id, notification_id, status, detail)
  values (v_n.tenant_id, v_n.id, p_status, v_detail);
  return p_status;
end;
$$;

-- ── WhatsApp STOP ──────────────────────────────────────────────────────────
-- The number p_phone (E.164) replied STOP: every business it is a live
-- customer of stops messaging it on WhatsApp. Returns how many customers
-- had still accepted (0: nothing changed).
create or replace function public.record_whatsapp_opt_out(p_phone text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant   uuid;
  v_customer uuid;
  v_count    integer := 0;
begin
  if p_phone is null or p_phone !~ '^\+[1-9][0-9]{6,14}$' then
    raise exception 'phone: use the E.164 form, e.g. +919876543210' using errcode = '22023';
  end if;

  for v_tenant, v_customer in
    select c.tenant_id, c.id from public.customers c
    where c.phone_e164 = p_phone and c.deleted_at is null
    order by c.tenant_id, c.id
    for update
  loop
    if app_private.withdraw_customer_consent(v_tenant, v_customer, 'whatsapp', 'replied STOP on WhatsApp') then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.record_notification_delivery(text, text, text, text) from public, anon, authenticated;
revoke all on function public.record_whatsapp_opt_out(text) from public, anon, authenticated;
grant execute on function public.record_notification_delivery(text, text, text, text) to service_role;
grant execute on function public.record_whatsapp_opt_out(text) to service_role;
