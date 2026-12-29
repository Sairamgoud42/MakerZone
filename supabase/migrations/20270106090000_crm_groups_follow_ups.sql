-- Phase 11 · Task 11.5: customer groups (FR-CRM-05) and follow-ups with
-- reminders (FR-CRM-07), §24.5 `customer_groups`, `customer_group_members`,
-- `follow_ups`.
--
--   customer_groups         named lists of customers the team fills by hand
--   customer_group_members  who is in each
--   follow_ups              something to do about a customer: what, when, who
--
-- Permissions: crm.note.* ("CRM notes / tags / follow-ups", §15.2), checked in
-- the business (customers aren't per branch).
--   Groups: create a group or change who is in it with .create, rename with
--   .update, delete with .delete.
--   Follow-ups: add with .create. The person it's for and the one who added it
--   may change it with .create; anyone else's needs .update.
--
-- Reminder: an in-app notification (crm.follow_up_due) queued for the due time,
-- for the person it's assigned to. Queued again when the time, person or note
-- changes; cancelled when it is done or cancelled, when the customer is
-- deleted (their open follow-ups are cancelled too), or when the person leaves
-- or is suspended. A follow-up added with a past time has none.

-- ── Tables ─────────────────────────────────────────────────────────────────
create table public.customer_groups (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  name        extensions.citext not null,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete set null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users (id) on delete set null,

  constraint customer_groups_tenant_id_id_key unique (tenant_id, id),
  constraint customer_groups_name_key unique (tenant_id, name),
  constraint customer_groups_name_format check (
    char_length(name::text) between 1 and 60 and name::text = btrim(name::text) and name::text !~ '[[:cntrl:]]'
  )
);

create trigger set_updated_at before update on public.customer_groups
  for each row execute function app_private.set_updated_at();

comment on table public.customer_groups is
  'Lists of customers filled by hand (FR-CRM-05). Names are unique, whatever the case. Written only by its RPCs.';

create table public.customer_group_members (
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  group_id    uuid not null,
  customer_id uuid not null,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete set null,

  constraint customer_group_members_pkey primary key (tenant_id, group_id, customer_id),
  constraint customer_group_members_group_fkey foreign key (tenant_id, group_id)
    references public.customer_groups (tenant_id, id) on delete cascade,
  constraint customer_group_members_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete cascade
);

create index customer_group_members_customer_idx on public.customer_group_members (tenant_id, customer_id);

comment on table public.customer_group_members is 'Which customers are in which group (FR-CRM-05).';

create table public.follow_ups (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete restrict,
  customer_id     uuid not null,
  -- The team member who is to do it.
  assigned_to     uuid not null,
  due_at          timestamptz not null,
  note            text not null,
  -- open · done · cancelled
  status          text not null default 'open',
  closed_at       timestamptz,
  closed_by       uuid references auth.users (id) on delete set null,
  -- The queued or sent reminder; null when there is none.
  notification_id uuid,
  created_at      timestamptz not null default now(),
  created_by      uuid references auth.users (id) on delete set null,
  updated_at      timestamptz not null default now(),
  updated_by      uuid references auth.users (id) on delete set null,

  constraint follow_ups_tenant_id_id_key unique (tenant_id, id),
  constraint follow_ups_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete cascade,
  constraint follow_ups_assignee_fkey foreign key (tenant_id, assigned_to)
    references public.tenant_users (tenant_id, id) on delete restrict,
  constraint follow_ups_notification_fkey foreign key (tenant_id, notification_id)
    references public.notifications (tenant_id, id) on delete set null (notification_id),
  constraint follow_ups_note_length check (char_length(btrim(note)) between 1 and 500),
  constraint follow_ups_status_check check (status in ('open', 'done', 'cancelled')),
  constraint follow_ups_closed_has_time check ((status = 'open') = (closed_at is null))
);

create index follow_ups_open_idx on public.follow_ups (tenant_id, due_at) where status = 'open';
create index follow_ups_customer_idx on public.follow_ups (tenant_id, customer_id, due_at);
create index follow_ups_assignee_idx on public.follow_ups (tenant_id, assigned_to, due_at);
create index follow_ups_notification_idx on public.follow_ups (tenant_id, notification_id);

create trigger set_updated_at before update on public.follow_ups
  for each row execute function app_private.set_updated_at();

comment on table public.follow_ups is
  'Things to do about a customer, by whom and when, with an in-app reminder (FR-CRM-07). Written only by its RPCs.';

-- ── Access ─────────────────────────────────────────────────────────────────
alter table public.customer_groups enable row level security;
alter table public.customer_group_members enable row level security;
alter table public.follow_ups enable row level security;

revoke all on public.customer_groups, public.customer_group_members, public.follow_ups from anon, authenticated;
grant select on public.customer_groups, public.customer_group_members, public.follow_ups to authenticated;
grant select, insert, update, delete
  on public.customer_groups, public.customer_group_members, public.follow_ups to service_role;

create policy customer_groups_select_permitted on public.customer_groups
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('crm.note.view')));
create policy customer_group_members_select_permitted on public.customer_group_members
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('crm.note.view')));
create policy follow_ups_select_permitted on public.follow_ups
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('crm.note.view')));

