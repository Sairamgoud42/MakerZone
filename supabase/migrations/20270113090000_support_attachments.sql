-- Phase 12 · Task 12.2: support ticket attachments (§8.D: "attachments
-- (signed URLs)").
--
-- A screenshot or a PDF on a support ticket, from the business or from
-- platform support. Like other uploads (Task 6.11), in three steps:
--
--   1. prepare_support_attachment() / admin_prepare_support_attachment()
--      check who may add one, the ticket (not closed, at most 20 files), the
--      type and the size, and pick the path:
--      {tenant}/support/{ticket}/{uuid}.{ext} in the private tenant-files bucket.
--   2. The server signs an upload URL for exactly that path; the bytes go
--      straight to Storage.
--   3. The server checks the first bytes (MIME sniffing), then
--      add_support_attachment() / admin_add_support_attachment() record it
--      from the type and size Storage saw (not what the caller claims).
--
-- Downloads go through 5-minute signed URLs the server makes after
-- support_attachment_file() / admin_support_attachment_file() said who may
-- see it: the business sees the files of the tickets it sees, never
-- support's internal ones; platform support (with MFA) sees all.
--
-- support_ticket_attachments is service-only and kept apart from
-- public.files: a ticket's files belong to the conversation with MakerZone,
-- so they don't count towards the business's file storage (a business whose
-- storage is full may need help most). Members can't reach the support
-- folder with their own session (storage policies allow only branding).
--
-- support_ticket_detail() now lists the attachments. Error codes: 22023
-- invalid input · P0002 not found · MZ031 the ticket is closed · 42501 not
-- allowed.

create table public.support_ticket_attachments (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id) on delete restrict,
  ticket_id     uuid not null,
  path          text not null,
  original_name text,
  mime          text not null,
  size_bytes    bigint not null,
  -- member (of the business) · support (a platform admin)
  author_type   text not null,
  author_id     uuid references auth.users (id) on delete set null,
  is_internal   boolean not null default false,
  created_at    timestamptz not null default clock_timestamp(),

  constraint support_ticket_attachments_tenant_id_id_key unique (tenant_id, id),
  constraint support_ticket_attachments_path_key unique (path),
  constraint support_ticket_attachments_ticket_fkey foreign key (tenant_id, ticket_id)
    references public.support_tickets (tenant_id, id) on delete cascade,
  constraint support_ticket_attachments_author_type check (author_type in ('member', 'support')),
  constraint support_ticket_attachments_internal check (not is_internal or author_type = 'support'),
  constraint support_ticket_attachments_mime check (
    mime in ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')),
  constraint support_ticket_attachments_size check (size_bytes between 1 and 10485760),
  constraint support_ticket_attachments_name check (
    original_name is null or char_length(original_name) between 1 and 200)
);

create index support_ticket_attachments_ticket_idx
  on public.support_ticket_attachments (tenant_id, ticket_id, created_at);

comment on table public.support_ticket_attachments is
  'Files on a support ticket, in tenant-files under {tenant}/support/{ticket}/ (Task 12.2). Through the support functions only.';

alter table public.support_ticket_attachments enable row level security;
revoke all on public.support_ticket_attachments from authenticated, anon;
grant select, insert, update, delete on public.support_ticket_attachments to service_role;

-- ── Helpers ────────────────────────────────────────────────────────────────
-- What may be attached: PDF, PNG, JPEG or WebP, up to 10 MB, 20 a ticket.
create or replace function app_private.support_attachment_check(
  p_ticket public.support_tickets, p_mime text, p_size bigint)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_ticket.status = 'closed' then
    raise exception 'this ticket is closed; open a new one' using errcode = 'MZ031';
  end if;
  if (select count(*) from public.support_ticket_attachments a
      where a.tenant_id = p_ticket.tenant_id and a.ticket_id = p_ticket.id) >= 20 then
    raise exception 'file: a ticket takes at most 20 files' using errcode = '22023';
  end if;
  if p_mime is null or p_mime not in ('application/pdf', 'image/png', 'image/jpeg', 'image/webp') then
    raise exception 'file: use a PDF, PNG, JPEG or WebP file' using errcode = '22023';
  end if;
  if p_size is null or p_size <= 0 then
    raise exception 'file: the file is empty' using errcode = '22023';
  end if;
  if p_size > 10485760 then
    raise exception 'file: the file must be at most 10 MB' using errcode = '22023';
  end if;
end;
$$;

-- p_data: { mime, size } → { path, max_bytes }.
create or replace function app_private.prepare_support_attachment(p_ticket public.support_tickets, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mime text;
  v_size bigint;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_data, array['mime', 'size']);
  v_mime := lower(btrim(p_data ->> 'mime'));
  begin
    v_size := (p_data ->> 'size')::bigint;
  exception when others then
    v_size := null;
  end;
  perform app_private.support_attachment_check(p_ticket, v_mime, v_size);
  return jsonb_build_object(
    'path', p_ticket.tenant_id::text || '/support/' || p_ticket.id::text || '/' || gen_random_uuid()::text
            || '.' || app_private.file_ext_for_mime(v_mime),
    'max_bytes', 10485760);
end;
$$;

-- p_data: { path, name } (and internal, for support). Records the uploaded
-- object from what Storage saw; the same path twice gives the same id.
create or replace function app_private.add_support_attachment(
  p_ticket public.support_tickets, p_author_type text, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_path     text;
  v_name     text;
  v_mime     text;
  v_size     bigint;
  v_internal boolean := false;
  v_existing public.support_ticket_attachments;
  v_id       uuid;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  if p_author_type = 'support' then
    perform app_private.reject_unknown_keys(p_data, array['path', 'name', 'internal']);
    if p_data ? 'internal' and jsonb_typeof(p_data -> 'internal') <> 'boolean' then
      raise exception 'internal: expected true or false' using errcode = '22023';
    end if;
    v_internal := coalesce((p_data ->> 'internal')::boolean, false);
  else
    perform app_private.reject_unknown_keys(p_data, array['path', 'name']);
  end if;

  v_path := p_data ->> 'path';
  if v_path is null
     or v_path !~ ('^' || p_ticket.tenant_id::text || '/support/' || p_ticket.id::text
                   || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|png|jpg|webp)$') then
    raise exception 'path: upload the file to the path you were given' using errcode = '22023';
  end if;
  select * into v_existing from public.support_ticket_attachments where path = v_path;
  if found then
    return v_existing.id;
  end if;

  select lower(split_part(o.metadata ->> 'mimetype', ';', 1)), (o.metadata ->> 'size')::bigint
    into v_mime, v_size
  from storage.objects o
  where o.bucket_id = 'tenant-files' and o.name = v_path;
  if not found then
    raise exception 'the uploaded file was not found' using errcode = 'P0002';
  end if;
  perform app_private.support_attachment_check(p_ticket, v_mime, v_size);
  if app_private.file_ext_for_mime(v_mime) <> substring(v_path from '\.([a-z]+)$') then
    raise exception 'file: use a PDF, PNG, JPEG or WebP file' using errcode = '22023';
  end if;

  -- The name as shown: no folders, no control characters, at most 200 characters.
  v_name := left(btrim(regexp_replace(regexp_replace(coalesce(p_data ->> 'name', ''), '^.*[\\/]', ''),
                                      '[[:cntrl:]]', '', 'g')), 200);

  insert into public.support_ticket_attachments
    (tenant_id, ticket_id, path, original_name, mime, size_bytes, author_type, author_id, is_internal)
  values (p_ticket.tenant_id, p_ticket.id, v_path, nullif(v_name, ''), v_mime, v_size,
          p_author_type, v_user, v_internal)
  returning id into v_id;
  update public.support_tickets set last_activity_at = now() where id = p_ticket.id;
  perform app_private.record_audit(p_ticket.tenant_id,
    case when p_author_type = 'support' then 'platform_admin' else 'user' end, v_user,
    'support.attachment_added', 'support_ticket', p_ticket.id::text,
    jsonb_build_object('attachment_id', v_id, 'name', nullif(v_name, ''), 'mime', v_mime,
                       'size_bytes', v_size, 'internal', v_internal));
  return v_id;
end;
$$;

revoke all on function app_private.support_attachment_check(public.support_tickets, text, bigint) from public;
revoke all on function app_private.prepare_support_attachment(public.support_tickets, jsonb) from public;
revoke all on function app_private.add_support_attachment(public.support_tickets, text, jsonb) from public;

-- ── The ticket, with its files ─────────────────────────────────────────────
-- As in 20270112090000, plus attachments (the business never gets support's
-- internal ones).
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
    'attachments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'name', coalesce(a.original_name, 'file.' || app_private.file_ext_for_mime(a.mime)),
        'mime', a.mime,
        'size_bytes', a.size_bytes,
        'author_type', a.author_type,
        'author_name', case when a.author_type = 'support' and not p_support then 'MakerZone support'
                            else app_private.support_person(a.author_id) end,
        'is_internal', a.is_internal,
        'created_at', a.created_at
      ) order by a.created_at, a.id)
      from public.support_ticket_attachments a
      where a.tenant_id = p_ticket.tenant_id and a.ticket_id = p_ticket.id and (p_support or not a.is_internal)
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

