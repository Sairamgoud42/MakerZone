-- Phase 11 · Task 11.6: contact / communication history (FR-CRM-06).
--
-- A customer's page shows everything the business has said to them, and
-- every call or other contact the team logged, latest first:
--
--   1. Messages: notifications sent to the customer (email, SMS, WhatsApp).
--      Each gets the customer it went to (notifications.customer_id), found
--      when it is queued from its phone number (SMS, WhatsApp) or email
--      address, among the business's customers; earlier ones are matched
--      once here. Only customer events (app_private.customer_event): a
--      business's own emails (plan, usage, invitations) never show, even when
--      its owner is also one of its customers. No foreign key: a message
--      stays part of the history whatever happens to the customer, like the
--      audit log.
--   2. Contacts the team logged (customer_contacts): a call (made or
--      received, and how it went), an SMS, WhatsApp or email sent from
--      elsewhere, a visit in person, or something else, with a note.
--
-- customer_communications(tenant, customer, before_at?, before_id?, limit?)
-- lists both, with core.customer.view and crm.note.view (as notes), a page at
-- a time like customer_timeline. It never gives a
-- message's text or variables (a sign-in code stays secret): only what it
-- was, how it went and when. log_customer_contact (crm.note.create) and
-- delete_customer_contact (its author with crm.note.create, anyone with
-- crm.note.delete) change the log, audited without the note.
--
-- Error codes: 22023 invalid input · P0002 not found · 42501 not allowed.

-- ── Which events are to customers ──────────────────────────────────────────
-- Keep in step with the events the app sends to customers (crm/communications.ts
-- MESSAGE_LABEL): appointments, online bookings and deposits, the portal.
create or replace function app_private.customer_event(p_event_key text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select split_part(p_event_key, '.', 1) in ('appointment', 'booking', 'customer')
$$;

revoke all on function app_private.customer_event(text) from public;

-- ── notifications.customer_id ──────────────────────────────────────────────
alter table public.notifications add column customer_id uuid;

comment on column public.notifications.customer_id is
  'The customer a message went to (Task 11.6), found from its phone or email when queued. No foreign key: history outlives the customer.';

create index notifications_customer_idx on public.notifications (tenant_id, customer_id, created_at desc)
  where customer_id is not null;

-- Part of the history, like recipient_email.
grant select (customer_id) on public.notifications to authenticated;

-- The customer of the business with the message's number (SMS, WhatsApp) or
-- email address; null when none, or for a team member's notification.
create or replace function app_private.notification_customer(
  p_tenant_id uuid, p_event_key text, p_recipient_user_id uuid, p_phone text, p_email extensions.citext)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select c.id from public.customers c
     where c.tenant_id = p_tenant_id and c.phone_e164 = p_phone and c.deleted_at is null
     limit 1),
    (select c.id from public.customers c
     where c.tenant_id = p_tenant_id and c.email operator(extensions.=) p_email and c.deleted_at is null
     limit 1))
  where p_recipient_user_id is null and app_private.customer_event(p_event_key)
$$;

revoke all on function app_private.notification_customer(uuid, text, uuid, text, extensions.citext) from public;

create or replace function app_private.notifications_set_customer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.customer_id is null then
    new.customer_id := app_private.notification_customer(
      new.tenant_id, new.event_key, new.recipient_user_id, new.recipient_phone, new.recipient_email);
  end if;
  return new;
end;
$$;

revoke all on function app_private.notifications_set_customer() from public;

create trigger notifications_set_customer before insert on public.notifications
  for each row execute function app_private.notifications_set_customer();

-- The messages already sent. updated_at stays as it was: this is not a change
-- to the message.
alter table public.notifications disable trigger set_updated_at;
update public.notifications n
set customer_id = app_private.notification_customer(
      n.tenant_id, n.event_key, n.recipient_user_id, n.recipient_phone, n.recipient_email)
where n.customer_id is null and n.recipient_user_id is null and app_private.customer_event(n.event_key);
alter table public.notifications enable trigger set_updated_at;

-- ── customer_contacts ──────────────────────────────────────────────────────
create table public.customer_contacts (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id) on delete restrict,
  customer_id  uuid not null,
  -- How: a call, a message sent from elsewhere, a visit in person, or other.
  channel      text not null,
  direction    text not null default 'outbound',
  -- Calls only: how it went.
  outcome      text,
  note         text,
  contacted_at timestamptz not null default now(),
  -- Who logged it, as named then.
  author_name  text,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  deleted_by   uuid references auth.users (id) on delete set null,

  constraint customer_contacts_tenant_id_id_key unique (tenant_id, id),
  constraint customer_contacts_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete cascade,
  constraint customer_contacts_channel_check
    check (channel in ('call', 'sms', 'whatsapp', 'email', 'in_person', 'other')),
  constraint customer_contacts_direction_check check (direction in ('outbound', 'inbound')),
  constraint customer_contacts_outcome_check check (
    outcome is null
    or (channel = 'call' and outcome in ('reached', 'no_answer', 'busy', 'left_message', 'wrong_number'))
  ),
  constraint customer_contacts_note_length check (note is null or char_length(btrim(note)) between 1 and 1000)
);