-- ── Groups ─────────────────────────────────────────────────────────────────
-- A group's name: 1–60 characters, trimmed, inner spaces collapsed.
create or replace function app_private.group_name(p_name text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
begin
  if v_name = '' then
    raise exception 'name: name the group' using errcode = '22023';
  end if;
  if char_length(v_name) > 60 or v_name ~ '[[:cntrl:]]' then
    raise exception 'name: use up to 60 characters' using errcode = '22023';
  end if;
  return v_name;
end;
$$;

revoke all on function app_private.group_name(text) from public;

create or replace function public.create_customer_group(p_tenant_id uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_name text;
  v_id   uuid;
begin
  perform app_private.require_permission(p_tenant_id, 'crm.note.create');
  perform app_private.require_active_tenant(p_tenant_id);
  v_name := app_private.group_name(p_name);
  if (select count(*) from public.customer_groups where tenant_id = p_tenant_id) >= 200 then
    raise exception 'a business has at most 200 groups' using errcode = '22023';
  end if;
  insert into public.customer_groups (tenant_id, name, created_by, updated_by)
  values (p_tenant_id, v_name, v_user, v_user)
  returning id into v_id;
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'customer_group.created', 'customer_group',
    v_id::text, jsonb_build_object('name', v_name));
  return v_id;
end;
$$;

create or replace function public.rename_customer_group(p_tenant_id uuid, p_group_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_name   text;
  v_before text;
begin
  perform app_private.require_permission(p_tenant_id, 'crm.note.update');
  perform app_private.require_active_tenant(p_tenant_id);
  v_name := app_private.group_name(p_name);
  select name::text into v_before from public.customer_groups
  where tenant_id = p_tenant_id and id = p_group_id for update;
  if not found then
    raise exception 'group not found' using errcode = 'P0002';
  end if;
  if v_before = v_name then
    return;
  end if;
  update public.customer_groups set name = v_name, updated_by = v_user where id = p_group_id;
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'customer_group.renamed', 'customer_group',
    p_group_id::text, jsonb_build_object('before', v_before, 'after', v_name));
end;
$$;

-- The customers stay; only the list goes.
create or replace function public.delete_customer_group(p_tenant_id uuid, p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  perform app_private.require_permission(p_tenant_id, 'crm.note.delete');
  perform app_private.require_active_tenant(p_tenant_id);
  delete from public.customer_groups where tenant_id = p_tenant_id and id = p_group_id
  returning name::text into v_name;
  if not found then
    raise exception 'group not found' using errcode = 'P0002';
  end if;
  perform app_private.record_audit(p_tenant_id, 'user', (select auth.uid()), 'customer_group.deleted',
    'customer_group', p_group_id::text, jsonb_build_object('name', v_name));
end;
$$;

-- Puts p_add in the group and takes p_remove out: up to 500 customers in all.
-- Already in, or not in: nothing happens. Returns how many are in it now.
create or replace function public.change_customer_group_members(
  p_tenant_id uuid, p_group_id uuid, p_add uuid[] default '{}', p_remove uuid[] default '{}'
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_add     uuid[] := coalesce(p_add, '{}');
  v_remove  uuid[] := coalesce(p_remove, '{}');
  v_added   integer;
  v_removed integer;
begin
  perform app_private.require_permission(p_tenant_id, 'crm.note.create');
  perform app_private.require_active_tenant(p_tenant_id);
  if cardinality(v_add) + cardinality(v_remove) not between 1 and 500 then
    raise exception 'choose 1 to 500 customers' using errcode = '22023';
  end if;
  if v_add && v_remove then
    raise exception 'a customer can''t be both added and taken out' using errcode = '22023';
  end if;
  perform 1 from public.customer_groups where tenant_id = p_tenant_id and id = p_group_id for update;
  if not found then
    raise exception 'group not found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from unnest(v_add) a (id)
    where not exists (select 1 from public.customers c
                      where c.tenant_id = p_tenant_id and c.id = a.id and c.deleted_at is null)
  ) then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;

  insert into public.customer_group_members (tenant_id, group_id, customer_id, created_by)
  select distinct p_tenant_id, p_group_id, a.id, v_user from unnest(v_add) a (id)
  on conflict do nothing;
  get diagnostics v_added = row_count;
  delete from public.customer_group_members
  where tenant_id = p_tenant_id and group_id = p_group_id and customer_id = any (v_remove);
  get diagnostics v_removed = row_count;

  if v_added + v_removed > 0 then
    perform app_private.record_audit(p_tenant_id, 'user', v_user, 'customer_group.members_changed',
      'customer_group', p_group_id::text, jsonb_build_object('added', v_added, 'removed', v_removed));
  end if;
  return (select count(*)::integer from public.customer_group_members m
          where m.tenant_id = p_tenant_id and m.group_id = p_group_id);
end;
$$;

-- ── search_customers: in a group ───────────────────────────────────────────
-- As in 20261208110000_customer_crm, plus p_group_id (needs crm.note.view, as
-- p_tag_id does).
drop function public.search_customers(uuid, text, integer, integer, uuid);

create function public.search_customers(
  p_tenant_id uuid, p_query text default null, p_limit integer default 25, p_offset integer default 0,
  p_tag_id uuid default null, p_group_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q      text := nullif(btrim(p_query), '');
  v_like   text;
  v_digits text;
  v_limit  integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_tags   boolean;
  v_result jsonb;
begin
  perform app_private.require_permission(p_tenant_id, 'core.customer.view');
  v_tags := exists (
    select 1 from app_private.user_permission_keys((select auth.uid()), p_tenant_id) k where k = 'crm.note.view'
  );
  if (p_tag_id is not null or p_group_id is not null) and not v_tags then
    raise exception 'you are not allowed to do this (crm.note.view)' using errcode = '42501';
  end if;

  if v_q is not null then
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    v_digits := nullif(regexp_replace(v_q, '\D', '', 'g'), '');
    if char_length(coalesce(v_digits, '')) < 3 then
      v_digits := null;
    end if;
  end if;

  with matches as (
    select c.*,
           -- coalesce: a null here would sort first under "desc".
           coalesce(v_q is not null and (
              c.phone_e164 = '+' || v_digits
              or (char_length(v_digits) >= 10 and c.phone_e164 like '%' || v_digits)
              or c.email operator(extensions.=) v_q::extensions.citext
              or lower(c.code) = lower(v_q)), false) as exact,
           case when v_q is null then 0 else extensions.similarity(c.full_name, v_q) end as score
    from public.customers c
    where c.tenant_id = p_tenant_id
      and c.deleted_at is null
      and (
        v_q is null
        or c.full_name ilike v_like
        or c.email::text ilike v_like
        or c.code ilike replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
        or (v_digits is not null and c.phone_e164 like '%' || v_digits || '%')
      )
      and (p_tag_id is null or exists (
        select 1 from public.customer_tags ct
        where ct.tenant_id = p_tenant_id and ct.customer_id = c.id and ct.tag_id = p_tag_id))
      and (p_group_id is null or exists (
        select 1 from public.customer_group_members gm
        where gm.tenant_id = p_tenant_id and gm.customer_id = c.id and gm.group_id = p_group_id))
  )
  select jsonb_build_object(
    'total', (select count(*) from matches),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'code', p.code, 'full_name', p.full_name, 'phone_e164', p.phone_e164,
        'email', p.email::text, 'created_at', p.created_at)
        || case when v_tags then jsonb_build_object('tags', coalesce((
             select jsonb_agg(t.name::text order by t.name)
             from public.customer_tags ct join public.tags t on t.tenant_id = ct.tenant_id and t.id = ct.tag_id
             where ct.tenant_id = p_tenant_id and ct.customer_id = p.id), '[]'::jsonb))
           else '{}'::jsonb end
        order by p.ord)
      from (
        select m.*, row_number() over (
          order by m.exact desc, m.score desc,
                   case when v_q is null then m.created_at end desc nulls last,
                   m.full_name, m.id) as ord
        from matches m
        order by ord
        limit v_limit offset v_offset
      ) p), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

-- ── The reminder ───────────────────────────────────────────────────────────
-- Team members may turn it off, like the others.
create or replace function app_private.optional_notification_events()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['booking.online', 'crm.follow_up_due', 'invitation.accepted', 'subscription.payment_received',
               'usage.warning']
$$;

insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('crm.follow_up_due', 'in_app', 'en', 'Follow up with {{customer_name}}', '{{note}}');

-- Cancels a follow-up's reminder if it hasn't gone out yet.
create or replace function app_private.cancel_follow_up_reminder(p_tenant_id uuid, p_notification_id uuid, p_why text)
returns void
language sql
security definer
set search_path = ''
as $$
  with cancelled as (
    update public.notifications set status = 'cancelled', locked_until = null
    where tenant_id = p_tenant_id and id = p_notification_id and status = 'queued'
    returning tenant_id, id
  )
  insert into public.notification_logs (tenant_id, notification_id, status, detail)
  select tenant_id, id, 'cancelled', p_why from cancelled
$$;

revoke all on function app_private.cancel_follow_up_reminder(uuid, uuid, text) from public;

-- Replaces a follow-up's reminder with the one it should have now: at its due
-- time, while it is open, that is ahead and the person is an active member.
create or replace function app_private.sync_follow_up_reminder(p_tenant_id uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row  public.follow_ups;
  v_user uuid;
  v_new  uuid;
begin
  select * into v_row from public.follow_ups where tenant_id = p_tenant_id and id = p_id;
  perform app_private.cancel_follow_up_reminder(p_tenant_id, v_row.notification_id, 'the follow-up changed');
  if v_row.status = 'open' and v_row.due_at > now() then
    select tu.user_id into v_user from public.tenant_users tu
    where tu.tenant_id = p_tenant_id and tu.id = v_row.assigned_to and tu.status = 'active';
    if v_user is not null then
      v_new := app_private.enqueue_notification(p_tenant_id, 'crm.follow_up_due', 'in_app', v_user,
        p_payload => jsonb_build_object(
          'customer_name', (select c.full_name from public.customers c
                            where c.tenant_id = p_tenant_id and c.id = v_row.customer_id),
          'note', v_row.note, 'link', '/customers/' || v_row.customer_id),
        p_send_at => v_row.due_at);
    end if;
  end if;
  update public.follow_ups set notification_id = v_new where tenant_id = p_tenant_id and id = p_id;
end;
$$;

revoke all on function app_private.sync_follow_up_reminder(uuid, uuid) from public;

-- A deleted customer leaves their groups, and their open follow-ups are cancelled.
create or replace function app_private.tidy_crm_of_deleted_customer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.customer_group_members where tenant_id = new.tenant_id and customer_id = new.id;
  perform app_private.cancel_follow_up_reminder(f.tenant_id, f.notification_id, 'the customer was deleted')
  from public.follow_ups f
  where f.tenant_id = new.tenant_id and f.customer_id = new.id and f.status = 'open';
  update public.follow_ups
  set status = 'cancelled', closed_at = now(), closed_by = new.deleted_by, updated_by = new.deleted_by
  where tenant_id = new.tenant_id and customer_id = new.id and status = 'open';
  return null;
end;
$$;

revoke all on function app_private.tidy_crm_of_deleted_customer() from public;

create trigger tidy_crm after update of deleted_at on public.customers
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function app_private.tidy_crm_of_deleted_customer();

-- Someone who left, or is suspended, gets no more reminders; the follow-ups
-- stay for the team to reassign. Back again: the ones still ahead return.
create or replace function app_private.follow_up_reminders_follow_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.sync_follow_up_reminder(f.tenant_id, f.id)
  from public.follow_ups f
  where f.tenant_id = new.tenant_id and f.assigned_to = new.id and f.status = 'open' and f.due_at > now();
  return null;
end;
$$;

revoke all on function app_private.follow_up_reminders_follow_member() from public;

create trigger follow_up_reminders after update of status on public.tenant_users
  for each row when (old.status is distinct from new.status)
  execute function app_private.follow_up_reminders_follow_member();

-- ── Follow-ups ─────────────────────────────────────────────────────────────
-- Who a follow-up can be for: active members who may see them. By name.
create or replace function app_private.follow_up_assignees(p_tenant_id uuid)
returns table (id uuid, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select tu.id, coalesce(app_private.member_display_name(p_tenant_id, tu.user_id), 'Team member')
  from public.tenant_users tu
  where tu.tenant_id = p_tenant_id and tu.status = 'active'
    and exists (select 1 from app_private.user_permission_keys(tu.user_id, p_tenant_id) k where k = 'crm.note.view')
$$;

revoke all on function app_private.follow_up_assignees(uuid) from public;

create or replace function public.list_follow_up_assignees(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.require_permission(p_tenant_id, 'crm.note.view');
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name) order by lower(a.name), a.id), '[]')
          from app_private.follow_up_assignees(p_tenant_id) a);
