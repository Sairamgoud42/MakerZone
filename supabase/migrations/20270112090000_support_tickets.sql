-- Phase 12 · Task 12.1: support tickets (§8.D, CR).
--
-- A business asks MakerZone for help; platform support answers.
--
--   · A ticket: a category (billing, technical, account, feature_request,
--     other), a priority (low, normal, high, urgent), a subject and the first
--     message. Its number is unique on the platform ("#1042").
--   · Statuses: open → pending_internal (waiting on support) /
--     pending_customer (waiting on the business) → resolved → closed. A reply
--     from the business moves it to pending_internal (and reopens a resolved
--     one); a public reply from support moves it to pending_customer unless
--     support says otherwise. A closed ticket takes no more replies.
--   · Internal notes from support are never shown to the business.
--   · SLA (CR basic): a first public reply from support is due within 4
--     hours (urgent), 8 (high), 24 (normal) or 72 (low) of opening
--     (sla_due_at); changing the priority before that moves it.
--   · Satisfaction: once resolved or closed, the business may rate it 1–5,
--     with a comment.
--   · History: support_ticket_events (created, status, priority, assignee,
--     rating), shown to both sides.
--
-- Who, in a business: support.ticket.create opens tickets and replies to
-- them; support.ticket.view sees the tickets one opened; support.ticket.update
-- (Owner, Business Admin) sees all the business's tickets and may close or
-- rate any. Platform admins (with MFA) see every ticket, reply, write notes,
-- change status and priority and assign them to a platform admin.
--
-- Notified: the one who opened it, of support's public replies and of it
-- being resolved (email and in-app; they may turn off the in-app ones).
--
-- Every table is reached through the functions here only (service-only).
-- admin_dashboard's open_tickets now counts them.
--
-- Error codes: 22023 invalid input · P0002 not found · MZ031 the ticket is
-- closed · 42501 not allowed.

-- ── Tables ─────────────────────────────────────────────────────────────────
create table public.support_tickets (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants (id) on delete restrict,
  number            bigint generated always as identity (start with 1001),
  category          text not null,
  priority          text not null default 'normal',
  status            text not null default 'open',
  subject           text not null,
  created_by        uuid references auth.users (id) on delete set null,
  assigned_to       uuid references auth.users (id) on delete set null,
  sla_due_at        timestamptz not null,
  first_response_at timestamptz,
  resolved_at       timestamptz,
  closed_at         timestamptz,
  rating            smallint,
  rating_comment    text,
  rated_at          timestamptz,
  last_activity_at  timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint support_tickets_tenant_id_id_key unique (tenant_id, id),
  constraint support_tickets_number_key unique (number),
  constraint support_tickets_category check (category in ('billing', 'technical', 'account', 'feature_request', 'other')),
  constraint support_tickets_priority check (priority in ('low', 'normal', 'high', 'urgent')),
  constraint support_tickets_status check (
    status in ('open', 'pending_customer', 'pending_internal', 'resolved', 'closed')),
  constraint support_tickets_subject_length check (char_length(btrim(subject)) between 3 and 200),
  constraint support_tickets_rating_range check (rating between 1 and 5),
  constraint support_tickets_rated check ((rating is null) = (rated_at is null)),
  constraint support_tickets_rating_comment check (
    rating_comment is null or (rating is not null and char_length(btrim(rating_comment)) between 1 and 1000))
);

create index support_tickets_tenant_idx on public.support_tickets (tenant_id, last_activity_at desc);
-- The support queue: unanswered first by due time.
create index support_tickets_queue_idx on public.support_tickets (status, sla_due_at);
create index support_tickets_assigned_idx on public.support_tickets (assigned_to, last_activity_at desc)
  where assigned_to is not null;

create table public.support_ticket_messages (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  ticket_id   uuid not null,
  -- member (of the business) · support (a platform admin)
  author_type text not null,
  author_id   uuid references auth.users (id) on delete set null,
  body        text not null,
  is_internal boolean not null default false,
  -- clock_timestamp: messages written in one transaction keep their order.
  created_at  timestamptz not null default clock_timestamp(),

  constraint support_ticket_messages_tenant_id_id_key unique (tenant_id, id),
  constraint support_ticket_messages_ticket_fkey foreign key (tenant_id, ticket_id)
    references public.support_tickets (tenant_id, id) on delete cascade,
  constraint support_ticket_messages_author_type check (author_type in ('member', 'support')),
  constraint support_ticket_messages_internal check (not is_internal or author_type = 'support'),
  constraint support_ticket_messages_body_length check (char_length(btrim(body)) between 1 and 5000)
);

create index support_ticket_messages_ticket_idx on public.support_ticket_messages (tenant_id, ticket_id, created_at);