create index customer_contacts_customer_idx on public.customer_contacts (tenant_id, customer_id, contacted_at desc)
  where deleted_at is null;

comment on table public.customer_contacts is
  'Calls and other contacts with a customer logged by the team (Task 11.6). Read through customer_communications(); written by log_customer_contact / delete_customer_contact.';

-- Read and written through the functions below only.
alter table public.customer_contacts enable row level security;
revoke all on public.customer_contacts from authenticated, anon;
grant select, insert, update, delete on public.customer_contacts to service_role;

-- ── The history ────────────────────────────────────────────────────────────
-- { items: [...], next: { at, id } | null }: latest first, p_limit (1–50) at a
-- time; pass next back as p_before_at / p_before_id for the ones before (as
-- customer_timeline). Items:
--   { kind: 'message', id, at, channel, event_key, status, to }
--     at: when it was sent, or is to be while queued; to: the number or
--     address; status as the queue has it (queued, sending, sent, delivered,
--     bounced, dead). Cancelled ones were never sent: not shown.
--   { kind: 'contact', id, at, channel, direction, outcome, note, by, mine }
--     by: who logged it, as named then; mine: logged by the caller.
create or replace function public.customer_communications(
  p_tenant_id uuid, p_customer_id uuid, p_before_at timestamptz default null, p_before_id uuid default null,
  p_limit integer default 20
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user  uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_items jsonb;
  v_count integer;
  v_last  jsonb;
begin
  perform app_private.visible_customer(p_tenant_id, p_customer_id);
  perform app_private.require_permission(p_tenant_id, 'crm.note.view');
  if (p_before_at is null) <> (p_before_id is null) then
    raise exception 'before: give both its time and id' using errcode = '22023';
  end if;

  with events as (
    select coalesce(n.sent_at, n.send_at) as at, n.id,
           jsonb_build_object('kind', 'message', 'id', n.id, 'at', coalesce(n.sent_at, n.send_at),
             'channel', n.channel, 'event_key', n.event_key, 'status', n.status,
             'to', coalesce(n.recipient_phone, n.recipient_email::text)) as item
    from public.notifications n
    where n.tenant_id = p_tenant_id and n.customer_id = p_customer_id
      and n.channel in ('email', 'sms', 'whatsapp') and n.status <> 'cancelled'
    union all
    select k.contacted_at, k.id,
           jsonb_build_object('kind', 'contact', 'id', k.id, 'at', k.contacted_at, 'channel', k.channel,
             'direction', k.direction, 'outcome', k.outcome, 'note', k.note, 'by', k.author_name,
             'mine', k.created_by is not distinct from v_user)
    from public.customer_contacts k
    where k.tenant_id = p_tenant_id and k.customer_id = p_customer_id and k.deleted_at is null
  ),
  page as (
    select e.at, e.id, e.item
    from events e
    where p_before_at is null or (e.at, e.id) < (p_before_at, p_before_id)
    order by e.at desc, e.id desc
    limit v_limit + 1
  ),
  numbered as (
    select p.*, row_number() over (order by p.at desc, p.id desc) as n from page p
  )
  select coalesce(jsonb_agg(n.item order by n.n) filter (where n.n <= v_limit), '[]'::jsonb),
         count(*)::integer,
         (select jsonb_build_object('at', x.at, 'id', x.id) from numbered x where x.n = v_limit)
  into v_items, v_count, v_last
  from numbered n;

  return jsonb_build_object('items', v_items, 'next', case when v_count > v_limit then v_last end);
end;
$$;

-- ── Logging a contact ──────────────────────────────────────────────────────
-- p_contact: { channel, direction?, outcome? (calls), note?, contacted_at? }.
-- contacted_at: when it happened, up to a year back and not ahead (5
-- minutes' leeway); now when not given. Needs crm.note.create.
create or replace function public.log_customer_contact(p_tenant_id uuid, p_customer_id uuid, p_contact jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := (select auth.uid());
  v_channel   text;
  v_direction text := 'outbound';
  v_outcome   text;
  v_note      text;
  v_at        timestamptz := now();
  v_id        uuid;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'crm.note.create');
  perform app_private.require_active_tenant(p_tenant_id);
  if p_contact is null or jsonb_typeof(p_contact) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_contact, array['channel', 'direction', 'outcome', 'note', 'contacted_at']);
  if not exists (
    select 1 from public.customers where tenant_id = p_tenant_id and id = p_customer_id and deleted_at is null
  ) then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;

  v_channel := p_contact ->> 'channel';
  if jsonb_typeof(p_contact -> 'channel') is distinct from 'string'
     or v_channel not in ('call', 'sms', 'whatsapp', 'email', 'in_person', 'other') then
    raise exception 'channel: choose call, sms, whatsapp, email, in_person or other' using errcode = '22023';
  end if;
  if p_contact ? 'direction' and jsonb_typeof(p_contact -> 'direction') <> 'null' then
    v_direction := p_contact ->> 'direction';
    if jsonb_typeof(p_contact -> 'direction') <> 'string' or v_direction not in ('outbound', 'inbound') then
      raise exception 'direction: choose outbound or inbound' using errcode = '22023';
    end if;
  end if;
  if p_contact ? 'outcome' and jsonb_typeof(p_contact -> 'outcome') <> 'null' then
    v_outcome := p_contact ->> 'outcome';
    if v_channel <> 'call' then
      raise exception 'outcome: only for a call' using errcode = '22023';
    end if;
    if jsonb_typeof(p_contact -> 'outcome') <> 'string'
       or v_outcome not in ('reached', 'no_answer', 'busy', 'left_message', 'wrong_number') then
      raise exception 'outcome: choose reached, no_answer, busy, left_message or wrong_number' using errcode = '22023';
    end if;
  end if;
  if p_contact ? 'note' and jsonb_typeof(p_contact -> 'note') <> 'null' then
    if jsonb_typeof(p_contact -> 'note') <> 'string' then
      raise exception 'note: expected text' using errcode = '22023';
    end if;
    v_note := nullif(btrim(p_contact ->> 'note'), '');
    if char_length(v_note) > 1000 then
      raise exception 'note: at most 1000 characters' using errcode = '22023';
    end if;
  end if;
  if p_contact ? 'contacted_at' and jsonb_typeof(p_contact -> 'contacted_at') <> 'null' then
    begin
      v_at := (p_contact ->> 'contacted_at')::timestamptz;
    exception when others then
      raise exception 'contacted_at: expected a date and time' using errcode = '22023';
    end;
    if v_at > now() + interval '5 minutes' then
      raise exception 'contacted_at: it can''t be in the future' using errcode = '22023';
    end if;
    if v_at < now() - interval '1 year' then
      raise exception 'contacted_at: at most a year ago' using errcode = '22023';
    end if;
  end if;

  insert into public.customer_contacts
    (tenant_id, customer_id, channel, direction, outcome, note, contacted_at, author_name, created_by)
  values (p_tenant_id, p_customer_id, v_channel, v_direction, v_outcome, v_note, v_at,
          app_private.member_display_name(p_tenant_id, v_user), v_user)
  returning id into v_id;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'customer.contact_logged', 'customer',
    p_customer_id::text,
    jsonb_strip_nulls(jsonb_build_object('contact_id', v_id, 'channel', v_channel, 'direction', v_direction,
                                         'outcome', v_outcome)));
  return v_id;