end;
$$;

-- Applies note, due_at and assigned_to from json onto a row (keys present
-- only) and checks them: 22023 with a readable message.
create or replace function app_private.apply_follow_up_fields(p_row public.follow_ups, p_fields jsonb)
returns public.follow_ups
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row public.follow_ups := p_row;
begin
  if p_fields ? 'note' then
    if jsonb_typeof(p_fields -> 'note') not in ('string', 'null') then
      raise exception 'note: expected text' using errcode = '22023';
    end if;
    v_row.note := btrim(p_fields ->> 'note');
  end if;
  if coalesce(char_length(v_row.note), 0) not between 1 and 500 then
    raise exception 'note: say what to do, in up to 500 characters' using errcode = '22023';
  end if;

  if p_fields ? 'due_at' then
    begin
      v_row.due_at := (p_fields ->> 'due_at')::timestamptz;
    exception when invalid_datetime_format or datetime_field_overflow then
      v_row.due_at := null;
    end;
  end if;
  if v_row.due_at is null or v_row.due_at not between timestamptz '2020-01-01' and now() + interval '5 years' then
    raise exception 'due_at: choose a date and time within 5 years' using errcode = '22023';
  end if;

  if p_fields ? 'assigned_to' then
    v_row.assigned_to := app_private.json_uuid(p_fields -> 'assigned_to');
    if not exists (select 1 from app_private.follow_up_assignees(v_row.tenant_id) a where a.id = v_row.assigned_to) then
      raise exception 'assigned_to: choose someone on the team who can see follow-ups' using errcode = '22023';
    end if;
  end if;
  return v_row;