create table public.support_ticket_events (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants (id) on delete restrict,
  ticket_id  uuid not null,
  actor_type text not null,
  actor_id   uuid references auth.users (id) on delete set null,
  -- created · status · priority · assigned · rated
  event      text not null,
  from_value text,
  to_value   text,
  created_at timestamptz not null default clock_timestamp(),

  constraint support_ticket_events_tenant_id_id_key unique (tenant_id, id),
  constraint support_ticket_events_ticket_fkey foreign key (tenant_id, ticket_id)
    references public.support_tickets (tenant_id, id) on delete cascade,
  constraint support_ticket_events_actor_type check (actor_type in ('member', 'support', 'system')),
  constraint support_ticket_events_event check (event in ('created', 'status', 'priority', 'assigned', 'rated'))
);

create index support_ticket_events_ticket_idx on public.support_ticket_events (tenant_id, ticket_id, created_at);

comment on table public.support_tickets is
  'A business''s request for help from MakerZone support (Task 12.1). Through the support functions only.';
comment on table public.support_ticket_messages is
  'The conversation of a support ticket; is_internal notes are for platform support only (Task 12.1).';
comment on table public.support_ticket_events is
  'What happened to a support ticket: opened, status, priority, assignee, rating (Task 12.1).';

alter table public.support_tickets enable row level security;
alter table public.support_ticket_messages enable row level security;
alter table public.support_ticket_events enable row level security;
revoke all on public.support_tickets, public.support_ticket_messages, public.support_ticket_events
  from authenticated, anon;
grant select, insert, update, delete
  on public.support_tickets, public.support_ticket_messages, public.support_ticket_events to service_role;

create trigger set_updated_at before update on public.support_tickets
  for each row execute function app_private.set_updated_at();

-- ── Helpers ────────────────────────────────────────────────────────────────
-- How long support has for a first public reply.
create or replace function app_private.support_sla(p_priority text)
returns interval
language sql
immutable
set search_path = ''
as $$
  select case p_priority
    when 'urgent' then interval '4 hours'
    when 'high' then interval '8 hours'
    when 'normal' then interval '24 hours'
    else interval '72 hours'
  end
$$;

-- A person's name as the other side sees it.
create or replace function app_private.support_person(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(nullif(btrim(p.full_name), ''), split_part(u.email::text, '@', 1))
  from auth.users u
  left join public.profiles p on p.user_id = u.id
  where u.id = p_user_id
$$;

-- A ticket in a list. p_support: as platform support sees it (the business,
-- who it is assigned to).
create or replace function app_private.support_ticket_summary(p_ticket public.support_tickets, p_support boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_ticket.id,
    'number', p_ticket.number,
    'category', p_ticket.category,
    'priority', p_ticket.priority,
    'status', p_ticket.status,
    'subject', p_ticket.subject,
    'created_by', app_private.support_person(p_ticket.created_by),
    'created_at', p_ticket.created_at,
    'last_activity_at', p_ticket.last_activity_at,
    'sla_due_at', p_ticket.sla_due_at,
    'first_response_at', p_ticket.first_response_at,
    'overdue', p_ticket.first_response_at is null and p_ticket.status not in ('resolved', 'closed')
               and p_ticket.sla_due_at < now(),
    'rating', p_ticket.rating
  ) || case when p_support then jsonb_build_object(
    'tenant_id', p_ticket.tenant_id,
    'business_name', (select t.display_name from public.tenants t where t.id = p_ticket.tenant_id),
    'assigned_to', p_ticket.assigned_to,
    'assigned_to_name', app_private.support_person(p_ticket.assigned_to)
  ) else '{}'::jsonb end
$$;

-- A ticket with its conversation and history. The business sees support's
-- replies as "MakerZone support" and never the internal notes.
create or replace function app_private.support_ticket_detail(p_ticket public.support_tickets, p_support boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.support_ticket_summary(p_ticket, p_support) || jsonb_build_object(
    'resolved_at', p_ticket.resolved_at,
    'closed_at', p_ticket.closed_at,
    'rating_comment', p_ticket.rating_comment,
    'rated_at', p_ticket.rated_at,
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id,
        'author_type', m.author_type,
        'author_name', case when m.author_type = 'support' and not p_support then 'MakerZone support'
                            else app_private.support_person(m.author_id) end,
        'body', m.body,
        'is_internal', m.is_internal,
        'created_at', m.created_at
      ) order by m.created_at, m.id)
      from public.support_ticket_messages m
      where m.tenant_id = p_ticket.tenant_id and m.ticket_id = p_ticket.id and (p_support or not m.is_internal)
    ), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', e.event,
        'from', e.from_value,
        'to', case when e.event = 'assigned' and not p_support then null else e.to_value end,
        'actor_type', e.actor_type,
        'created_at', e.created_at
      ) order by e.created_at, e.id)
      from public.support_ticket_events e
      where e.tenant_id = p_ticket.tenant_id and e.ticket_id = p_ticket.id
        -- Who it is assigned to is support's business.
        and (p_support or e.event <> 'assigned')
    ), '[]'::jsonb)
  )
