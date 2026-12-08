-- Task 8.1: the customer profile's CRM side (FR-CRM-02 – FR-CRM-04): notes,
-- tags and history. The profile fields themselves (FR-CRM-01) are on
-- customers already (6.1).
--
--   Notes (customer_notes): what the team should know about a customer,
--   pinned ones first. crm.note.view reads them; create_customer_note,
--   update_customer_note (edit, pin) and delete_customer_note (soft) need
--   crm.note.create / update / delete, and are audited without the text.
--
--   Tags (tags, customer_tags): the business's labels and who carries them.
--   set_customer_tags gives a customer exactly the tags named, adding new
--   names to the list (crm.note.create, like a note). rename_tag and
--   delete_tag (crm.note.update / delete) change the label for everyone.
--   search_customers now filters by a tag and lists each customer's tags.
--
--   History: customer_summary and customer_timeline read the customer's
--   appointments and invoices in the branches where the caller may see them
--   (appointments.appointment.view, core.invoice.view: as RLS does), and
--   when the customer was added.

-- ── Notes ──────────────────────────────────────────────────────────────────
create table public.customer_notes (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  customer_id uuid not null,
  body        text not null,
  is_pinned   boolean not null default false,
  -- Who wrote it, named as they were then.
  author_name text,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete set null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users (id) on delete set null,
  deleted_at  timestamptz,
  deleted_by  uuid references auth.users (id) on delete set null,

  constraint customer_notes_tenant_id_id_key unique (tenant_id, id),
  constraint customer_notes_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete cascade,
  constraint customer_notes_body_length check (char_length(btrim(body)) between 1 and 2000)
);

comment on table public.customer_notes is
  'Notes about a customer (FR-CRM-02), pinned first. Soft delete; written only by the functions.';

create index customer_notes_customer_idx on public.customer_notes (tenant_id, customer_id, created_at desc);

create trigger customer_notes_set_updated_at before update on public.customer_notes
  for each row execute function app_private.set_updated_at();

-- ── Tags ───────────────────────────────────────────────────────────────────
create table public.tags (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants (id) on delete restrict,
  name       extensions.citext not null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,

  constraint tags_tenant_id_id_key unique (tenant_id, id),
  constraint tags_name_key unique (tenant_id, name),
  constraint tags_name_format check (
    char_length(name::text) between 1 and 40 and name::text = btrim(name::text) and name::text !~ '[[:cntrl:],]'
  )
);

comment on table public.tags is 'A business''s customer tags (FR-CRM-03). Names are unique, whatever the case.';

create trigger tags_set_updated_at before update on public.tags
  for each row execute function app_private.set_updated_at();

create table public.customer_tags (
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  customer_id uuid not null,
  tag_id      uuid not null,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete set null,

  constraint customer_tags_pkey primary key (tenant_id, customer_id, tag_id),
  constraint customer_tags_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete cascade,
  constraint customer_tags_tag_fkey foreign key (tenant_id, tag_id)
    references public.tags (tenant_id, id) on delete cascade
);

comment on table public.customer_tags is 'Which customers carry which tag (FR-CRM-03).';

-- Customers with a tag (the list's filter).
create index customer_tags_tag_idx on public.customer_tags (tenant_id, tag_id);

-- ── Access ─────────────────────────────────────────────────────────────────
-- Read with crm.note.view in the business (customers aren't per branch);
-- written only by the functions below.
alter table public.customer_notes enable row level security;
alter table public.tags enable row level security;
alter table public.customer_tags enable row level security;

revoke all on public.customer_notes, public.tags, public.customer_tags from authenticated, anon;
grant select on public.customer_notes, public.tags, public.customer_tags to authenticated;
grant select, insert, update, delete on public.customer_notes, public.tags, public.customer_tags to service_role;

create policy customer_notes_select_permitted on public.customer_notes
  for select to authenticated
  using (deleted_at is null and tenant_id in (select app_private.tenant_ids_with_permission('crm.note.view')));
create policy tags_select_permitted on public.tags
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('crm.note.view')));
create policy customer_tags_select_permitted on public.customer_tags
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('crm.note.view')));