end;
$$;

revoke all on function app_private.apply_follow_up_fields(public.follow_ups, jsonb) from public;

-- p_data: { note, due_at, assigned_to? }; no assigned_to: the caller.
create or replace function public.create_follow_up(p_tenant_id uuid, p_customer_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row  public.follow_ups;
begin
  perform app_private.require_permission(p_tenant_id, 'crm.note.create');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.reject_unknown_keys(p_data, array['note', 'due_at', 'assigned_to']);
  -- Locked (share) until commit, so they can't be deleted while it is added.
  perform 1 from public.customers
  where tenant_id = p_tenant_id and id = p_customer_id and deleted_at is null for share;
  if not found then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  v_row.tenant_id := p_tenant_id;
  select tu.id into v_row.assigned_to from public.tenant_users tu
  where tu.tenant_id = p_tenant_id and tu.user_id = v_user and tu.status = 'active';
  v_row := app_private.apply_follow_up_fields(v_row,
    case when jsonb_typeof(p_data -> 'assigned_to') = 'null' then p_data - 'assigned_to' else p_data end);

  insert into public.follow_ups (tenant_id, customer_id, assigned_to, due_at, note, created_by, updated_by)
  values (p_tenant_id, p_customer_id, v_row.assigned_to, v_row.due_at, v_row.note, v_user, v_user)
  returning * into v_row;
  perform app_private.sync_follow_up_reminder(p_tenant_id, v_row.id);

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'follow_up.created', 'follow_up', v_row.id::text,
    jsonb_build_object('customer_id', p_customer_id, 'assigned_to', v_row.assigned_to, 'due_at', v_row.due_at));
  return v_row.id;