$$;

-- The caller's ticket in the business: their own, or any with
-- support.ticket.update. P0002 otherwise.
create or replace function app_private.member_support_ticket(p_tenant_id uuid, p_ticket_id uuid, p_lock boolean)
returns public.support_tickets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket public.support_tickets;
begin
  perform app_private.require_permission(p_tenant_id, 'support.ticket.view');
  if p_lock then
    select * into v_ticket from public.support_tickets
    where tenant_id = p_tenant_id and id = p_ticket_id for update;
  else
    select * into v_ticket from public.support_tickets where tenant_id = p_tenant_id and id = p_ticket_id;
  end if;
  if not found or (v_ticket.created_by is distinct from (select auth.uid())
     and p_tenant_id not in (select app_private.tenant_ids_with_permission('support.ticket.update'))) then
    raise exception 'ticket not found' using errcode = 'P0002';
  end if;
  return v_ticket;
end;
$$;

-- A support ticket for platform support (any platform admin with MFA).
create or replace function app_private.admin_support_ticket_row(p_ticket_id uuid, p_lock boolean)
returns public.support_tickets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket public.support_tickets;
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  if p_lock then
    select * into v_ticket from public.support_tickets where id = p_ticket_id for update;
  else
    select * into v_ticket from public.support_tickets where id = p_ticket_id;
  end if;
  if not found then
    raise exception 'ticket not found' using errcode = 'P0002';
  end if;
  return v_ticket;
end;
$$;

create or replace function app_private.support_ticket_event(
  p_ticket public.support_tickets, p_actor_type text, p_event text, p_from text, p_to text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.support_ticket_events (tenant_id, ticket_id, actor_type, actor_id, event, from_value, to_value)
  values (p_ticket.tenant_id, p_ticket.id, p_actor_type, (select auth.uid()), p_event, p_from, p_to)
$$;

-- Tells the one who opened the ticket: by email, and in the app.
create or replace function app_private.notify_support_ticket(p_ticket public.support_tickets, p_event_key text, p_extra jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
begin
  if p_ticket.created_by is null then
    return;
  end if;
  v_payload := jsonb_build_object('ticket_id', p_ticket.id, 'ticket_number', p_ticket.number::text,
                                  'subject', p_ticket.subject, 'link', '/support/' || p_ticket.id)
               || coalesce(p_extra, '{}'::jsonb);
  perform app_private.enqueue_notification(p_ticket.tenant_id, p_event_key, 'email', p_ticket.created_by,
            null, v_payload);
  perform app_private.enqueue_notification(p_ticket.tenant_id, p_event_key, 'in_app', p_ticket.created_by,
            null, v_payload);
end;
$$;

-- A message body: 1–5000 characters.
create or replace function app_private.support_body(p_body text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_body is null or char_length(btrim(p_body)) = 0 then
    raise exception 'body: write a message' using errcode = '22023';
  end if;
  if char_length(btrim(p_body)) > 5000 then
    raise exception 'body: use up to 5000 characters' using errcode = '22023';
  end if;
  return btrim(p_body);
end;
$$;

revoke all on function app_private.support_sla(text) from public;
revoke all on function app_private.support_person(uuid) from public;
revoke all on function app_private.support_ticket_summary(public.support_tickets, boolean) from public;
revoke all on function app_private.support_ticket_detail(public.support_tickets, boolean) from public;
revoke all on function app_private.member_support_ticket(uuid, uuid, boolean) from public;
revoke all on function app_private.admin_support_ticket_row(uuid, boolean) from public;
revoke all on function app_private.support_ticket_event(public.support_tickets, text, text, text, text) from public;
revoke all on function app_private.notify_support_ticket(public.support_tickets, text, jsonb) from public;
revoke all on function app_private.support_body(text) from public;

-- ── For the business ───────────────────────────────────────────────────────
-- p_ticket: { category, priority?, subject, body }. Needs support.ticket.create.
-- Works whatever the business's status: a suspended business may need help
-- most. Returns the id.
create or replace function public.create_support_ticket(p_tenant_id uuid, p_ticket jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_category text;
  v_priority text;
  v_subject  text;
  v_body     text;
  v_ticket   public.support_tickets;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'support.ticket.create');
  if p_ticket is null or jsonb_typeof(p_ticket) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_ticket, array['category', 'priority', 'subject', 'body']);
  v_category := p_ticket ->> 'category';
  if v_category is null or v_category not in ('billing', 'technical', 'account', 'feature_request', 'other') then
    raise exception 'category: choose what it is about' using errcode = '22023';
  end if;
  v_priority := coalesce(p_ticket ->> 'priority', 'normal');
  if v_priority not in ('low', 'normal', 'high', 'urgent') then
    raise exception 'priority: choose low, normal, high or urgent' using errcode = '22023';
  end if;
  v_subject := btrim(p_ticket ->> 'subject');
  if v_subject is null or char_length(v_subject) not between 3 and 200 then
    raise exception 'subject: use 3 to 200 characters' using errcode = '22023';
  end if;
  v_body := app_private.support_body(p_ticket ->> 'body');

  insert into public.support_tickets (tenant_id, category, priority, subject, created_by, sla_due_at)
  values (p_tenant_id, v_category, v_priority, v_subject, v_user, now() + app_private.support_sla(v_priority))
  returning * into v_ticket;
  insert into public.support_ticket_messages (tenant_id, ticket_id, author_type, author_id, body)
  values (p_tenant_id, v_ticket.id, 'member', v_user, v_body);
  perform app_private.support_ticket_event(v_ticket, 'member', 'created', null, 'open');
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'support.ticket_created', 'support_ticket',
    v_ticket.id::text, jsonb_build_object('number', v_ticket.number, 'category', v_category, 'priority', v_priority));
  return v_ticket.id;
end;
$$;

-- { items, total }: the caller's tickets (all the business's with
-- support.ticket.update), latest activity first. p_state: active (not
-- resolved or closed), done (resolved or closed), or null for all.
create or replace function public.list_support_tickets(
  p_tenant_id uuid, p_state text default null, p_limit integer default 25, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_all boolean;
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'support.ticket.view');
  if p_state is not null and p_state not in ('active', 'done') then
    raise exception 'state: active or done' using errcode = '22023';
  end if;
  v_all := p_tenant_id in (select app_private.tenant_ids_with_permission('support.ticket.update'));
  return (
    with mine as (
      select t.* from public.support_tickets t
      where t.tenant_id = p_tenant_id
        and (v_all or t.created_by = (select auth.uid()))
        and (p_state is null
             or (p_state = 'active' and t.status not in ('resolved', 'closed'))
             or (p_state = 'done' and t.status in ('resolved', 'closed')))
    )
    select jsonb_build_object(
      'items', coalesce((
        select jsonb_agg(app_private.support_ticket_summary(p, false) order by p.last_activity_at desc, p.id)
        from (select * from mine order by last_activity_at desc, id
              limit greatest(1, least(coalesce(p_limit, 25), 100)) offset greatest(0, coalesce(p_offset, 0))) p
      ), '[]'::jsonb),
      'total', (select count(*) from mine))
  );