end;
$$;

-- Removes a logged contact: its author with crm.note.create, anyone else with
-- crm.note.delete.
create or replace function public.delete_customer_contact(p_tenant_id uuid, p_customer_id uuid, p_contact_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_contact public.customer_contacts;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'crm.note.create');
  perform app_private.require_active_tenant(p_tenant_id);
  select * into v_contact from public.customer_contacts
  where tenant_id = p_tenant_id and customer_id = p_customer_id and id = p_contact_id and deleted_at is null
  for update;
  if not found then
    raise exception 'contact not found' using errcode = 'P0002';
  end if;
  if v_contact.created_by is distinct from v_user then
    perform app_private.require_permission(p_tenant_id, 'crm.note.delete');
  end if;

  update public.customer_contacts set deleted_at = now(), deleted_by = v_user where id = v_contact.id;
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'customer.contact_deleted', 'customer',
    p_customer_id::text, jsonb_build_object('contact_id', v_contact.id, 'channel', v_contact.channel));
end;
$$;

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.customer_communications(uuid, uuid, timestamptz, uuid, integer) from public, anon;
revoke all on function public.log_customer_contact(uuid, uuid, jsonb) from public, anon;
revoke all on function public.delete_customer_contact(uuid, uuid, uuid) from public, anon;
grant execute on function public.customer_communications(uuid, uuid, timestamptz, uuid, integer) to authenticated;
grant execute on function public.log_customer_contact(uuid, uuid, jsonb) to authenticated;
grant execute on function public.delete_customer_contact(uuid, uuid, uuid) to authenticated;