end;
$$;

-- p_changes: any of note, due_at, assigned_to, status (open, done,
-- cancelled). A closed one is opened again before anything else in it changes.
create or replace function public.update_follow_up(p_tenant_id uuid, p_follow_up_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.follow_ups;
  v_after  public.follow_ups;
begin
  perform app_private.require_permission(p_tenant_id, 'crm.note.view');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array['note', 'due_at', 'assigned_to', 'status']);
  select * into v_before from public.follow_ups
  where tenant_id = p_tenant_id and id = p_follow_up_id for update;
  if not found then
    raise exception 'follow-up not found' using errcode = 'P0002';
  end if;
  perform app_private.require_permission(p_tenant_id,
    case when v_before.created_by is not distinct from v_user
           or exists (select 1 from public.tenant_users tu
                      where tu.tenant_id = p_tenant_id and tu.id = v_before.assigned_to and tu.user_id = v_user)
         then 'crm.note.create' else 'crm.note.update' end);

  v_after := v_before;
  if p_changes ? 'status' then
    v_after.status := p_changes ->> 'status';
    if v_after.status is null or v_after.status not in ('open', 'done', 'cancelled') then
      raise exception 'status: choose open, done or cancelled' using errcode = '22023';
    end if;
  end if;
  if v_after.status <> 'open' and p_changes ?| array['note', 'due_at', 'assigned_to'] then
    raise exception 'open the follow-up again to change it' using errcode = '22023';
  end if;
  if v_after.status = 'open' and v_before.status <> 'open' and not exists (
    select 1 from public.customers
    where tenant_id = p_tenant_id and id = v_before.customer_id and deleted_at is null
  ) then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  if p_changes ?| array['note', 'due_at', 'assigned_to'] then
    v_after := app_private.apply_follow_up_fields(v_after, p_changes);
  end if;
  if v_after is not distinct from v_before then
    return;
  end if;

  update public.follow_ups
  set note = v_after.note, due_at = v_after.due_at, assigned_to = v_after.assigned_to, status = v_after.status,
      closed_at = case when v_after.status = 'open' then null
                       when v_before.status = v_after.status then closed_at else now() end,
      closed_by = case when v_after.status = 'open' then null
                       when v_before.status = v_after.status then closed_by else v_user end,
      updated_by = v_user
  where id = p_follow_up_id;
  perform app_private.sync_follow_up_reminder(p_tenant_id, p_follow_up_id);

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'follow_up.updated', 'follow_up',
    p_follow_up_id::text, jsonb_build_object(
      'customer_id', v_before.customer_id,
      'before', jsonb_build_object('status', v_before.status, 'due_at', v_before.due_at, 'assigned_to', v_before.assigned_to),
      'after', jsonb_build_object('status', v_after.status, 'due_at', v_after.due_at, 'assigned_to', v_after.assigned_to),
      'note_changed', v_after.note <> v_before.note));