-- ── Note functions ─────────────────────────────────────────────────────────
-- A note's text: 1–2000 characters, trimmed.
create or replace function app_private.note_body(p_value jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_body text;
begin
  if p_value is null or jsonb_typeof(p_value) <> 'string' or btrim(p_value #>> '{}') = '' then
    raise exception 'body: write the note' using errcode = '22023';
  end if;
  v_body := btrim(p_value #>> '{}');
  if char_length(v_body) > 2000 then
    raise exception 'body: at most 2000 characters' using errcode = '22023';
  end if;
  return v_body;
end;
$$;

revoke all on function app_private.note_body(jsonb) from public;

-- p_note: { body, is_pinned? }. Returns the note's id.
create or replace function public.create_customer_note(p_tenant_id uuid, p_customer_id uuid, p_note jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_body   text;
  v_pinned boolean := false;
  v_id     uuid;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'crm.note.create');
  perform app_private.require_active_tenant(p_tenant_id);
  if p_note is null or jsonb_typeof(p_note) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_note, array['body', 'is_pinned']);
  if not exists (
    select 1 from public.customers where tenant_id = p_tenant_id and id = p_customer_id and deleted_at is null
  ) then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  v_body := app_private.note_body(p_note -> 'body');
  if p_note ? 'is_pinned' then
    if jsonb_typeof(p_note -> 'is_pinned') <> 'boolean' then
      raise exception 'is_pinned: expected true or false' using errcode = '22023';
    end if;
    v_pinned := (p_note ->> 'is_pinned')::boolean;
  end if;

  insert into public.customer_notes (tenant_id, customer_id, body, is_pinned, author_name, created_by, updated_by)
  values (p_tenant_id, p_customer_id, v_body, v_pinned, app_private.member_display_name(p_tenant_id, v_user),
          v_user, v_user)
  returning id into v_id;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'customer.note_added', 'customer',
    p_customer_id::text, jsonb_build_object('note_id', v_id, 'pinned', v_pinned));
  return v_id;
end;
$$;

-- p_changes: { body?, is_pinned? }. Editing the text needs crm.note.update;
-- so does pinning.
create or replace function public.update_customer_note(p_tenant_id uuid, p_customer_id uuid, p_note_id uuid,
                                                       p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_note   public.customer_notes;
  v_body   text;
  v_pinned boolean;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'crm.note.update');
  perform app_private.require_active_tenant(p_tenant_id);
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_changes, array['body', 'is_pinned']);
  select * into v_note from public.customer_notes
  where tenant_id = p_tenant_id and customer_id = p_customer_id and id = p_note_id and deleted_at is null
  for update;
  if not found then
    raise exception 'note not found' using errcode = 'P0002';
  end if;
  if p_changes ? 'body' then
    v_body := app_private.note_body(p_changes -> 'body');
  end if;
  if p_changes ? 'is_pinned' then
    if jsonb_typeof(p_changes -> 'is_pinned') <> 'boolean' then
      raise exception 'is_pinned: expected true or false' using errcode = '22023';
    end if;
    v_pinned := (p_changes ->> 'is_pinned')::boolean;
  end if;
  if coalesce(v_body, v_note.body) = v_note.body and coalesce(v_pinned, v_note.is_pinned) = v_note.is_pinned then
    return;
  end if;

  update public.customer_notes
  set body = coalesce(v_body, body), is_pinned = coalesce(v_pinned, is_pinned), updated_by = v_user
  where id = v_note.id;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'customer.note_changed', 'customer',
    p_customer_id::text,
    jsonb_build_object('note_id', v_note.id, 'edited', coalesce(v_body, v_note.body) <> v_note.body,
                       'pinned', coalesce(v_pinned, v_note.is_pinned)));
end;
$$;

create or replace function public.delete_customer_note(p_tenant_id uuid, p_customer_id uuid, p_note_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'crm.note.delete');
  perform app_private.require_active_tenant(p_tenant_id);
  update public.customer_notes set deleted_at = now(), deleted_by = v_user, updated_by = v_user
  where tenant_id = p_tenant_id and customer_id = p_customer_id and id = p_note_id and deleted_at is null;
  if not found then
    raise exception 'note not found' using errcode = 'P0002';
  end if;
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'customer.note_removed', 'customer',
    p_customer_id::text, jsonb_build_object('note_id', p_note_id));
end;
$$;

