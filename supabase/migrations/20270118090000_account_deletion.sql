-- Task 12.7: deleting a business (§8.N, A9). This is the only path that
-- deletes business data.
--
-- An owner asks for it, typing the business's web address name to confirm.
-- The deletion waits 30 days, when any owner can cancel it (owners are
-- reminded 3 days before). Then a background job closes the business,
-- removes its stored files and deletes its data, children first. It keeps
-- only the statutory financial records: invoices, their lines, payments, the
-- branches on them and MakerZone's own billing. Those are kept for 8 years,
-- without customers' and team members' details, then purged too.
--
-- audit.deletion_audit records every step and is kept for good; the
-- business's own audit trail goes with the rest. The tenants row stays
-- (what is kept points to it), without its name, contacts or address.

-- ── Requests ───────────────────────────────────────────────────────────────
alter table public.data_requests
  add column scheduled_for timestamptz,
  add column cancelled_at  timestamptz,
  add column cancelled_by  uuid references auth.users (id) on delete set null,
  add column reminded_at   timestamptz,
  add column retain_until  timestamptz,
  add column reason        text,
  drop constraint data_requests_type,
  drop constraint data_requests_status,
  add constraint data_requests_type check (type in ('export', 'deletion')),
  add constraint data_requests_status check (
    (type = 'export' and status in ('requested', 'processing', 'ready', 'failed', 'expired'))
    or (type = 'deletion' and status in ('scheduled', 'cancelled', 'deleting', 'deleted', 'purged'))
  ),
  add constraint data_requests_deletion_scheduled check (type <> 'deletion' or scheduled_for is not null),
  add constraint data_requests_reason_length check (reason is null or char_length(reason) <= 500);

create unique index data_requests_one_open_deletion_idx on public.data_requests (tenant_id)
  where type = 'deletion' and status in ('scheduled', 'deleting');
create index data_requests_deletion_due_idx on public.data_requests (scheduled_for)
  where type = 'deletion' and status in ('scheduled', 'deleting');
create index data_requests_retention_idx on public.data_requests (retain_until)
  where type = 'deletion' and status = 'deleted';

comment on table public.data_requests is
  'Data export (Task 12.6) and account deletion (Task 12.7) requests (§8.N), through their functions only.';

-- ── What is kept ───────────────────────────────────────────────────────────
-- kept_after_deletion: the statutory financial records, anonymised and
-- kept for 8 years after the business is deleted. Everything else goes.
alter table app_private.data_export_tables
  add column kept_after_deletion boolean not null default false;

update app_private.data_export_tables set kept_after_deletion = true
where table_name in (
  -- The business's invoices and payments (GST and income tax records), and
  -- the branches named on them.
  'invoices', 'invoice_items', 'payments', 'tenant_branches',
  -- MakerZone's own billing of the business.
  'subscriptions', 'subscription_items', 'subscription_changes', 'subscription_events',
  'subscription_payments', 'subscription_invoices', 'subscription_refunds',
  -- Custom domains until they are detached (then deleted).
  'tenant_domains'
);

-- ── Deletion audit (append-only, kept for good) ────────────────────────────
create table audit.deletion_audit (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id) on delete restrict,
  request_id   uuid not null,
  event        text not null,
  -- The table or bucket a step was about, and how many rows or files.
  entity       text,
  row_count    bigint,
  details      jsonb not null default '{}'::jsonb,
  actor_type   text not null,
  -- No foreign key: the history outlives user accounts.
  actor_id     uuid,
  performed_at timestamptz not null default clock_timestamp(),
  constraint deletion_audit_request_fkey foreign key (tenant_id, request_id)
    references public.data_requests (tenant_id, id) on delete restrict,
  constraint deletion_audit_event check (event in (
    'requested', 'cancelled', 'reminded', 'started', 'subscription_not_stopped', 'files_removed',
    'rows_deleted', 'rows_kept', 'completed', 'rows_purged', 'purged')),
  constraint deletion_audit_actor_type check (actor_type in ('user', 'platform_admin', 'system')),
  constraint deletion_audit_details_object check (jsonb_typeof(details) = 'object'),
  constraint deletion_audit_row_count check (row_count is null or row_count >= 0)
);

create index deletion_audit_tenant_idx on audit.deletion_audit (tenant_id, performed_at desc);
create index deletion_audit_request_idx on audit.deletion_audit (request_id, performed_at);

comment on table audit.deletion_audit is
  'Each step of each account deletion (Task 12.7): who asked or cancelled, what was removed and kept. Append-only.';

create trigger deletion_audit_append_only before update or delete on audit.deletion_audit
  for each row execute function app_private.prevent_mutation();
create trigger deletion_audit_no_truncate before truncate on audit.deletion_audit
  for each statement execute function app_private.prevent_mutation();

-- Service only: owners and Super Admin read it through functions.
alter table audit.deletion_audit enable row level security;
revoke all on audit.deletion_audit from public, anon, authenticated;

-- ── The guards that make way ───────────────────────────────────────────────
-- The job functions set app.erasing_tenant for their own transaction. Only
-- they can, and only for the business being deleted: ordinary sessions can't
-- set it, and anon and authenticated never pass.

-- The deleted business's audit trail goes, and so does who did what in its
-- billing history; after the retention period, the billing history too.
create or replace function app_private.prevent_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(
       tg_level = 'ROW'
       and current_setting('app.erasing_tenant', true) = to_jsonb(old) ->> 'tenant_id'
       and current_user not in ('anon', 'authenticated')
       and ((tg_op = 'DELETE' and tg_table_schema = 'audit' and tg_table_name in ('logs', 'auth_events'))
            or (tg_table_schema = 'public' and tg_table_name = 'subscription_events')),
       false) then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;
  raise exception '% is append-only: % is not allowed', tg_table_name, lower(tg_op)
    using errcode = 'check_violation';
end;
$$;