end;
$$;

-- { items: [{ id, customer_id, customer_name, customer_phone, assigned_to,
--   assignee_name, due_at, note, status, closed_at, may_change }], total,
--   overdue }. p_open: the open ones, soonest first, or the closed ones, last
-- closed first. overdue counts the open ones past due for the same customer
-- and person. Deleted customers' are left out.
create or replace function public.list_follow_ups(
  p_tenant_id uuid, p_open boolean default true, p_customer_id uuid default null, p_assigned_to uuid default null,
  p_limit integer default 25, p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_create boolean;
  v_update boolean;
  v_result jsonb;
begin
  perform app_private.require_permission(p_tenant_id, 'crm.note.view');
  select coalesce(bool_or(k = 'crm.note.create'), false), coalesce(bool_or(k = 'crm.note.update'), false)
  into v_create, v_update
  from app_private.user_permission_keys(v_user, p_tenant_id) k;

  with matches as (
    select f.*, c.full_name, c.phone_e164, tu.user_id as assignee_user
    from public.follow_ups f
    join public.customers c on c.tenant_id = f.tenant_id and c.id = f.customer_id and c.deleted_at is null
    join public.tenant_users tu on tu.tenant_id = f.tenant_id and tu.id = f.assigned_to
    where f.tenant_id = p_tenant_id
      and (p_customer_id is null or f.customer_id = p_customer_id)
      and (p_assigned_to is null or f.assigned_to = p_assigned_to)
  ),
  shown as (
    select m.* from matches m where (m.status = 'open') = coalesce(p_open, true)
  ),
  page as (
    select s.*, row_number() over (
      order by case when s.status = 'open' then s.due_at end, s.closed_at desc, s.id) as ord
    from shown s
    order by ord
    limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from shown),
    'overdue', (select count(*) from matches m where m.status = 'open' and m.due_at < now()),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'customer_id', p.customer_id, 'customer_name', p.full_name, 'customer_phone', p.phone_e164,
        'assigned_to', p.assigned_to,
        'assignee_name', coalesce(app_private.member_display_name(p_tenant_id, p.assignee_user), 'Team member'),
        'due_at', p.due_at, 'note', p.note, 'status', p.status, 'closed_at', p.closed_at,
        'may_change', v_update or (v_create and (p.assignee_user = v_user or coalesce(p.created_by = v_user, false)))
      ) order by p.ord)
      from page p), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.create_customer_group(uuid, text) from public, anon;