end;
$$;

-- A ticket with its conversation and history, without internal notes.
create or replace function public.support_ticket(p_tenant_id uuid, p_ticket_id uuid)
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
  return app_private.support_ticket_detail(app_private.member_support_ticket(p_tenant_id, p_ticket_id, false), false);
end;
$$;

-- A reply from the business. Needs support.ticket.create. Waiting on support
-- again afterwards; a resolved ticket is reopened. Returns the message id.
create or replace function public.reply_support_ticket(p_tenant_id uuid, p_ticket_id uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_ticket public.support_tickets;
  v_body   text;
  v_id     uuid;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'support.ticket.create');
  v_ticket := app_private.member_support_ticket(p_tenant_id, p_ticket_id, true);
  if v_ticket.status = 'closed' then
    raise exception 'this ticket is closed; open a new one' using errcode = 'MZ031';
  end if;
  v_body := app_private.support_body(p_body);
  insert into public.support_ticket_messages (tenant_id, ticket_id, author_type, author_id, body)
  values (p_tenant_id, p_ticket_id, 'member', v_user, v_body)
  returning id into v_id;
  if v_ticket.status in ('pending_customer', 'resolved') then
    perform app_private.support_ticket_event(v_ticket, 'member', 'status', v_ticket.status, 'pending_internal');
    update public.support_tickets
       set status = 'pending_internal', resolved_at = null, last_activity_at = now()
     where id = p_ticket_id;
  else
    update public.support_tickets set last_activity_at = now() where id = p_ticket_id;
  end if;
  return v_id;
end;
$$;

