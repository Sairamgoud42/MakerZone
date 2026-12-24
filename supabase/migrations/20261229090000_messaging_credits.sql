-- Phase 10 · Task 10.5: messaging credits and quotas (§8.B, §8.F "usage-metered",
-- §34 cost pass-through).
--
-- Every SMS and WhatsApp message costs MakerZone money, so each one is paid
-- for before it is sent (charge_message, called by the dispatcher):
--
--   1. the plan's monthly allowance: sms_per_month / whatsapp_per_month
--      (plan limits, Super Admin overrides and quota packs, as entitled), counted
--      in usage_counters for the business's month;
--   2. then the business's credits for that channel (messaging_credits), which
--      don't expire: one credit, one message;
--   3. else the message isn't sent (dead: "paused") and the owners are told,
--      once a month per channel.
--
-- Only while the business may use the platform: an active business whose
-- subscription is live (trialing, active, past due, grace, read only).
-- Suspended, expired or closed: nothing is sent.
--
-- A message is charged once (a retry reuses its charge) and the charge is
-- given back when it is never sent: dead (the provider refused it) or
-- cancelled (a reminder no longer needed). A message the provider took and
-- then bounced is not given back: the provider charges for it.
--
-- Credits are granted by Super Admins (a top-up paid for outside the app, or
-- a correction), with a reason, audited. Every change to a balance is in
-- messaging_credit_entries.

-- ── messaging_credits ──────────────────────────────────────────────────────
create table public.messaging_credits (
  tenant_id  uuid not null references public.tenants (id) on delete cascade,
  channel    text not null,
  balance    bigint not null default 0,
  updated_at timestamptz not null default now(),

  constraint messaging_credits_pkey primary key (tenant_id, channel),
  constraint messaging_credits_channel_check check (channel in ('sms', 'whatsapp')),
  constraint messaging_credits_balance_non_negative check (balance >= 0)
);

comment on table public.messaging_credits is
  'A business''s SMS and WhatsApp credits (Task 10.5): used once the month''s allowance is. Written by functions only.';

create trigger set_updated_at before update on public.messaging_credits
  for each row execute function app_private.set_updated_at();

alter table public.messaging_credits enable row level security;
grant select on public.messaging_credits to authenticated;
grant select, insert, update, delete on public.messaging_credits to service_role;
create policy messaging_credits_select_permitted on public.messaging_credits
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('notifications.template.view')));

-- ── messaging_credit_entries ───────────────────────────────────────────────
create table public.messaging_credit_entries (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete cascade,
  channel         text not null,
  -- granted: a top-up or correction (±) · used: a message (−1) · refunded: one never sent (+1)
  kind            text not null,
  amount          integer not null,
  balance_after   bigint not null,
  -- used / refunded: the message (no FK: the history outlives the queue)
  notification_id uuid,
  -- granted: why
  reason          text,
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),

  constraint messaging_credit_entries_tenant_id_id_key unique (tenant_id, id),
  constraint messaging_credit_entries_channel_check check (channel in ('sms', 'whatsapp')),
  constraint messaging_credit_entries_kind_check check (
    (kind = 'granted' and amount <> 0 and reason is not null)
    or (kind = 'used' and amount = -1 and notification_id is not null)
    or (kind = 'refunded' and amount = 1 and notification_id is not null)
  ),
  constraint messaging_credit_entries_balance_non_negative check (balance_after >= 0)
);

create index messaging_credit_entries_tenant_idx
  on public.messaging_credit_entries (tenant_id, channel, created_at desc);
create index messaging_credit_entries_created_by_idx on public.messaging_credit_entries (created_by);

comment on table public.messaging_credit_entries is
  'Every change to a business''s messaging credits (Task 10.5). Written by functions only.';

alter table public.messaging_credit_entries enable row level security;
grant select on public.messaging_credit_entries to authenticated;
grant select, insert, update, delete on public.messaging_credit_entries to service_role;
create policy messaging_credit_entries_select_permitted on public.messaging_credit_entries
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('notifications.template.view')));