revoke all on function public.rename_customer_group(uuid, uuid, text) from public, anon;
revoke all on function public.delete_customer_group(uuid, uuid) from public, anon;
revoke all on function public.change_customer_group_members(uuid, uuid, uuid[], uuid[]) from public, anon;
revoke all on function public.search_customers(uuid, text, integer, integer, uuid, uuid) from public, anon;
revoke all on function public.list_follow_up_assignees(uuid) from public, anon;
revoke all on function public.create_follow_up(uuid, uuid, jsonb) from public, anon;
revoke all on function public.update_follow_up(uuid, uuid, jsonb) from public, anon;
revoke all on function public.list_follow_ups(uuid, boolean, uuid, uuid, integer, integer) from public, anon;
grant execute on function public.create_customer_group(uuid, text) to authenticated;
grant execute on function public.rename_customer_group(uuid, uuid, text) to authenticated;
grant execute on function public.delete_customer_group(uuid, uuid) to authenticated;
grant execute on function public.change_customer_group_members(uuid, uuid, uuid[], uuid[]) to authenticated;
grant execute on function public.search_customers(uuid, text, integer, integer, uuid, uuid) to authenticated;
grant execute on function public.list_follow_up_assignees(uuid) to authenticated;
grant execute on function public.create_follow_up(uuid, uuid, jsonb) to authenticated;
grant execute on function public.update_follow_up(uuid, uuid, jsonb) to authenticated;
grant execute on function public.list_follow_ups(uuid, boolean, uuid, uuid, integer, integer) to authenticated;