-- Closes the caller's ticket (any of the business's with
-- support.ticket.update). Closing a closed one changes nothing.
create or replace function public.close_support_ticket(p_tenant_id uuid, p_ticket_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket public.support_tickets;
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  v_ticket := app_private.member_support_ticket(p_tenant_id, p_ticket_id, true);
  if v_ticket.status = 'closed' then
    return;
  end if;
  perform app_private.support_ticket_event(v_ticket, 'member', 'status', v_ticket.status, 'closed');
  update public.support_tickets
     set status = 'closed', closed_at = now(), last_activity_at = now()
   where id = p_ticket_id;
end;
$$;

-- p_rating: { rating (1–5), comment? }, once it is resolved or closed; a
-- later rating replaces it.
create or replace function public.rate_support_ticket(p_tenant_id uuid, p_ticket_id uuid, p_rating jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket  public.support_tickets;
  v_rating  integer;
  v_comment text;
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  v_ticket := app_private.member_support_ticket(p_tenant_id, p_ticket_id, true);
  if p_rating is null or jsonb_typeof(p_rating) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_rating, array['rating', 'comment']);
  if v_ticket.status not in ('resolved', 'closed') then
    raise exception 'rating: rate it once it is resolved' using errcode = '22023';
  end if;
  if not coalesce(app_private.json_whole_number_between(p_rating -> 'rating', 1, 5), false)
     or not p_rating ? 'rating' then
    raise exception 'rating: choose 1 to 5' using errcode = '22023';
  end if;
  v_rating := (p_rating ->> 'rating')::integer;
  v_comment := nullif(btrim(p_rating ->> 'comment'), '');
  if char_length(v_comment) > 1000 then
    raise exception 'comment: use up to 1000 characters' using errcode = '22023';
  end if;
  perform app_private.support_ticket_event(v_ticket, 'member', 'rated', v_ticket.rating::text, v_rating::text);
  update public.support_tickets
     set rating = v_rating, rating_comment = v_comment, rated_at = now()
   where id = p_ticket_id;
end;
$$;

-- ── For platform support ───────────────────────────────────────────────────
-- { items, total, counts }: every business's tickets, any platform admin with
-- MFA. p_state: active (default; not resolved or closed), done, or all.
-- p_assigned: me, none, or null for anyone. Overdue unanswered ones first,
-- then by SLA due time; done ones by latest activity. counts: active,
-- overdue, unassigned (whatever the filters).
create or replace function public.admin_list_support_tickets(
  p_state text default 'active', p_assigned text default null, p_tenant_id uuid default null,
  p_search text default null, p_limit integer default 25, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_search text := nullif(btrim(p_search), '');
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  if coalesce(p_state, 'active') not in ('active', 'done', 'all') then
    raise exception 'state: active, done or all' using errcode = '22023';
  end if;
  if p_assigned is not null and p_assigned not in ('me', 'none') then
    raise exception 'assigned: me or none' using errcode = '22023';
  end if;
  return (
    with found as (
      select t as ticket, t.id, t.status, t.first_response_at, t.sla_due_at, t.last_activity_at
      from public.support_tickets t
      join public.tenants tn on tn.id = t.tenant_id
      where (coalesce(p_state, 'active') = 'all'
             or (coalesce(p_state, 'active') = 'active' and t.status not in ('resolved', 'closed'))
             or (p_state = 'done' and t.status in ('resolved', 'closed')))
        and (p_assigned is null
             or (p_assigned = 'me' and t.assigned_to = (select auth.uid()))
             or (p_assigned = 'none' and t.assigned_to is null))
        and (p_tenant_id is null or t.tenant_id = p_tenant_id)
        and (v_search is null
             or t.subject ilike '%' || replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%'
             or tn.display_name ilike '%' || replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%'
             or t.number::text = ltrim(v_search, '#'))
    ),
    ordered as (
      select f.ticket, row_number() over (order by
        (f.status not in ('resolved', 'closed')) desc,
        (f.first_response_at is null and f.status not in ('resolved', 'closed') and f.sla_due_at < now()) desc,
        case when f.status not in ('resolved', 'closed') then f.sla_due_at end,
        f.last_activity_at desc, f.id) as position
      from found f
    )
    select jsonb_build_object(
      'items', coalesce((
        select jsonb_agg(app_private.support_ticket_summary(o.ticket, true) order by o.position)
        from ordered o
        where o.position > greatest(0, coalesce(p_offset, 0))
          and o.position <= greatest(0, coalesce(p_offset, 0)) + greatest(1, least(coalesce(p_limit, 25), 100))
      ), '[]'::jsonb),
      'total', (select count(*) from found),
      'counts', (
        select jsonb_build_object(
          'active', count(*) filter (where t.status not in ('resolved', 'closed')),
          'overdue', count(*) filter (where t.status not in ('resolved', 'closed') and t.first_response_at is null
                                        and t.sla_due_at < now()),
          'unassigned', count(*) filter (where t.status not in ('resolved', 'closed') and t.assigned_to is null))
        from public.support_tickets t)
    )
  );
end;
$$;

-- A ticket with everything, internal notes included.
create or replace function public.admin_support_ticket(p_ticket_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return app_private.support_ticket_detail(app_private.admin_support_ticket_row(p_ticket_id, false), true);
end;
$$;

-- A reply from support (p_internal: a note the business never sees).
-- p_status: where it goes after a public reply (pending_customer by default;
-- pending_internal or resolved); an internal note changes nothing unless
-- given. The first public reply meets the SLA. Returns the message id.
create or replace function public.admin_reply_support_ticket(
  p_ticket_id uuid, p_body text, p_internal boolean default false, p_status text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_ticket public.support_tickets;
  v_body   text;
  v_status text;
  v_id     uuid;
begin
  v_ticket := app_private.admin_support_ticket_row(p_ticket_id, true);
  if v_ticket.status = 'closed' then
    raise exception 'this ticket is closed' using errcode = 'MZ031';
  end if;
  if p_status is not null and p_status not in ('pending_customer', 'pending_internal', 'resolved') then
    raise exception 'status: pending_customer, pending_internal or resolved' using errcode = '22023';
  end if;
  v_body := app_private.support_body(p_body);
  insert into public.support_ticket_messages (tenant_id, ticket_id, author_type, author_id, body, is_internal)
  values (v_ticket.tenant_id, p_ticket_id, 'support', v_user, v_body, coalesce(p_internal, false))
  returning id into v_id;

  v_status := case when coalesce(p_internal, false) then coalesce(p_status, v_ticket.status)
                   else coalesce(p_status, 'pending_customer') end;
  if v_status <> v_ticket.status then
    perform app_private.support_ticket_event(v_ticket, 'support', 'status', v_ticket.status, v_status);
  end if;
  update public.support_tickets
     set status = v_status,
         first_response_at = case when coalesce(p_internal, false) then first_response_at
                                  else coalesce(first_response_at, now()) end,
         resolved_at = case when v_status = 'resolved' then coalesce(resolved_at, now()) else null end,
         last_activity_at = now()
   where id = p_ticket_id
  returning * into v_ticket;

  if not coalesce(p_internal, false) then
    perform app_private.notify_support_ticket(v_ticket,
      case when v_status = 'resolved' then 'support.ticket_resolved' else 'support.ticket_replied' end,
      jsonb_build_object('reply', left(v_body, 500)));
  end if;
  perform app_private.record_audit(v_ticket.tenant_id, 'platform_admin', v_user,
    case when coalesce(p_internal, false) then 'support.ticket_noted' else 'support.ticket_replied' end,
    'support_ticket', p_ticket_id::text, jsonb_build_object('number', v_ticket.number, 'status', v_status));
  return v_id;
end;
$$;

-- p_changes: any of { status, priority, assigned_to (a platform admin's user
-- id, or null) }. Each change is in the history and audited; resolving tells
-- the one who opened it.
create or replace function public.admin_update_support_ticket(p_ticket_id uuid, p_changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_ticket   public.support_tickets;
  v_before   public.support_tickets;
  v_status   text;
  v_priority text;
  v_assigned uuid;
begin
  v_ticket := app_private.admin_support_ticket_row(p_ticket_id, true);
  v_before := v_ticket;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_changes, array['status', 'priority', 'assigned_to']);

  v_status := coalesce(p_changes ->> 'status', v_ticket.status);
  if v_status not in ('open', 'pending_customer', 'pending_internal', 'resolved', 'closed') then
    raise exception 'status: choose a status' using errcode = '22023';
  end if;
  v_priority := coalesce(p_changes ->> 'priority', v_ticket.priority);
  if v_priority not in ('low', 'normal', 'high', 'urgent') then
    raise exception 'priority: choose low, normal, high or urgent' using errcode = '22023';
  end if;
  v_assigned := v_ticket.assigned_to;
  if p_changes ? 'assigned_to' then
    if jsonb_typeof(p_changes -> 'assigned_to') = 'null' then
      v_assigned := null;
    else
      begin
        v_assigned := (p_changes ->> 'assigned_to')::uuid;
      exception when invalid_text_representation then
        raise exception 'assigned_to: choose a platform admin' using errcode = '22023';
      end;
      if not exists (select 1 from platform.platform_admins pa where pa.user_id = v_assigned and pa.is_active) then
        raise exception 'assigned_to: choose a platform admin' using errcode = '22023';
      end if;
    end if;
  end if;

  if v_status <> v_before.status then
    perform app_private.support_ticket_event(v_ticket, 'support', 'status', v_before.status, v_status);
  end if;
  if v_priority <> v_before.priority then
    perform app_private.support_ticket_event(v_ticket, 'support', 'priority', v_before.priority, v_priority);
  end if;
  if v_assigned is distinct from v_before.assigned_to then
    perform app_private.support_ticket_event(v_ticket, 'support', 'assigned',
      app_private.support_person(v_before.assigned_to), app_private.support_person(v_assigned));
  end if;

  update public.support_tickets
     set status = v_status,
         priority = v_priority,
         assigned_to = v_assigned,
         -- Before the first reply, the SLA follows the priority.
         sla_due_at = case when first_response_at is null and v_priority <> v_before.priority
                           then created_at + app_private.support_sla(v_priority) else sla_due_at end,
         resolved_at = case when v_status = 'resolved' then coalesce(resolved_at, now())
                            when v_status = 'closed' then resolved_at else null end,
         closed_at = case when v_status = 'closed' then coalesce(closed_at, now()) else null end,
         last_activity_at = case when v_status <> v_before.status then now() else last_activity_at end
   where id = p_ticket_id
  returning * into v_ticket;

  if v_status = 'resolved' and v_before.status <> 'resolved' then
    perform app_private.notify_support_ticket(v_ticket, 'support.ticket_resolved', jsonb_build_object('reply', ''));
  end if;
  if v_status <> v_before.status or v_priority <> v_before.priority
     or v_assigned is distinct from v_before.assigned_to then
    perform app_private.record_audit(v_ticket.tenant_id, 'platform_admin', v_user, 'support.ticket_updated',
      'support_ticket', p_ticket_id::text, jsonb_build_object(
        'before', jsonb_build_object('status', v_before.status, 'priority', v_before.priority,
                                     'assigned_to', v_before.assigned_to),
        'after', jsonb_build_object('status', v_status, 'priority', v_priority, 'assigned_to', v_assigned)));
  end if;
  return app_private.support_ticket_detail(v_ticket, true);
end;
$$;

-- Who a ticket can be assigned to: [{ user_id, name, role }].
create or replace function public.admin_support_agents()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', pa.user_id, 'name', app_private.support_person(pa.user_id),
                                        'role', pa.role)
                     order by app_private.support_person(pa.user_id))
    from platform.platform_admins pa
    where pa.is_active
  ), '[]'::jsonb);