-- ── What a message was paid with ───────────────────────────────────────────
alter table public.notifications
  add column charged_to     text,
  add column charged_period text,
  add constraint notifications_charged_to_check check (
    charged_to is null
    or (charged_to in ('allowance', 'credit') and channel in ('sms', 'whatsapp') and charged_period is not null)
  );

comment on column public.notifications.charged_to is
  'SMS and WhatsApp: what paid for it (allowance: the month''s, in charged_period; credit). Null: not charged.';

-- ── Rules ──────────────────────────────────────────────────────────────────
-- The month's allowance on the channel: the strictest hard limit across the
-- entitlements (null: no limit).
create or replace function app_private.message_allowance(p_tenant_id uuid, p_channel text)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select min((te.limits -> (p_channel || '_per_month') ->> 'hard')::bigint)
  from public.tenant_entitlements te
  where te.tenant_id = p_tenant_id and te.limits -> (p_channel || '_per_month') ->> 'hard' is not null
$$;

-- Whether the business may send paid messages now: active, with a live subscription.
create or replace function app_private.messaging_open(p_tenant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.tenants t
    join public.subscriptions s on s.tenant_id = t.id
    where t.id = p_tenant_id and t.status = 'active'
      and s.status in ('trialing', 'active', 'past_due', 'grace', 'read_only')
  )
$$;