-- ── For the business ───────────────────────────────────────────────────────
-- Needs support.ticket.create, on a ticket the caller sees (their own, or
-- any of the business's with support.ticket.update).
create or replace function public.prepare_support_attachment(p_tenant_id uuid, p_ticket_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'support.ticket.create');
  return app_private.prepare_support_attachment(
    app_private.member_support_ticket(p_tenant_id, p_ticket_id, false), p_data);
end;
$$;

create or replace function public.add_support_attachment(p_tenant_id uuid, p_ticket_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'support.ticket.create');
  return app_private.add_support_attachment(
    app_private.member_support_ticket(p_tenant_id, p_ticket_id, true), 'member', p_data);
end;
$$;

-- { path, name, mime } of a file the caller may see, for a signed link.
create or replace function public.support_attachment_file(
  p_tenant_id uuid,
  p_ticket_id uuid,
  p_attachment_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_file public.support_ticket_attachments;
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_file from public.support_ticket_attachments
  where tenant_id = p_tenant_id and ticket_id = p_ticket_id and id = p_attachment_id and not is_internal;
  if not found then
    raise exception 'file not found' using errcode = 'P0002';
  end if;
  -- Raises P0002 unless the caller sees the ticket.
  perform app_private.member_support_ticket(p_tenant_id, v_file.ticket_id, false);
  return jsonb_build_object('path', v_file.path, 'mime', v_file.mime,
    'name', coalesce(v_file.original_name, 'file.' || app_private.file_ext_for_mime(v_file.mime)));
end;
$$;

-- ── For platform support ───────────────────────────────────────────────────
create or replace function public.admin_prepare_support_attachment(p_ticket_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app_private.prepare_support_attachment(app_private.admin_support_ticket_row(p_ticket_id, false), p_data);
end;
$$;

-- p_data: { path, name, internal? }: internal files are for support only.
create or replace function public.admin_add_support_attachment(p_ticket_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app_private.add_support_attachment(app_private.admin_support_ticket_row(p_ticket_id, true), 'support', p_data);
end;
$$;

create or replace function public.admin_support_attachment_file(p_ticket_id uuid, p_attachment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_file public.support_ticket_attachments;
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  select * into v_file from public.support_ticket_attachments
  where ticket_id = p_ticket_id and id = p_attachment_id;
  if not found then
    raise exception 'file not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('path', v_file.path, 'mime', v_file.mime,
    'name', coalesce(v_file.original_name, 'file.' || app_private.file_ext_for_mime(v_file.mime)));
end;
$$;

revoke all on function public.prepare_support_attachment(uuid, uuid, jsonb) from public, anon;
revoke all on function public.add_support_attachment(uuid, uuid, jsonb) from public, anon;
revoke all on function public.support_attachment_file(uuid, uuid, uuid) from public, anon;
revoke all on function public.admin_prepare_support_attachment(uuid, jsonb) from public, anon;
revoke all on function public.admin_add_support_attachment(uuid, jsonb) from public, anon;
revoke all on function public.admin_support_attachment_file(uuid, uuid) from public, anon;
grant execute on function public.prepare_support_attachment(uuid, uuid, jsonb) to authenticated;
grant execute on function public.add_support_attachment(uuid, uuid, jsonb) to authenticated;
grant execute on function public.support_attachment_file(uuid, uuid, uuid) to authenticated;
grant execute on function public.admin_prepare_support_attachment(uuid, jsonb) to authenticated;
grant execute on function public.admin_add_support_attachment(uuid, jsonb) to authenticated;
grant execute on function public.admin_support_attachment_file(uuid, uuid) to authenticated;