end;
$$;

-- ── Notifications ──────────────────────────────────────────────────────────
-- The one who opened the ticket may turn the in-app ones off.
create or replace function app_private.optional_notification_events()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['booking.online', 'crm.follow_up_due', 'invitation.accepted', 'subscription.payment_received',
               'support.ticket_replied', 'support.ticket_resolved', 'usage.warning']
$$;

insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('support.ticket_replied', 'email', 'en',
   'Re: {{subject}} [#{{ticket_number}}]',
   E'MakerZone support replied to your ticket #{{ticket_number}}, "{{subject}}":\n\n{{reply}}\n\nReply or see the whole conversation here: {{app_url}}/support/{{ticket_id}}'),
  ('support.ticket_replied', 'in_app', 'en',
   'Support replied to #{{ticket_number}}', '{{subject}}'),
  ('support.ticket_resolved', 'email', 'en',
   'Resolved: {{subject}} [#{{ticket_number}}]',
   E'MakerZone support marked your ticket #{{ticket_number}}, "{{subject}}", as resolved.\n\n{{reply}}\n\nIf something is still wrong, reply and it opens again. How did we do? You can rate the help you got: {{app_url}}/support/{{ticket_id}}'),
  ('support.ticket_resolved', 'in_app', 'en',
   'Resolved: #{{ticket_number}}', '{{subject}}');

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.create_support_ticket(uuid, jsonb) from public, anon;
revoke all on function public.list_support_tickets(uuid, text, integer, integer) from public, anon;
revoke all on function public.support_ticket(uuid, uuid) from public, anon;
revoke all on function public.reply_support_ticket(uuid, uuid, text) from public, anon;
revoke all on function public.close_support_ticket(uuid, uuid) from public, anon;
revoke all on function public.rate_support_ticket(uuid, uuid, jsonb) from public, anon;
revoke all on function public.admin_list_support_tickets(text, text, uuid, text, integer, integer) from public, anon;
revoke all on function public.admin_support_ticket(uuid) from public, anon;
revoke all on function public.admin_reply_support_ticket(uuid, text, boolean, text) from public, anon;
revoke all on function public.admin_update_support_ticket(uuid, jsonb) from public, anon;
revoke all on function public.admin_support_agents() from public, anon;
grant execute on function public.create_support_ticket(uuid, jsonb) to authenticated;
grant execute on function public.list_support_tickets(uuid, text, integer, integer) to authenticated;
grant execute on function public.support_ticket(uuid, uuid) to authenticated;
grant execute on function public.reply_support_ticket(uuid, uuid, text) to authenticated;
grant execute on function public.close_support_ticket(uuid, uuid) to authenticated;
grant execute on function public.rate_support_ticket(uuid, uuid, jsonb) to authenticated;
grant execute on function public.admin_list_support_tickets(text, text, uuid, text, integer, integer) to authenticated;
grant execute on function public.admin_support_ticket(uuid) to authenticated;
grant execute on function public.admin_reply_support_ticket(uuid, text, boolean, text) to authenticated;
grant execute on function public.admin_update_support_ticket(uuid, jsonb) to authenticated;
grant execute on function public.admin_support_agents() to authenticated;