-- Changes a balance and records why. Returns the new balance; raises MZ011
-- when it would go below 0.
create or replace function app_private.change_messaging_credits(
  p_tenant_id uuid, p_channel text, p_kind text, p_amount integer,
  p_notification_id uuid default null, p_reason text default null, p_by uuid default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_balance bigint;
begin
  insert into public.messaging_credits (tenant_id, channel, balance)
  values (p_tenant_id, p_channel, 0)
  on conflict (tenant_id, channel) do nothing;
  select balance + p_amount into v_balance from public.messaging_credits
  where tenant_id = p_tenant_id and channel = p_channel
  for update;
  if v_balance < 0 then
    raise exception 'that would take the % credits below 0', case p_channel when 'sms' then 'SMS' else 'WhatsApp' end
      using errcode = 'MZ011';
  end if;

  update public.messaging_credits set balance = v_balance
  where tenant_id = p_tenant_id and channel = p_channel;
  insert into public.messaging_credit_entries (tenant_id, channel, kind, amount, balance_after, notification_id,
                                               reason, created_by)
  values (p_tenant_id, p_channel, p_kind, p_amount, v_balance, p_notification_id, p_reason, p_by);
  return v_balance;
end;
$$;

revoke all on function app_private.message_allowance(uuid, text) from public;
revoke all on function app_private.messaging_open(uuid) from public;
revoke all on function app_private.change_messaging_credits(uuid, text, text, integer, uuid, text, uuid) from public;

-- ── Paying for a message ───────────────────────────────────────────────────
-- Called by the dispatcher right before it sends an SMS or WhatsApp message.
-- Returns { charged: true, to: allowance | credit } (other channels: to null),
-- or { charged: false, reason: subscription | allowance } when it must not be
-- sent. Charging the same message again returns its first charge.
create or replace function public.charge_message(p_notification_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n      public.notifications%rowtype;
  v_metric text;
  v_period text;
  v_limit  bigint;
  v_used   bigint;
  v_to     text;
  v_label  text;
begin
  select * into v_n from public.notifications where id = p_notification_id for update;
  if not found then
    raise exception 'notification not found' using errcode = 'P0002';
  end if;
  if v_n.channel not in ('sms', 'whatsapp') or v_n.tenant_id is null then
    return jsonb_build_object('charged', true, 'to', null);
  end if;
  if v_n.charged_to is not null then
    return jsonb_build_object('charged', true, 'to', v_n.charged_to);
  end if;
  if not app_private.messaging_open(v_n.tenant_id) then
    return jsonb_build_object('charged', false, 'reason', 'subscription');
  end if;

  v_metric := v_n.channel || '_per_month';
  v_period := app_private.usage_period(v_n.tenant_id);
  v_limit := app_private.message_allowance(v_n.tenant_id, v_n.channel);
  -- The month's counter row orders charges for the business and channel.
  insert into public.usage_counters (tenant_id, metric_key, period, used)
  values (v_n.tenant_id, v_metric, v_period, 0)
  on conflict (tenant_id, metric_key, period) do nothing;
  select used into v_used from public.usage_counters
  where tenant_id = v_n.tenant_id and metric_key = v_metric and period = v_period
  for update;

  if v_limit is null or v_used < v_limit then
    v_to := 'allowance';
    update public.usage_counters set used = used + 1, updated_at = now()
    where tenant_id = v_n.tenant_id and metric_key = v_metric and period = v_period;
  elsif coalesce((select c.balance from public.messaging_credits c
                  where c.tenant_id = v_n.tenant_id and c.channel = v_n.channel), 0) > 0 then
    v_to := 'credit';
    perform app_private.change_messaging_credits(v_n.tenant_id, v_n.channel, 'used', -1, v_n.id);
  else
    v_label := case v_n.channel when 'sms' then 'SMS' else 'WhatsApp' end;
    perform app_private.notify_owners(v_n.tenant_id, 'messaging.paused',
      jsonb_build_object(
        'channel', v_label,
        'allowance', coalesce(v_limit, 0),
        'until', to_char(date_trunc('month', now() at time zone coalesce(
          (select s.timezone from public.tenant_settings s where s.tenant_id = v_n.tenant_id), 'Asia/Kolkata'))
          + interval '1 month', 'FMDD FMMonth YYYY')),
      'messaging.paused:' || v_n.channel || ':' || v_period || ':' || v_n.tenant_id);
    return jsonb_build_object('charged', false, 'reason', 'allowance');
  end if;

  update public.notifications set charged_to = v_to, charged_period = v_period where id = v_n.id;
  return jsonb_build_object('charged', true, 'to', v_to);
end;
$$;

-- A charged message that is never sent (dead or cancelled) gets its charge back.
create or replace function app_private.refund_message_charge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.charged_to = 'allowance' then
    update public.usage_counters set used = greatest(used - 1, 0), updated_at = now()
    where tenant_id = new.tenant_id and metric_key = new.channel || '_per_month' and period = new.charged_period;
  else
    perform app_private.change_messaging_credits(new.tenant_id, new.channel, 'refunded', 1, new.id);
  end if;
  update public.notifications set charged_to = null, charged_period = null where id = new.id;
  return null;
end;
$$;

revoke all on function app_private.refund_message_charge() from public;

create trigger refund_message_charge
  after update of status on public.notifications
  for each row when (new.charged_to is not null and new.status in ('dead', 'cancelled')
                     and old.status is distinct from new.status)
  execute function app_private.refund_message_charge();

-- ── The business's channels, with what they have left ──────────────────────
-- As in 20261225090000_messaging_channels, plus for SMS and WhatsApp: used
-- (this month), allowance (the month's; null: no limit) and credits.
create or replace function public.notification_settings(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_period text;
begin
  perform app_private.require_permission(p_tenant_id, 'notifications.template.view');
  v_period := app_private.usage_period(p_tenant_id);
  return (
    select jsonb_agg(jsonb_build_object(
      'channel', u.channel,
      'enabled', app_private.notification_channel_enabled(p_tenant_id, u.channel),
      'reminders_ready', app_private.notification_template_registered(p_tenant_id, 'appointment.reminder', u.channel),
      'updated_at', c.updated_at,
      'used', case when u.channel <> 'email' then coalesce(
        (select uc.used from public.usage_counters uc
         where uc.tenant_id = p_tenant_id and uc.metric_key = u.channel || '_per_month' and uc.period = v_period), 0) end,
      'allowance', case when u.channel <> 'email' then app_private.message_allowance(p_tenant_id, u.channel) end,
      'credits', case when u.channel <> 'email' then coalesce(
        (select mc.balance from public.messaging_credits mc
         where mc.tenant_id = p_tenant_id and mc.channel = u.channel), 0) end
    ) order by u.position)
    from unnest(array['email', 'sms', 'whatsapp']) with ordinality as u(channel, position)
    left join public.tenant_notification_channels c on c.tenant_id = p_tenant_id and c.channel = u.channel
  );
end;
$$;

-- ── Super Admin: a business's credits ──────────────────────────────────────
-- { balances: [{ channel, balance, used_this_month, updated_at }],
--   grants: [the latest 20: { id, channel, amount, balance_after, reason, by, created_at }] }
-- used_this_month: messages paid with credits in the business's month.
create or replace function public.admin_messaging_credits(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_period text;
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  if not exists (select 1 from public.tenants where id = p_tenant_id) then
    raise exception 'business not found' using errcode = 'P0002';
  end if;
  v_period := app_private.usage_period(p_tenant_id);
  return jsonb_build_object(
    'balances', (
      select jsonb_agg(jsonb_build_object(
        'channel', u.channel,
        'balance', coalesce(mc.balance, 0),
        'used_this_month', (select count(*) from public.notifications n
                            where n.tenant_id = p_tenant_id and n.channel = u.channel
                              and n.charged_to = 'credit' and n.charged_period = v_period),
        'updated_at', mc.updated_at) order by u.position)
      from unnest(array['sms', 'whatsapp']) with ordinality as u(channel, position)
      left join public.messaging_credits mc on mc.tenant_id = p_tenant_id and mc.channel = u.channel),
    'grants', coalesce((
      select jsonb_agg(jsonb_build_object('id', g.id, 'channel', g.channel, 'amount', g.amount,
                                          'balance_after', g.balance_after, 'reason', g.reason,
                                          'by', au.email, 'created_at', g.created_at)
                       order by g.created_at desc, g.id)
      from (select * from public.messaging_credit_entries e
            where e.tenant_id = p_tenant_id and e.kind = 'granted'
            order by e.created_at desc, e.id
            limit 20) g
      left join auth.users au on au.id = g.created_by), '[]'::jsonb));
end;
$$;

-- Adds credits (a top-up) or takes them away (a correction; never below 0).
-- Super Admins, with a reason. Returns the new balance.
create or replace function public.admin_grant_messaging_credits(
  p_tenant_id uuid, p_channel text, p_amount integer, p_reason text
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin   uuid := app_private.require_super_admin();
  v_reason  text := app_private.require_reason(p_reason);
  v_balance bigint;
begin
  if not exists (select 1 from public.tenants where id = p_tenant_id) then
    raise exception 'business not found' using errcode = 'P0002';
  end if;
  if p_channel is null or p_channel not in ('sms', 'whatsapp') then
    raise exception 'channel: use sms or whatsapp' using errcode = '22023';
  end if;
  if p_amount is null or p_amount = 0 or abs(p_amount) > 1000000 then
    raise exception 'amount: add or take away 1 to 1,000,000 credits' using errcode = '22023';
  end if;

  v_balance := app_private.change_messaging_credits(p_tenant_id, p_channel, 'granted', p_amount,
    p_reason => v_reason, p_by => v_admin);
  perform app_private.record_audit(p_tenant_id, 'platform_admin', v_admin, 'messaging_credits.granted',
    'messaging_credits', p_channel,
    jsonb_build_object('amount', p_amount, 'balance', v_balance, 'reason', v_reason));
  return v_balance;
end;
$$;

revoke all on function public.charge_message(uuid) from public, anon, authenticated;
revoke all on function public.admin_messaging_credits(uuid) from public, anon;
revoke all on function public.admin_grant_messaging_credits(uuid, text, integer, text) from public, anon;
grant execute on function public.charge_message(uuid) to service_role;
grant execute on function public.admin_messaging_credits(uuid) to authenticated;
grant execute on function public.admin_grant_messaging_credits(uuid, text, integer, text) to authenticated;

-- ── Telling the owners ─────────────────────────────────────────────────────
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('messaging.paused', 'in_app', 'en', '{{channel}} messages to customers are paused',
   'This month''s {{channel}} messages are used up and there are no credits left. They start again on {{until}}, or once credits are added.'),
  ('messaging.paused', 'email', 'en', '{{business_name}}: {{channel}} messages to customers are paused',
   E'Hi,\n\n{{business_name}} has used the {{allowance}} {{channel}} messages its plan includes this month, and has no {{channel}} credits left. Reminders and other messages to customers are not sent on {{channel}} until {{until}}. Emails still are.\n\nTo send more before then, upgrade your plan or ask MakerZone for credits: {{app_url}}/settings/subscription\n\nThe MakerZone team');