-- ── Tag functions ──────────────────────────────────────────────────────────
-- A tag's name: 1–40 characters, trimmed, no commas.
create or replace function app_private.tag_name(p_value jsonb, p_label text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_name text;
begin
  if p_value is null or jsonb_typeof(p_value) <> 'string' or btrim(p_value #>> '{}') = '' then
    raise exception '%: name the tag', p_label using errcode = '22023';
  end if;
  v_name := regexp_replace(btrim(p_value #>> '{}'), '\s+', ' ', 'g');
  if char_length(v_name) > 40 then
    raise exception '%: at most 40 characters', p_label using errcode = '22023';
  end if;
  if v_name ~ '[[:cntrl:],]' then
    raise exception '%: no commas', p_label using errcode = '22023';
  end if;
  return v_name;
end;
$$;

revoke all on function app_private.tag_name(jsonb, text) from public;

-- p_tags: the names of the tags the customer should have (at most 20; the
-- same name twice, whatever the case, counts once). Names not in the list yet
-- are added to it (at most 200 tags per business).
create or replace function public.set_customer_tags(p_tenant_id uuid, p_customer_id uuid, p_tags jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_names   text[] := '{}';
  v_item    jsonb;
  v_name    text;
  v_ord     bigint;
  v_ids     uuid[] := '{}';
  v_id      uuid;
  v_added   text[];
  v_removed text[];
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'crm.note.create');
  perform app_private.require_active_tenant(p_tenant_id);
  if p_tags is null or jsonb_typeof(p_tags) <> 'array' then
    raise exception 'tags: expected a list of names' using errcode = '22023';
  end if;
  if jsonb_array_length(p_tags) > 20 then
    raise exception 'tags: at most 20 per customer' using errcode = '22023';
  end if;
  perform 1 from public.customers
  where tenant_id = p_tenant_id and id = p_customer_id and deleted_at is null
  for update;
  if not found then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;

  for v_item, v_ord in select t.e, t.o from jsonb_array_elements(p_tags) with ordinality as t (e, o) loop
    v_name := app_private.tag_name(v_item, 'tag ' || v_ord);
    if lower(v_name) <> all (select lower(n) from unnest(v_names) n) then
      v_names := v_names || v_name;
    end if;
  end loop;

  -- One at a time per business, so two new names alike make one tag.
  perform pg_advisory_xact_lock(hashtextextended('tags:' || p_tenant_id::text, 0));
  foreach v_name in array v_names loop
    -- citext's own "=": with search_path '' a bare "=" is text's, which minds case.
    select id into v_id from public.tags
    where tenant_id = p_tenant_id and name operator(extensions.=) v_name::extensions.citext;
    if not found then
      if (select count(*) from public.tags where tenant_id = p_tenant_id) >= 200 then
        raise exception 'a business can have at most 200 tags; delete some first' using errcode = '22023';
      end if;
      insert into public.tags (tenant_id, name, created_by, updated_by)
      values (p_tenant_id, v_name, v_user, v_user)
      returning id into v_id;
    end if;
    v_ids := v_ids || v_id;
  end loop;

  with gone as (
    delete from public.customer_tags ct
    where ct.tenant_id = p_tenant_id and ct.customer_id = p_customer_id and ct.tag_id <> all (v_ids)
    returning ct.tag_id
  )
  select array_agg(t.name::text order by t.name) into v_removed
  from gone g join public.tags t on t.tenant_id = p_tenant_id and t.id = g.tag_id;

  with put as (
    insert into public.customer_tags (tenant_id, customer_id, tag_id, created_by)
    select p_tenant_id, p_customer_id, i, v_user from unnest(v_ids) i
    on conflict do nothing
    returning tag_id
  )
  select array_agg(t.name::text order by t.name) into v_added
  from put p join public.tags t on t.tenant_id = p_tenant_id and t.id = p.tag_id;

  if v_added is not null or v_removed is not null then
    perform app_private.record_audit(p_tenant_id, 'user', v_user, 'customer.tags_changed', 'customer',
      p_customer_id::text,
      jsonb_build_object('added', coalesce(to_jsonb(v_added), '[]'), 'removed', coalesce(to_jsonb(v_removed), '[]')));
  end if;
end;
$$;

create or replace function public.rename_tag(p_tenant_id uuid, p_tag_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_tag  public.tags;
  v_name text;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'crm.note.update');
  perform app_private.require_active_tenant(p_tenant_id);
  select * into v_tag from public.tags where tenant_id = p_tenant_id and id = p_tag_id for update;
  if not found then
    raise exception 'tag not found' using errcode = 'P0002';
  end if;
  v_name := app_private.tag_name(to_jsonb(p_name), 'name');
  if v_name = v_tag.name::text then
    return;
  end if;
  update public.tags set name = v_name, updated_by = v_user where id = v_tag.id;
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'tag.renamed', 'tag', v_tag.id::text,
    jsonb_build_object('from', v_tag.name::text, 'to', v_name));
end;
$$;

-- Takes the tag off every customer and out of the list.
create or replace function public.delete_tag(p_tenant_id uuid, p_tag_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := (select auth.uid());
  v_tag       public.tags;
  v_customers bigint;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'crm.note.delete');
  perform app_private.require_active_tenant(p_tenant_id);
  select * into v_tag from public.tags where tenant_id = p_tenant_id and id = p_tag_id for update;
  if not found then
    raise exception 'tag not found' using errcode = 'P0002';
  end if;
  select count(*) into v_customers from public.customer_tags where tenant_id = p_tenant_id and tag_id = v_tag.id;
  delete from public.tags where id = v_tag.id;
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'tag.deleted', 'tag', v_tag.id::text,
    jsonb_build_object('name', v_tag.name::text, 'customers', v_customers));
end;
$$;

-- ── search_customers: a tag filter, and each customer's tags ───────────────
-- { items: [{ id, code, full_name, phone_e164, email, created_at, tags? }], total }
-- As before (6.1), plus: p_tag_id keeps the customers with that tag, and
-- each item has its tags' names when the caller may see tags (crm.note.view;
-- the filter needs it too).
drop function public.search_customers(uuid, text, integer, integer);

create function public.search_customers(
  p_tenant_id uuid, p_query text default null, p_limit integer default 25, p_offset integer default 0,
  p_tag_id uuid default null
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
  if p_tag_id is not null and not v_tags then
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

-- ── History ────────────────────────────────────────────────────────────────
-- The customer, if the caller may see customers of the business.
create or replace function app_private.visible_customer(p_tenant_id uuid, p_customer_id uuid)
returns public.customers
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_customer public.customers;
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  perform app_private.require_permission(p_tenant_id, 'core.customer.view');
  select * into v_customer from public.customers
  where tenant_id = p_tenant_id and id = p_customer_id and deleted_at is null;
  if not found then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  return v_customer;
end;
$$;

revoke all on function app_private.visible_customer(uuid, uuid) from public;

-- { appointments: { completed, no_shows, cancelled, upcoming, last_visit_at,
--   next_at } | null, invoices: { count, total, paid, due, last_at } | null }.
-- Each part counts the branches where the caller may see appointments /
-- invoices, and is null when there are none. Invoices: those not cancelled.
create or replace function public.customer_summary(p_tenant_id uuid, p_customer_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user        uuid := (select auth.uid());
  v_appointments jsonb;
  v_invoices    jsonb;
begin
  perform app_private.visible_customer(p_tenant_id, p_customer_id);

  if exists (select 1 from app_private.user_permission_keys(v_user, p_tenant_id) k
             where k = 'appointments.appointment.view') then
    select jsonb_build_object(
      'completed', count(*) filter (where a.status = 'completed'),
      'no_shows', count(*) filter (where a.status = 'no_show'),
      'cancelled', count(*) filter (where a.status = 'cancelled'),
      'upcoming', count(*) filter (where a.status in ('booked', 'confirmed') and a.start_at > now()),
      'last_visit_at', max(a.start_at) filter (where a.status = 'completed'),
      'next_at', min(a.start_at) filter (where a.status in ('booked', 'confirmed') and a.start_at > now()))
    into v_appointments
    from public.appointments a
    where a.tenant_id = p_tenant_id and a.customer_id = p_customer_id
      and a.branch_id in (select app_private.branch_ids_with_permission('appointments.appointment.view'));
  end if;

  if exists (select 1 from app_private.user_permission_keys(v_user, p_tenant_id) k where k = 'core.invoice.view') then
    select jsonb_build_object(
      'count', count(*),
      'total', coalesce(sum(i.grand_total), 0),
      'paid', coalesce(sum(i.amount_paid), 0),
      'due', coalesce(sum(i.grand_total - i.amount_paid), 0),
      'last_at', max(i.issued_at))
    into v_invoices
    from public.invoices i
    where i.tenant_id = p_tenant_id and i.customer_id = p_customer_id and i.status <> 'cancelled'
      and i.branch_id in (select app_private.branch_ids_with_permission('core.invoice.view'));
  end if;

  return jsonb_build_object('appointments', v_appointments, 'invoices', v_invoices);
end;
$$;

-- { items: [...], next: { at, id } | null }: latest first, p_limit (1–50) at a
-- time; pass next back as p_before_at / p_before_id for the ones before.
--   appointment: { kind, id, at (its start), end_at, status, upcoming (booked
--                  or confirmed, still ahead), branch_name,
--                  services: [{ name, staff_name }] }
--   invoice:     { kind, id, at (issued), invoice_number, status, grand_total,
--                  amount_paid, branch_name, appointment_id }
--   customer_added: { kind, id (the customer), at, source }
-- Appointments and invoices only in the branches where the caller may see them.
create or replace function public.customer_timeline(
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
  v_customer public.customers;
  v_limit    integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_items    jsonb;
  v_count    integer;
  v_last     jsonb;
begin
  v_customer := app_private.visible_customer(p_tenant_id, p_customer_id);
  if (p_before_at is null) <> (p_before_id is null) then
    raise exception 'before: give both its time and id' using errcode = '22023';
  end if;

  with events as (
    select a.start_at as at, a.id,
           jsonb_build_object(
             'kind', 'appointment', 'id', a.id, 'at', a.start_at, 'end_at', a.end_at, 'status', a.status,
             'upcoming', a.status in ('booked', 'confirmed') and a.start_at > now(),
             'branch_name', b.name,
             'services', coalesce((
               select jsonb_agg(jsonb_build_object('name', s.name, 'staff_name', st.display_name)
                                order by l.position)
               from public.appointment_services l
               join public.services s on s.tenant_id = l.tenant_id and s.id = l.service_id
               left join public.staff st on st.tenant_id = l.tenant_id and st.id = l.staff_id
               where l.tenant_id = a.tenant_id and l.appointment_id = a.id), '[]'::jsonb)) as item
    from public.appointments a
    join public.tenant_branches b on b.tenant_id = a.tenant_id and b.id = a.branch_id
    where a.tenant_id = p_tenant_id and a.customer_id = p_customer_id
      and a.branch_id in (select app_private.branch_ids_with_permission('appointments.appointment.view'))
    union all
    select i.issued_at, i.id,
           jsonb_build_object(
             'kind', 'invoice', 'id', i.id, 'at', i.issued_at, 'invoice_number', i.invoice_number,
             'status', i.status, 'grand_total', i.grand_total, 'amount_paid', i.amount_paid,
             'branch_name', b.name,
             'appointment_id', case when i.source_type = 'appointment' then i.source_id end)
    from public.invoices i
    join public.tenant_branches b on b.tenant_id = i.tenant_id and b.id = i.branch_id
    where i.tenant_id = p_tenant_id and i.customer_id = p_customer_id
      and i.branch_id in (select app_private.branch_ids_with_permission('core.invoice.view'))
    union all
    select v_customer.created_at, v_customer.id,
           jsonb_build_object('kind', 'customer_added', 'id', v_customer.id, 'at', v_customer.created_at,
                              'source', v_customer.source)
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

revoke all on function public.create_customer_note(uuid, uuid, jsonb) from public, anon;
revoke all on function public.update_customer_note(uuid, uuid, uuid, jsonb) from public, anon;
revoke all on function public.delete_customer_note(uuid, uuid, uuid) from public, anon;
revoke all on function public.set_customer_tags(uuid, uuid, jsonb) from public, anon;
revoke all on function public.rename_tag(uuid, uuid, text) from public, anon;
revoke all on function public.delete_tag(uuid, uuid) from public, anon;
revoke all on function public.search_customers(uuid, text, integer, integer, uuid) from public, anon;
revoke all on function public.customer_summary(uuid, uuid) from public, anon;
revoke all on function public.customer_timeline(uuid, uuid, timestamptz, uuid, integer) from public, anon;
grant execute on function public.create_customer_note(uuid, uuid, jsonb) to authenticated;
grant execute on function public.update_customer_note(uuid, uuid, uuid, jsonb) to authenticated;
grant execute on function public.delete_customer_note(uuid, uuid, uuid) to authenticated;
grant execute on function public.set_customer_tags(uuid, uuid, jsonb) to authenticated;
grant execute on function public.rename_tag(uuid, uuid, text) to authenticated;
grant execute on function public.delete_tag(uuid, uuid) to authenticated;
grant execute on function public.search_customers(uuid, text, integer, integer, uuid) to authenticated;
grant execute on function public.customer_summary(uuid, uuid) to authenticated;
grant execute on function public.customer_timeline(uuid, uuid, timestamptz, uuid, integer) to authenticated;