-- ── The Super Admin dashboard counts open tickets ──────────────────────────
-- As in 20261223090000_admin_revenue, with open_tickets: tickets not resolved
-- or closed.
create or replace function public.admin_dashboard()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now     timestamptz := now();
  v_revenue boolean;
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  v_revenue := app_private.is_platform_admin(array['super_admin']);

  return jsonb_build_object(
    'generated_at', v_now,

    'businesses', (
      select jsonb_build_object(
        'total', count(*) filter (where status <> 'closed'),
        'active', count(*) filter (where status = 'active'),
        'suspended', count(*) filter (where status = 'suspended'),
        'closed', count(*) filter (where status = 'closed'))
      from public.tenants
    ),

    'subscriptions', (
      select jsonb_build_object(
        'trialing', count(*) filter (where status = 'trialing'),
        'active', count(*) filter (where status = 'active'),
        'past_due', count(*) filter (where status = 'past_due'),
        'grace', count(*) filter (where status = 'grace'),
        'read_only', count(*) filter (where status = 'read_only'),
        'suspended', count(*) filter (where status = 'suspended'),
        'trials_ending_7d', count(*) filter (
          where status = 'trialing' and trial_ends_at between v_now and v_now + interval '7 days'))
      from public.subscriptions
      where status not in ('expired', 'closed')
    ),

    'revenue', case when v_revenue then (
      select jsonb_build_object(
        'currency', 'INR',
        'mrr', round(coalesce(sum(a.monthly), 0), 2),
        'arr', round(coalesce(sum(a.monthly), 0) * 12, 2),
        'paying', count(*))
      from app_private.subscription_amounts() a
      where a.status in ('active', 'past_due', 'grace') and a.monthly > 0
    ) end,

    'growth', jsonb_build_object(
      'signups_7d', (select count(*) from public.tenants where created_at > v_now - interval '7 days'),
      'signups_30d', (select count(*) from public.tenants where created_at > v_now - interval '30 days'),
      'churned_30d', (select count(*) from app_private.subscription_amounts() a
                      where a.status in ('expired', 'closed') and a.monthly > 0
                        and a.status_changed_at > v_now - interval '30 days'),
      -- One point per day (UTC), oldest first, zeros included.
      'signups_daily', (
        select jsonb_agg(jsonb_build_object('date', d.day::date, 'count', coalesce(c.n, 0)) order by d.day)
        from generate_series(date_trunc('day', v_now) - interval '29 days', date_trunc('day', v_now), interval '1 day') d (day)
        left join (
          select date_trunc('day', created_at) as day, count(*) as n
          from public.tenants
          where created_at >= date_trunc('day', v_now) - interval '29 days'
          group by 1
        ) c on c.day = d.day
      )
    ),

    'billing', jsonb_build_object(
      'failed_payments_30d', (select count(*) from public.subscription_events e
                              where e.event_type = 'status_changed' and e.to_status = 'past_due'
                                and e.created_at > v_now - interval '30 days'),
      'open_tickets', (select count(*) from public.support_tickets t where t.status not in ('resolved', 'closed'))),

    'health', jsonb_build_object(
      'notifications_overdue', (select count(*) from public.notifications
                                where status = 'queued' and send_at < v_now - interval '5 minutes'),
      'notifications_dead_24h', (select count(*) from public.notifications
                                 where status = 'dead' and updated_at > v_now - interval '24 hours'),
      'outbox_pending', (select count(*) from public.outbox_events where status in ('pending', 'processing')),
      'outbox_dead', (select count(*) from public.outbox_events where status = 'dead')
    ),

    'recent_businesses', coalesce((
      select jsonb_agg(r order by r.created_at desc)
      from (
        select t.id, t.slug::text as slug, t.display_name, t.business_type, t.status, t.created_at,
               p.key as plan_key, s.status as subscription_status
        from public.tenants t
        left join lateral (
          select sub.plan_id, sub.status from public.subscriptions sub
          where sub.tenant_id = t.id
          order by sub.status in ('expired', 'closed'), sub.created_at desc
          limit 1
        ) s on true
        left join platform.plans p on p.id = s.plan_id
        order by t.created_at desc
        limit 8
      ) r
    ), '[]'::jsonb)
  );
end;
$$;