-- System roles go with their business.
create or replace function app_private.prevent_system_role_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Unset is null: coalesce, or "not" would let every delete through.
  if old.is_system and not coalesce(
    current_setting('app.erasing_tenant', true) = old.tenant_id::text
    and current_user not in ('anon', 'authenticated'), false
  ) then
    raise exception 'system role % cannot be deleted', old.key
      using errcode = 'check_violation';
  end if;
  return old;
end;
$$;

-- Deleting the business's message texts would otherwise plan reminders for
-- appointments about to be deleted.
create or replace function app_private.sync_tenant_reminders(p_tenant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if current_setting('app.erasing_tenant', true) = p_tenant_id::text then
    return;
  end if;
  for v_id in
    select a.id from public.appointments a
    where a.tenant_id = p_tenant_id and a.status in ('booked', 'confirmed') and a.start_at > now()
    order by a.start_at, a.id
    for update
  loop
    perform app_private.sync_appointment_reminders(p_tenant_id, v_id);
  end loop;
end;
$$;
revoke all on function app_private.sync_tenant_reminders(uuid) from public;

-- ── Helpers ────────────────────────────────────────────────────────────────
create or replace function app_private.record_deletion(
  p_request    public.data_requests,
  p_event      text,
  p_actor_type text,
  p_actor_id   uuid,
  p_entity     text default null,
  p_rows       bigint default null,
  p_details    jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into audit.deletion_audit (tenant_id, request_id, event, entity, row_count, details, actor_type, actor_id)
  values (p_request.tenant_id, p_request.id, p_event, p_entity, p_rows, coalesce(p_details, '{}'::jsonb),
          p_actor_type, p_actor_id)
$$;
revoke all on function app_private.record_deletion(public.data_requests, text, text, uuid, text, bigint, jsonb) from public;

-- { a: 1 } + { a: 2, b: 1 } = { a: 3, b: 1 }
create or replace function app_private.add_counts(p_a jsonb, p_b jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(x.key, x.total order by x.key), '{}'::jsonb)
  from (
    select e.key, sum(e.value::bigint) as total
    from (select * from jsonb_each_text(coalesce(p_a, '{}'::jsonb))
          union all
          select * from jsonb_each_text(coalesce(p_b, '{}'::jsonb))) e
    group by e.key
  ) x
$$;
revoke all on function app_private.add_counts(jsonb, jsonb) from public;

-- A deletion, as owners see it (null for none).
create or replace function app_private.account_deletion_json(p_request public.data_requests)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_request.id is not null then jsonb_build_object(
    'id', p_request.id,
    'status', p_request.status,
    'requested_at', p_request.requested_at,
    'requested_by', (select p.full_name from public.profiles p where p.user_id = p_request.requested_by),
    'scheduled_for', p_request.scheduled_for,
    'reason', p_request.reason,
    'cancelled_at', p_request.cancelled_at,
    'cancelled_by', (select p.full_name from public.profiles p where p.user_id = p_request.cancelled_by),
    'started_at', p_request.started_at,
    'completed_at', p_request.completed_at
  ) end
$$;
revoke all on function app_private.account_deletion_json(public.data_requests) from public;

-- In-app and email to every active owner; links to Your data.
create or replace function app_private.notify_account_deletion(
  p_request public.data_requests, p_event_key text, p_by text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
  v_owner   uuid;
  v_channel text;
  v_key     text;
  v_queued  integer := 0;
begin
  select jsonb_build_object(
           'business_name', t.display_name,
           'deletes_on', app_private.tenant_date(t.id, p_request.scheduled_for),
           'by', coalesce(p_by, 'An owner'),
           'link', '/settings/data')
    into v_payload
  from public.tenants t where t.id = p_request.tenant_id;

  for v_owner in
    select tu.user_id from public.tenant_users tu
    where tu.tenant_id = p_request.tenant_id and tu.is_owner and tu.status = 'active'
    order by tu.user_id
  loop
    foreach v_channel in array array['in_app', 'email'] loop
      v_key := p_event_key || ':' || p_request.id || ':' || v_channel || ':' || v_owner;
      continue when exists (select 1 from public.notifications n where n.dedupe_key = v_key);
      perform app_private.enqueue_notification(p_request.tenant_id, p_event_key, v_channel, v_owner, null,
        v_payload, p_dedupe_key => v_key);
      v_queued := v_queued + 1;
    end loop;
  end loop;
  return v_queued;
end;
$$;
revoke all on function app_private.notify_account_deletion(public.data_requests, text, text) from public;

-- Cancels a scheduled deletion (the caller checked who may).
create or replace function app_private.cancel_deletion(
  p_request public.data_requests, p_actor_type text, p_actor_id uuid, p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests;
  v_by      text;
begin
  update public.data_requests r
     set status = 'cancelled', cancelled_at = now(), cancelled_by = p_actor_id
   where r.id = p_request.id
  returning * into v_request;

  perform app_private.record_deletion(v_request, 'cancelled', p_actor_type, p_actor_id,
    p_details => case when p_reason is not null then jsonb_build_object('reason', p_reason) else '{}'::jsonb end);
  perform app_private.record_audit(v_request.tenant_id, p_actor_type, p_actor_id, 'account.deletion_cancelled',
    'data_request', v_request.id::text,
    case when p_reason is not null then jsonb_build_object('reason', p_reason) else '{}'::jsonb end);

  if p_actor_type = 'platform_admin' then
    v_by := 'MakerZone support';
  else
    select p.full_name into v_by from public.profiles p where p.user_id = p_actor_id;
  end if;
  perform app_private.notify_account_deletion(v_request, 'account_deletion.cancelled', v_by);
  return app_private.account_deletion_json(v_request);
end;
$$;
revoke all on function app_private.cancel_deletion(public.data_requests, text, uuid, text) from public;

-- The business's tables in an order they can be deleted in: each one after
-- every table that refers to it. p_kept: the records kept, or the rest.
create or replace function app_private.account_deletion_order(p_kept boolean)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_left  text[];
  v_next  text[];
  v_order text[] := '{}';
begin
  v_left := array(
    select t.table_name from app_private.data_export_tables t
    where t.kept_after_deletion = p_kept and to_regclass('public.' || t.table_name) is not null
    order by t.table_name);
  while cardinality(v_left) > 0 loop
    v_next := array(
      select x from unnest(v_left) x
      where not exists (
        select 1 from pg_constraint c
        join unnest(v_left) y on c.conrelid = to_regclass('public.' || y)
        where c.contype = 'f' and c.confrelid = to_regclass('public.' || x) and c.conrelid <> c.confrelid)
      order by x);
    if cardinality(v_next) = 0 then
      raise exception 'these tables refer to each other: %', v_left;
    end if;
    v_order := v_order || v_next;
    v_left := array(select x from unnest(v_left) x where x <> all (v_next) order by x);
  end loop;
  return v_order;
end;
$$;
revoke all on function app_private.account_deletion_order(boolean) from public;

-- Deletes up to p_limit rows of the business, children first; a table that
-- refers to itself goes at once. Returns { table: rows } of what went.
create or replace function app_private.erase_rows(p_tenant_id uuid, p_kept boolean, p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table  text;
  v_budget integer := greatest(1, p_limit);
  v_n      bigint;
  v_counts jsonb := '{}'::jsonb;
begin
  foreach v_table in array app_private.account_deletion_order(p_kept) loop
    if exists (
      select 1 from pg_constraint c
      where c.contype = 'f' and c.conrelid = to_regclass('public.' || v_table) and c.confrelid = c.conrelid
    ) then
      execute format('delete from public.%I where tenant_id = $1', v_table) using p_tenant_id;
    else
      execute format(
        'delete from public.%I where ctid = any (array(select ctid from public.%I where tenant_id = $1 limit $2))',
        v_table, v_table) using p_tenant_id, v_budget;
    end if;
    get diagnostics v_n = row_count;
    if v_n > 0 then
      v_counts := v_counts || jsonb_build_object(v_table, v_n);
    end if;
    v_budget := v_budget - v_n;
    exit when v_budget <= 0;
  end loop;
  return v_counts;
end;
$$;
revoke all on function app_private.erase_rows(uuid, boolean, integer) from public;

-- The records kept, without people's details: customers, notes, who did it.
create or replace function app_private.anonymise_kept_rows(p_table text, p_tenant_id uuid, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(cardinality(p_ids), 0) = 0 then
    return;
  end if;
  case p_table
  when 'tenant_branches' then
    update public.tenant_branches b
       set phone = null, email = null, created_by = null, updated_by = null
     where b.tenant_id = p_tenant_id and b.id = any (p_ids);
  when 'invoices' then
    update public.invoices i
       set customer_id = null,
           -- A tax invoice names the buyer when they are registered for GST,
           -- or when it is for ₹50,000 or more (CGST rule 46); others don't.
           bill_to = case when i.buyer_gstin is not null or i.grand_total >= 50000
                          then i.bill_to - 'phone' - 'email' else '{}'::jsonb end,
           notes = null, patient_number = null, source_type = null, source_id = null,
           idempotency_key = null,
           cancel_reason = case when i.cancel_reason is not null then 'Removed when the business was deleted.' end,
           created_by = null, updated_by = null, cancelled_by = null, discount_approved_by = null
     where i.tenant_id = p_tenant_id and i.id = any (p_ids);
  when 'invoice_items' then
    -- The line keeps what it says (description, HSN/SAC, amounts and tax);
    -- the service, package, membership, staff member and tax rate it came
    -- from are deleted.
    update public.invoice_items l
       set item_type = 'custom', item_id = null, membership_id = null, package_id = null,
           staff_id = null, tax_rate_id = null
     where l.tenant_id = p_tenant_id and l.id = any (p_ids);
  when 'payments' then
    update public.payments p
       set customer_id = null, customer_membership_id = null,
           method = case when p.method = 'membership' then 'other' else p.method end,
           reference = case when p.method = 'membership' then coalesce(p.reference, 'Paid from a membership')
                            else p.reference end,
           notes = null, received_by = null, reversed_by = null, idempotency_key = null,
           reverse_reason = case when p.reverse_reason is not null then 'Removed when the business was deleted.' end
     where p.tenant_id = p_tenant_id and p.id = any (p_ids);
  end case;
end;
$$;
revoke all on function app_private.anonymise_kept_rows(text, uuid, uuid[]) from public;

-- Whatever else the records kept still point to: team members (auth.users)
-- and rows about to be deleted. Each link is nulled.
create or replace function app_private.unlink_kept_rows(p_tenant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link record;
begin
  for v_link in
    select c.conrelid::regclass::text as rel, array_agg(a.attname::text order by a.attnum) as cols
    from pg_constraint c
    join app_private.data_export_tables k
      on k.kept_after_deletion and to_regclass('public.' || k.table_name) = c.conrelid
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey) and a.attname <> 'tenant_id'
    where c.contype = 'f'
      and (c.confrelid = 'auth.users'::regclass
           or c.confrelid in (select to_regclass('public.' || e.table_name)
                              from app_private.data_export_tables e where not e.kept_after_deletion))
    group by c.oid, c.conrelid
    order by 1, 2
  loop
    execute format('update %s set %s where tenant_id = $1 and (%s)', v_link.rel,
      (select string_agg(format('%I = null', x), ', ') from unnest(v_link.cols) x),
      (select string_agg(format('%I is not null', x), ' or ') from unnest(v_link.cols) x))
    using p_tenant_id;
  end loop;
end;
$$;
revoke all on function app_private.unlink_kept_rows(uuid) from public;

-- ── For owners ─────────────────────────────────────────────────────────────
-- { confirm_with, grace_days, deletion }: the latest deletion, if any, and
-- what to type to confirm a new one.
create or replace function public.account_deletion(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests;
begin
  perform app_private.require_owner(p_tenant_id);
  select * into v_request from public.data_requests r
  where r.tenant_id = p_tenant_id and r.type = 'deletion'
  order by r.requested_at desc
  limit 1;
  return jsonb_build_object(
    'confirm_with', (select t.slug::text from public.tenants t where t.id = p_tenant_id),
    'grace_days', 30,
    'deletion', app_private.account_deletion_json(v_request));
end;
$$;

-- Schedules the deletion 30 days ahead. p_confirm: the business's web
-- address name, typed by the owner.
create or replace function public.request_account_deletion(
  p_tenant_id uuid, p_confirm text, p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := app_private.require_owner(p_tenant_id);
  v_slug    text;
  v_reason  text := nullif(btrim(coalesce(p_reason, '')), '');
  v_request public.data_requests;
begin
  perform pg_advisory_xact_lock(hashtextextended('account_deletion:' || p_tenant_id::text, 0));
  select t.slug::text into v_slug from public.tenants t where t.id = p_tenant_id;
  if lower(btrim(coalesce(p_confirm, ''))) is distinct from v_slug then
    raise exception 'Type % to confirm.', v_slug using errcode = 'MZ038';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Keep the reason to 500 characters.' using errcode = 'MZ038';
  end if;
  if exists (
    select 1 from public.data_requests r
    where r.tenant_id = p_tenant_id and r.type = 'deletion' and r.status in ('scheduled', 'deleting')
  ) then
    raise exception 'This business is already set to be deleted.' using errcode = 'MZ039';
  end if;

  insert into public.data_requests (tenant_id, type, status, requested_by, scheduled_for, reason)
  values (p_tenant_id, 'deletion', 'scheduled', v_user, now() + interval '30 days', v_reason)
  returning * into v_request;

  perform app_private.record_deletion(v_request, 'requested', 'user', v_user,
    p_details => jsonb_build_object('scheduled_for', v_request.scheduled_for));
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'account.deletion_requested', 'data_request',
    v_request.id::text, jsonb_build_object('scheduled_for', v_request.scheduled_for));
  perform app_private.notify_account_deletion(v_request, 'account_deletion.scheduled',
    (select p.full_name from public.profiles p where p.user_id = v_user));
  return app_private.account_deletion_json(v_request);
end;
$$;

-- Any owner, until the deletion starts.
create or replace function public.cancel_account_deletion(p_tenant_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := app_private.require_owner(p_tenant_id);
  v_request public.data_requests;
begin
  perform pg_advisory_xact_lock(hashtextextended('account_deletion:' || p_tenant_id::text, 0));
  select * into v_request from public.data_requests r
  where r.tenant_id = p_tenant_id and r.type = 'deletion' and r.status in ('scheduled', 'deleting')
  for update;
  if not found then
    raise exception 'There is no deletion to cancel.' using errcode = 'P0002';
  end if;
  if v_request.status = 'deleting' then
    raise exception 'The deletion has started and can''t be stopped.' using errcode = 'MZ040';
  end if;
  return app_private.cancel_deletion(v_request, 'user', v_user);
end;
$$;

-- ── For Super Admin ────────────────────────────────────────────────────────
-- { deletion, history }: the latest deletion of a business, with the job's
-- progress, and the deletion audit of all its deletions (latest 200 steps).
create or replace function public.admin_account_deletion(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests;
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  select * into v_request from public.data_requests r
  where r.tenant_id = p_tenant_id and r.type = 'deletion'
  order by r.requested_at desc
  limit 1;
  return jsonb_build_object(
    'deletion', case when v_request.id is not null then
      app_private.account_deletion_json(v_request) || jsonb_build_object(
        'stage', v_request.progress ->> 'stage',
        'attempts', v_request.attempts,
        'last_error', v_request.last_error,
        'retain_until', v_request.retain_until,
        'summary', v_request.summary) end,
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', h.id, 'request_id', h.request_id, 'event', h.event, 'entity', h.entity,
               'rows', h.row_count, 'details', h.details, 'actor_type', h.actor_type,
               'actor', (select p.full_name from public.profiles p where p.user_id = h.actor_id),
               'performed_at', h.performed_at)
             order by h.performed_at desc, h.id)
      from (select * from audit.deletion_audit d
            where d.tenant_id = p_tenant_id
            order by d.performed_at desc, d.id
            limit 200) h
    ), '[]'::jsonb));
end;
$$;

-- When the owners can't (a suspended business, a lost sign-in). Super Admins.
create or replace function public.admin_cancel_account_deletion(p_tenant_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin   uuid := (select auth.uid());
  v_reason  text := btrim(coalesce(p_reason, ''));
  v_request public.data_requests;
begin
  if not app_private.is_platform_admin(array['super_admin']) then
    raise exception 'Super Admins only' using errcode = '42501';
  end if;
  if char_length(v_reason) not between 3 and 500 then
    raise exception 'give a reason (3–500 characters)' using errcode = 'MZ011';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('account_deletion:' || p_tenant_id::text, 0));
  select * into v_request from public.data_requests r
  where r.tenant_id = p_tenant_id and r.type = 'deletion' and r.status in ('scheduled', 'deleting')
  for update;
  if not found then
    raise exception 'There is no deletion to cancel.' using errcode = 'P0002';
  end if;
  if v_request.status = 'deleting' then
    raise exception 'The deletion has started and can''t be stopped.' using errcode = 'MZ040';
  end if;
  return app_private.cancel_deletion(v_request, 'platform_admin', v_admin, v_reason);
end;
$$;

-- A deleted business stays closed.
create or replace function public.admin_set_tenant_status(p_tenant_id uuid, p_status text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_t      public.tenants%rowtype;
  v_event  text;
begin
  if not app_private.is_platform_admin(array['super_admin']) then
    raise exception 'Super Admins only' using errcode = '42501';
  end if;
  if p_status not in ('active', 'suspended', 'closed') then
    raise exception 'unknown status %', p_status using errcode = 'MZ011';
  end if;
  if char_length(v_reason) not between 3 and 500 then
    raise exception 'give a reason (3–500 characters)' using errcode = 'MZ011';
  end if;

  select * into v_t from public.tenants where id = p_tenant_id for update;
  if not found then
    raise exception 'business not found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.data_requests r
    where r.tenant_id = p_tenant_id and r.type = 'deletion' and r.status in ('deleting', 'deleted', 'purged')
  ) then
    raise exception 'the business has been deleted' using errcode = 'MZ008';
  end if;
  if v_t.status = p_status then
    raise exception 'the business is already %', p_status using errcode = 'MZ008';
  end if;

  update public.tenants
     set status = p_status, status_changed_at = now(), updated_by = v_admin
   where id = p_tenant_id;

  v_event := case p_status when 'active' then 'tenant.reactivated'
                           when 'suspended' then 'tenant.suspended'
                           else 'tenant.closed' end;
  perform app_private.record_audit(p_tenant_id, 'platform_admin', v_admin, v_event, 'tenant', p_tenant_id::text,
    jsonb_build_object('before', jsonb_build_object('status', v_t.status),
                       'after', jsonb_build_object('status', p_status),
                       'reason', v_reason));

  -- Tell the owner (suspension and reactivation; deleting has its own workflow).
  if p_status in ('active', 'suspended') then
    perform app_private.enqueue_notification(p_tenant_id, v_event, 'email', v_t.owner_user_id,
      p_payload => jsonb_build_object('business_name', v_t.display_name, 'reason', v_reason));
  end if;
end;
$$;

-- The subscription lifecycle job also stops the provider's renewals of a
-- business being deleted, whatever state its plan is in.
create or replace function public.subscriptions_to_stop()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'subscription_id', s.id, 'tenant_id', s.tenant_id, 'provider', s.provider,
           'provider_subscription_id', s.provider_subscription_id)
         order by s.current_period_end), '[]'::jsonb)
  from public.subscriptions s
  where s.provider <> 'manual' and s.provider_subscription_id is not null
    and s.provider_cancel_requested_at is null
    and (
      (s.status in ('active', 'past_due') and s.current_period_end > now()
       and (s.cancel_at_period_end or exists (
         select 1 from public.subscription_changes c
         where c.tenant_id = s.tenant_id and c.kind = 'scheduled' and c.status = 'pending'
           and c.authorized_at is not null)))
      or (s.status not in ('expired', 'closed') and exists (
         select 1 from public.data_requests r
         where r.tenant_id = s.tenant_id and r.type = 'deletion' and r.status in ('scheduled', 'deleting')))
    )
$$;

-- ── For the job (service role) ─────────────────────────────────────────────
-- Owners are reminded 3 days before. Returns how many deletions.
create or replace function public.account_deletion_reminders(p_limit integer default 50)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests;
  v_count   integer := 0;
begin
  for v_request in
    select * from public.data_requests r
    where r.type = 'deletion' and r.status = 'scheduled' and r.reminded_at is null
      and r.scheduled_for > now() and r.scheduled_for <= now() + interval '3 days'
    order by r.scheduled_for, r.id
    limit greatest(1, least(coalesce(p_limit, 50), 500))
    for update skip locked
  loop
    update public.data_requests set reminded_at = now() where id = v_request.id;
    perform app_private.notify_account_deletion(v_request, 'account_deletion.reminder');
    perform app_private.record_deletion(v_request, 'reminded', 'system', null);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- The next deletion due (or one whose run stopped), locked for the job:
-- { id, tenant_id, stage, attempts }, or null.
create or replace function public.claim_account_deletion(p_lock_seconds integer default 600)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests;
begin
  select * into v_request from public.data_requests r
  where r.type = 'deletion'
    and ((r.status = 'scheduled' and r.scheduled_for <= now())
         or (r.status = 'deleting' and (r.locked_until is null or r.locked_until < now())))
  order by r.scheduled_for, r.id
  limit 1
  for update skip locked;
  if not found then
    return null;
  end if;

  update public.data_requests r
     set status = 'deleting',
         started_at = coalesce(r.started_at, now()),
         progress = case when r.status = 'scheduled' then jsonb_build_object('stage', 'begin') else r.progress end,
         attempts = r.attempts + 1,
         locked_until = now() + make_interval(secs => greatest(60, least(coalesce(p_lock_seconds, 600), 3600)))
   where r.id = v_request.id
  returning * into v_request;
  return jsonb_build_object('id', v_request.id, 'tenant_id', v_request.tenant_id,
    'stage', v_request.progress ->> 'stage', 'attempts', v_request.attempts);
end;
$$;

-- The deletion, locked for its stage function.
create or replace function app_private.deleting_request(p_id uuid)
returns public.data_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests;
begin
  select * into v_request from public.data_requests r
  where r.id = p_id and r.type = 'deletion' and r.status = 'deleting'
  for update;
  if not found then
    raise exception 'deletion not found' using errcode = 'P0002';
  end if;
  return v_request;
end;
$$;
revoke all on function app_private.deleting_request(uuid) from public;

-- Stage "begin": closes the business. When the payment provider still
-- renews its plan, returns { stop } for the job to stop it first; after a
-- day of trying, goes on and records it for Super Admin.
create or replace function public.begin_account_deletion(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests := app_private.deleting_request(p_id);
  v_sub     public.subscriptions;
  v_domain  public.tenant_domains;
  v_notify  jsonb;
begin
  if v_request.progress ->> 'stage' is distinct from 'begin' then
    return jsonb_build_object('stage', v_request.progress ->> 'stage');
  end if;

  select * into v_sub from public.subscriptions s
  where s.tenant_id = v_request.tenant_id and s.status not in ('expired', 'closed')
    and s.provider <> 'manual' and s.provider_subscription_id is not null
    and s.provider_cancel_requested_at is null
  limit 1;
  if found then
    if v_request.started_at > now() - interval '1 day' then
      return jsonb_build_object('stage', 'begin', 'stop', jsonb_build_object(
        'subscription_id', v_sub.id, 'provider', v_sub.provider,
        'provider_subscription_id', v_sub.provider_subscription_id));
    end if;
    perform app_private.record_deletion(v_request, 'subscription_not_stopped', 'system', null, 'subscriptions', null,
      jsonb_build_object('provider', v_sub.provider, 'provider_subscription_id', v_sub.provider_subscription_id));
  end if;

  -- Who hears that it's done (their memberships are deleted on the way).
  select coalesce(jsonb_agg(distinct u.email::text), '[]'::jsonb) into v_notify
  from public.tenant_users tu
  join auth.users u on u.id = tu.user_id
  where tu.tenant_id = v_request.tenant_id and tu.is_owner and tu.status = 'active' and u.email is not null;

  update public.tenants t set status = 'closed', status_changed_at = now()
  where t.id = v_request.tenant_id and t.status <> 'closed';
  update public.subscriptions s set status = 'closed'
  where s.tenant_id = v_request.tenant_id and s.status not in ('expired', 'closed');
  -- The domain job detaches custom domains from the hosting.
  for v_domain in
    select * from public.tenant_domains d
    where d.tenant_id = v_request.tenant_id and d.type = 'custom' and d.status not in ('removing', 'removed')
  loop
    perform app_private.remove_domain(v_domain);
  end loop;
  -- Exports being prepared stop (their files go with the rest).
  update public.data_requests r
     set status = 'failed', last_error = 'The business is being deleted.', locked_until = null
   where r.tenant_id = v_request.tenant_id and r.type = 'export' and r.status in ('requested', 'processing');

  update public.data_requests r
     set progress = jsonb_build_object('stage', 'files', 'notify', v_notify),
         attempts = 0, last_error = null, locked_until = now() + interval '10 minutes'
   where r.id = p_id;
  perform app_private.record_deletion(v_request, 'started', 'system', null);
  return jsonb_build_object('stage', 'files');
end;
$$;

-- Stage "files": the business's stored files, a page at a time, for the job
-- to remove: [{ bucket, name }].
create or replace function public.account_deletion_objects(p_id uuid, p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
begin
  select r.tenant_id into v_tenant from public.data_requests r
  where r.id = p_id and r.type = 'deletion' and r.status = 'deleting' and r.progress ->> 'stage' = 'files';
  if not found then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('bucket', o.bucket_id, 'name', o.name) order by o.bucket_id, o.name)
    from (select o.bucket_id, o.name from storage.objects o
          where o.bucket_id in ('tenant-files', 'data-exports') and o.name like v_tenant::text || '/%'
          order by o.bucket_id, o.name
          limit greatest(1, least(coalesce(p_limit, 100), 1000))) o
  ), '[]'::jsonb);
end;
$$;

-- Counts the files removed ({ bucket: files }); p_done: none are left, on to
-- stage "erase".
create or replace function public.account_deletion_files_removed(p_id uuid, p_removed jsonb, p_done boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests := app_private.deleting_request(p_id);
  v_files   jsonb;
  v_bucket  record;
begin
  if v_request.progress ->> 'stage' is distinct from 'files' then
    return jsonb_build_object('stage', v_request.progress ->> 'stage');
  end if;
  v_files := app_private.add_counts(v_request.summary -> 'files', p_removed);

  if p_done then
    if exists (
      select 1 from storage.objects o
      where o.bucket_id in ('tenant-files', 'data-exports') and o.name like v_request.tenant_id::text || '/%'
    ) then
      raise exception 'some of the business''s files are still stored' using errcode = 'MZ041';
    end if;
    for v_bucket in select key, value::bigint as n from jsonb_each_text(v_files) order by key loop
      perform app_private.record_deletion(v_request, 'files_removed', 'system', null, v_bucket.key, v_bucket.n);
    end loop;
  end if;

  update public.data_requests r
     set summary = r.summary || jsonb_build_object('files', v_files),
         progress = case when p_done then r.progress || '{"stage": "erase"}'::jsonb else r.progress end,
         attempts = 0, last_error = null, locked_until = now() + interval '10 minutes'
   where r.id = p_id;
  return jsonb_build_object('stage', case when p_done then 'erase' else 'files' end);
end;
$$;

-- Stage "erase", up to p_limit rows a call: first the records kept lose
-- people's details and their links to the rest, then the rest is deleted,
-- children first. On to "finish" after a call that finds nothing left.
create or replace function public.erase_account_data(p_id uuid, p_limit integer default 2000)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests := app_private.deleting_request(p_id);
  v_tables  constant text[] := array['tenant_branches', 'invoices', 'invoice_items', 'payments'];
  v_budget  integer := greatest(1, least(coalesce(p_limit, 2000), 20000));
  v_table   text;
  v_after   uuid;
  v_ids     uuid[];
  v_done    bigint := 0;
  v_counts  jsonb;
begin
  if v_request.progress ->> 'stage' is distinct from 'erase' then
    return jsonb_build_object('stage', v_request.progress ->> 'stage');
  end if;
  perform set_config('app.erasing_tenant', v_request.tenant_id::text, true);

  if not coalesce((v_request.progress ->> 'anonymised')::boolean, false) then
    v_table := coalesce(v_request.progress ->> 'table', v_tables[1]);
    v_after := (v_request.progress ->> 'after')::uuid;
    loop
      execute format(
        'select array(select id from public.%I where tenant_id = $1 and ($2::uuid is null or id > $2) order by id limit $3)',
        v_table) into v_ids using v_request.tenant_id, v_after, v_budget;
      perform app_private.anonymise_kept_rows(v_table, v_request.tenant_id, v_ids);
      v_done := v_done + cardinality(v_ids);
      v_budget := v_budget - cardinality(v_ids);
      if v_budget <= 0 then
        v_after := v_ids[cardinality(v_ids)];
        exit;
      end if;
      v_after := null;
      v_table := v_tables[array_position(v_tables, v_table) + 1];
      exit when v_table is null;
    end loop;

    if v_table is null then
      perform app_private.unlink_kept_rows(v_request.tenant_id);
      v_request.progress := (v_request.progress - 'table' - 'after') || '{"anonymised": true}'::jsonb;
    else
      v_request.progress := v_request.progress || jsonb_build_object('table', v_table, 'after', v_after);
    end if;
    update public.data_requests r
       set progress = v_request.progress, attempts = 0, last_error = null,
           locked_until = now() + interval '10 minutes'
     where r.id = p_id;
    return jsonb_build_object('stage', 'erase', 'anonymised', v_done);
  end if;

  v_counts := app_private.erase_rows(v_request.tenant_id, false, v_budget);
  select coalesce(sum(e.value::bigint), 0) into v_done from jsonb_each_text(v_counts) e;
  update public.data_requests r
     set summary = r.summary || jsonb_build_object('deleted', app_private.add_counts(r.summary -> 'deleted', v_counts)),
         progress = case when v_done = 0 then r.progress || '{"stage": "finish"}'::jsonb else r.progress end,
         attempts = 0, last_error = null, locked_until = now() + interval '10 minutes'
   where r.id = p_id;
  return jsonb_build_object('stage', case when v_done = 0 then 'finish' else 'erase' end, 'deleted', v_done);
end;
$$;

-- Stage "finish": the business's audit trail, sign-in history, flags and
-- exports go, the business loses its name, contacts and address (and its web
-- address name is free again), and the deletion audit records what went and
-- what is kept until when. Returns { stage: "done", business_name, notify }
-- for the job's last email.
create or replace function public.finish_account_deletion(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests := app_private.deleting_request(p_id);
  v_name    text;
  v_counts  jsonb := '{}'::jsonb;
  v_kept    jsonb := '{}'::jsonb;
  v_table   text;
  v_n       bigint;
  v_entry   record;
  v_until   timestamptz := now() + interval '8 years';
begin
  if v_request.progress ->> 'stage' is distinct from 'finish' then
    return jsonb_build_object('stage', v_request.progress ->> 'stage');
  end if;
  perform set_config('app.erasing_tenant', v_request.tenant_id::text, true);
  select t.display_name into v_name from public.tenants t where t.id = v_request.tenant_id for update;

  -- Domains detached already; the rest go once the domain job is done.
  delete from public.tenant_domains d
  where d.tenant_id = v_request.tenant_id and (d.type <> 'custom' or d.status = 'removed');
  delete from audit.logs l where l.tenant_id = v_request.tenant_id;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('audit.logs', v_n);
  delete from audit.auth_events e where e.tenant_id = v_request.tenant_id;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('audit.auth_events', v_n);
  delete from platform.feature_flag_rules f where f.tenant_id = v_request.tenant_id;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('platform.feature_flag_rules', v_n);
  delete from public.data_requests r where r.tenant_id = v_request.tenant_id and r.type = 'export';
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('data_requests', v_n);
  v_counts := app_private.add_counts(v_request.summary -> 'deleted', v_counts);

  update public.tenants t
     set slug = 'deleted-' || left(md5(t.id::text), 12),
         legal_name = 'Deleted business', display_name = 'Deleted business',
         email = null, phone = null, pan = null, address = '{}'::jsonb,
         status = 'closed', created_by = null, updated_by = null
   where t.id = v_request.tenant_id;

  foreach v_table in array app_private.account_deletion_order(true) loop
    execute format('select count(*) from public.%I where tenant_id = $1', v_table)
      into v_n using v_request.tenant_id;
    if v_n > 0 then
      v_kept := v_kept || jsonb_build_object(v_table, v_n);
    end if;
  end loop;

  for v_entry in select key, value::bigint as n from jsonb_each_text(v_counts) where value::bigint > 0 order by key loop
    perform app_private.record_deletion(v_request, 'rows_deleted', 'system', null, v_entry.key, v_entry.n);
  end loop;
  for v_entry in select key, value::bigint as n from jsonb_each_text(v_kept) order by key loop
    perform app_private.record_deletion(v_request, 'rows_kept', 'system', null, v_entry.key, v_entry.n);
  end loop;
  perform app_private.record_deletion(v_request, 'completed', 'system', null,
    p_details => jsonb_build_object('kept_until', v_until));

  update public.data_requests r
     set status = 'deleted', completed_at = now(), retain_until = v_until, progress = '{}'::jsonb,
         summary = jsonb_build_object('deleted', v_counts, 'kept', v_kept,
                                      'files', coalesce(r.summary -> 'files', '{}'::jsonb)),
         attempts = 0, last_error = null, locked_until = null
   where r.id = p_id;
  return jsonb_build_object('stage', 'done', 'business_name', v_name,
    'notify', coalesce(v_request.progress -> 'notify', '[]'::jsonb));
end;
$$;

-- A step failed: try again in p_retry_seconds (deletions are never given up).
create or replace function public.fail_account_deletion(p_id uuid, p_error text, p_retry_seconds integer default 900)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.data_requests r
     set last_error = left(coalesce(p_error, 'unknown error'), 1000),
         locked_until = now() + make_interval(secs => greatest(60, least(coalesce(p_retry_seconds, 900), 86400)))
   where r.id = p_id and r.type = 'deletion' and r.status = 'deleting'
$$;

-- Out of time: the next run goes on from here.
create or replace function public.release_account_deletion(p_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.data_requests r set locked_until = null
  where r.id = p_id and r.type = 'deletion' and r.status = 'deleting'
$$;

-- Domains detached since a business was deleted are deleted; after the
-- retention period, the records kept go too, up to p_limit rows a call.
-- Returns { domains, rows, purged }.
create or replace function public.purge_account_deletions(p_limit integer default 2000)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests;
  v_domains bigint;
  v_counts  jsonb := '{}'::jsonb;
  v_rows    bigint := 0;
  v_entry   record;
begin
  delete from public.tenant_domains d
  using public.data_requests r
  where r.type = 'deletion' and r.status = 'deleted' and d.tenant_id = r.tenant_id and d.status = 'removed';
  get diagnostics v_domains = row_count;

  select * into v_request from public.data_requests r
  where r.type = 'deletion' and r.status = 'deleted' and r.retain_until <= now()
  order by r.retain_until, r.id
  limit 1
  for update skip locked;
  if found then
    perform set_config('app.erasing_tenant', v_request.tenant_id::text, true);
    v_counts := app_private.erase_rows(v_request.tenant_id, true, greatest(1, least(coalesce(p_limit, 2000), 20000)));
    for v_entry in select key, value::bigint as n from jsonb_each_text(v_counts) order by key loop
      perform app_private.record_deletion(v_request, 'rows_purged', 'system', null, v_entry.key, v_entry.n);
      v_rows := v_rows + v_entry.n;
    end loop;
    if v_rows = 0 then
      update public.data_requests r set status = 'purged' where r.id = v_request.id;
      perform app_private.record_deletion(v_request, 'purged', 'system', null);
    end if;
  end if;
  return jsonb_build_object('domains', v_domains, 'rows', v_rows,
    'purged', case when v_request.id is not null and v_rows = 0 then 1 else 0 end);
end;
$$;

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.account_deletion(uuid) from public, anon;
revoke all on function public.request_account_deletion(uuid, text, text) from public, anon;
revoke all on function public.cancel_account_deletion(uuid) from public, anon;
revoke all on function public.admin_account_deletion(uuid) from public, anon;
revoke all on function public.admin_cancel_account_deletion(uuid, text) from public, anon;
grant execute on function public.account_deletion(uuid) to authenticated;
grant execute on function public.request_account_deletion(uuid, text, text) to authenticated;
grant execute on function public.cancel_account_deletion(uuid) to authenticated;
grant execute on function public.admin_account_deletion(uuid) to authenticated;
grant execute on function public.admin_cancel_account_deletion(uuid, text) to authenticated;

revoke all on function public.account_deletion_reminders(integer) from public, anon, authenticated;
revoke all on function public.claim_account_deletion(integer) from public, anon, authenticated;
revoke all on function public.begin_account_deletion(uuid) from public, anon, authenticated;
revoke all on function public.account_deletion_objects(uuid, integer) from public, anon, authenticated;
revoke all on function public.account_deletion_files_removed(uuid, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.erase_account_data(uuid, integer) from public, anon, authenticated;
revoke all on function public.finish_account_deletion(uuid) from public, anon, authenticated;
revoke all on function public.fail_account_deletion(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.release_account_deletion(uuid) from public, anon, authenticated;
revoke all on function public.purge_account_deletions(integer) from public, anon, authenticated;
grant execute on function public.account_deletion_reminders(integer) to service_role;
grant execute on function public.claim_account_deletion(integer) to service_role;
grant execute on function public.begin_account_deletion(uuid) to service_role;
grant execute on function public.account_deletion_objects(uuid, integer) to service_role;
grant execute on function public.account_deletion_files_removed(uuid, jsonb, boolean) to service_role;
grant execute on function public.erase_account_data(uuid, integer) to service_role;
grant execute on function public.finish_account_deletion(uuid) to service_role;
grant execute on function public.fail_account_deletion(uuid, text, integer) to service_role;
grant execute on function public.release_account_deletion(uuid) to service_role;
grant execute on function public.purge_account_deletions(integer) to service_role;

-- ── Templates ──────────────────────────────────────────────────────────────
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('account_deletion.scheduled', 'email', 'en', '{{business_name}} will be deleted on {{deletes_on}}',
   E'Hi,\n\n{{by}} asked to delete {{business_name}} on MakerZone. On {{deletes_on}} we will delete its customers, appointments, team, files and everything else. Only the invoices and payments the law asks us to keep stay, without your customers'' details, for 8 years.\n\nDownload a copy of your data before then: {{app_url}}/settings/data\n\nDidn''t mean to? Any owner can cancel the deletion there until {{deletes_on}}.\n\nThe MakerZone team'),
  ('account_deletion.scheduled', 'in_app', 'en', 'This business will be deleted on {{deletes_on}}',
   '{{by}} asked for it. Download your data before then, or cancel the deletion, in Your data.'),
  ('account_deletion.reminder', 'email', 'en', '{{business_name}} will be deleted on {{deletes_on}}',
   E'Hi,\n\nIn a few days, on {{deletes_on}}, we will delete {{business_name}} and its data on MakerZone. This can''t be undone.\n\nDownload a copy of your data, or cancel the deletion: {{app_url}}/settings/data\n\nThe MakerZone team'),
  ('account_deletion.reminder', 'in_app', 'en', 'This business will be deleted on {{deletes_on}}',
   'This can''t be undone. Download your data, or cancel the deletion, in Your data.'),
  ('account_deletion.cancelled', 'email', 'en', '{{business_name}} won''t be deleted',
   E'Hi,\n\n{{by}} cancelled the deletion of {{business_name}}, so everything stays as it was.\n\nIf your plan was set not to renew when the deletion was asked for, choose a plan again: {{app_url}}/settings/subscription\n\nThe MakerZone team'),
  ('account_deletion.cancelled', 'in_app', 'en', 'The deletion was cancelled',
   '{{by}} cancelled it; everything stays as it was. Check your plan in Subscription.');
