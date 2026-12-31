-- Task 12.6: tenant data export (§8.N, NFR-13). A business's owner asks for
-- everything the business keeps here; a background job writes it as ZIP
-- parts (CSV and JSON per table, plus the uploaded files) to a private
-- bucket, and the owner downloads them for 7 days.
--
-- data_requests tracks each request (account deletion joins it later).
-- app_private.data_export_tables says, for every tenant table, whether it is
-- exported and what is left out of it; pgTAP 098 fails when a table with a
-- tenant_id isn't listed, so new tables are decided on, never forgotten.

-- ── Requests ───────────────────────────────────────────────────────────────
create table public.data_requests (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id) on delete cascade,
  type          text not null,
  status        text not null default 'requested',
  requested_by  uuid references auth.users (id) on delete set null,
  requested_at  timestamptz not null default now(),
  started_at    timestamptz,
  completed_at  timestamptz,
  expires_at    timestamptz,
  -- The job's place: { stage: "data" | "files", after: { created_at, id } }.
  progress      jsonb not null default '{}'::jsonb,
  -- The ZIP parts written so far: [{ path, size_bytes }].
  parts         jsonb not null default '[]'::jsonb,
  -- What the export holds: { tables: { name: rows }, files, missing_files, bytes }.
  summary       jsonb not null default '{}'::jsonb,
  attempts      integer not null default 0,
  locked_until  timestamptz,
  last_error    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint data_requests_type check (type in ('export')),
  constraint data_requests_status check (status in ('requested', 'processing', 'ready', 'failed', 'expired')),
  constraint data_requests_parts_array check (jsonb_typeof(parts) = 'array'),
  constraint data_requests_tenant_id_unique unique (tenant_id, id)
);

create index data_requests_tenant_idx on public.data_requests (tenant_id, requested_at desc);
create index data_requests_requested_by_idx on public.data_requests (requested_by);
create index data_requests_due_idx on public.data_requests (requested_at)
  where status in ('requested', 'processing');
create unique index data_requests_one_open_export_idx on public.data_requests (tenant_id)
  where type = 'export' and status in ('requested', 'processing');

create trigger data_requests_updated_at before update on public.data_requests
  for each row execute function app_private.set_updated_at();

comment on table public.data_requests is
  'Data export requests (Task 12.6, §8.N); through request_data_export() / list_data_exports() and the job functions.';

-- Service only: owners reach it through the functions below.
alter table public.data_requests enable row level security;
revoke all on public.data_requests from authenticated, anon;
grant select, insert, update, delete on public.data_requests to service_role;

-- ── What is exported ───────────────────────────────────────────────────────
-- included: its rows go in the export, without drop_columns, and only those
-- matching row_filter (SQL over the table's columns; written by migrations
-- only). note: why, in a few words.
create table app_private.data_export_tables (
  table_name   text primary key,
  included     boolean not null,
  drop_columns text[] not null default '{}',
  row_filter   text,
  note         text not null
);

insert into app_private.data_export_tables (table_name, included, drop_columns, row_filter, note) values
  -- The business and its setup
  ('tenant_settings', true, '{}', null, 'business settings'),
  ('tenant_branding', true, '{}', null, 'branding'),
  ('tenant_branches', true, '{}', null, 'branches'),
  ('tenant_domains', true, '{verification_token}', null, 'custom domains'),
  ('tenant_modules', true, '{}', null, 'modules turned on'),
  ('tenant_notification_channels', true, '{}', null, 'message channels turned on'),
  ('tenant_users', true, '{}', null, 'team memberships (names and emails in team.csv)'),
  ('tenant_user_branches', true, '{}', null, 'team members'' branches'),
  ('roles', true, '{}', null, 'roles'),
  ('role_permissions', true, '{}', null, 'what each role may do'),
  ('user_roles', true, '{}', null, 'team members'' roles'),
  ('invitations', true, '{token_hash}', null, 'team invitations'),
  ('document_series', true, '{}', null, 'invoice and document numbering'),
  ('tax_rates', true, '{}', null, 'tax rates'),
  ('holidays', true, '{}', null, 'holidays'),
  ('booking_policies', true, '{}', null, 'booking rules'),
  ('feedback_settings', true, '{}', null, 'feedback settings'),
  ('customer_reminder_settings', true, '{}', null, 'birthday and reminder settings'),
  ('notification_templates', true, '{}', null, 'the business''s own message texts'),
  ('files', true, '{}', null, 'uploaded files (the files themselves are in files/)'),
  ('import_jobs', true, '{}', null, 'imports'),
  -- Customers
  ('customers', true, '{}', null, 'customers'),
  ('customer_contacts', true, '{}', null, 'logged calls and contacts'),
  ('customer_notes', true, '{}', null, 'customer notes'),
  ('customer_tags', true, '{}', null, 'customers'' tags'),
  ('tags', true, '{}', null, 'tags'),
  ('customer_groups', true, '{}', null, 'customer groups'),
  ('customer_group_members', true, '{}', null, 'customer group members'),
  ('follow_ups', true, '{}', null, 'follow-ups'),
  ('clinic_patients', true, '{}', null, 'patients'),
  -- Services and staff
  ('services', true, '{}', null, 'services'),
  ('service_categories', true, '{}', null, 'service categories'),
  ('service_branches', true, '{}', null, 'services'' branches'),
  ('service_resources', true, '{}', null, 'services'' resources'),
  ('resources', true, '{}', null, 'rooms and equipment'),
  ('consultation_types', true, '{}', null, 'consultation types'),
  ('staff', true, '{}', null, 'staff'),
  ('staff_branches', true, '{}', null, 'staff branches'),
  ('staff_services', true, '{}', null, 'what each staff member does'),
  ('staff_availability', true, '{}', null, 'working hours'),
  ('staff_breaks', true, '{}', null, 'breaks'),
  ('staff_leaves', true, '{}', null, 'leave'),
  ('commission_rules', true, '{}', null, 'commission rules'),
  ('commission_entries', true, '{}', null, 'commissions earned'),
  -- Appointments
  ('appointments', true, '{idempotency_key}', null, 'appointments'),
  ('appointment_services', true, '{}', null, 'appointments'' services'),
  ('appointment_status_history', true, '{}', null, 'appointment history'),
  ('appointment_deposits', true, '{}', null, 'booking deposits'),
  ('appointment_feedback', true, '{token_hash}', null, 'customer feedback'),
  -- Billing
  ('invoices', true, '{idempotency_key}', null, 'invoices'),
  ('invoice_items', true, '{}', null, 'invoice lines'),
  ('payments', true, '{idempotency_key}', null, 'payments'),
  ('packages', true, '{}', null, 'packages'),
  ('package_items', true, '{}', null, 'package contents'),
  ('memberships', true, '{}', null, 'membership plans'),
  ('membership_services', true, '{}', null, 'membership plans'' services'),
  ('customer_memberships', true, '{}', null, 'customers'' memberships'),
  ('customer_membership_services', true, '{}', null, 'customers'' membership balances'),
  ('membership_redemptions', true, '{}', null, 'membership use'),
  ('messaging_credits', true, '{}', null, 'SMS and WhatsApp credit balances'),
  ('messaging_credit_entries', true, '{}', null, 'SMS and WhatsApp credit history'),
  -- With MakerZone
  ('subscriptions', true, '{}', null, 'the MakerZone subscription'),
  ('subscription_payments', true, '{}', null, 'payments to MakerZone'),
  ('subscription_invoices', true, '{}', null, 'MakerZone''s invoices to the business'),
  ('subscription_refunds', true, '{}', null, 'refunds from MakerZone'),
  ('support_tickets', true, '{assigned_to}', null, 'support tickets'),
  ('support_ticket_messages', true, '{}', 'not is_internal', 'support conversations (support''s internal notes left out)'),
  ('support_ticket_events', true, '{}', 'event <> ''assigned''', 'support ticket history (as the business sees it)'),
  ('support_ticket_attachments', true, '{}', 'not is_internal', 'support attachments (the files are in support/)'),
  -- Left out
  ('customer_login_codes', false, '{}', null, 'one-time sign-in codes of the customer portal'),
  ('customer_sessions', false, '{}', null, 'customer portal sign-ins'),
  ('discount_approval_codes', false, '{}', null, 'one-time discount approval codes'),
  ('idempotency_keys', false, '{}', null, 'repeat-safety keys of API calls'),
  ('outbox_events', false, '{}', null, 'internal event queue'),
  ('notifications', false, '{}', null, 'message queue (one-time links in it)'),
  ('notification_logs', false, '{}', null, 'message delivery events'),
  ('in_app_notifications', false, '{}', null, 'each team member''s own inbox'),
  ('notification_preferences', false, '{}', null, 'each team member''s own choices'),
  ('appointment_reminders', false, '{}', null, 'reminder schedule (internal)'),
  ('onboarding_progress', false, '{}', null, 'the setup checklist'),
  ('document_sequences', false, '{}', null, 'internal number counters'),
  ('clinic_patient_counters', false, '{}', null, 'internal number counters'),
  ('daily_sales_summary', false, '{}', null, 'totals worked out from invoices and payments'),
  ('daily_payment_summary', false, '{}', null, 'totals worked out from payments'),
  ('daily_appointment_summary', false, '{}', null, 'totals worked out from appointments'),
  ('daily_customer_summary', false, '{}', null, 'totals worked out from customers'),
  ('usage_counters', false, '{}', null, 'usage counted for the plan'),
  ('usage_alerts', false, '{}', null, 'plan limit alerts sent'),
  ('tenant_entitlements', false, '{}', null, 'MakerZone''s plan settings'),
  ('tenant_limit_overrides', false, '{}', null, 'MakerZone''s plan settings'),
  ('subscription_items', false, '{}', null, 'MakerZone''s billing internals'),
  ('subscription_changes', false, '{}', null, 'MakerZone''s billing internals'),
  ('subscription_events', false, '{}', null, 'MakerZone''s billing internals'),
  ('tenant_payment_accounts', false, '{}', null, 'online payment credentials');

revoke all on app_private.data_export_tables from public;

-- ── Helpers ────────────────────────────────────────────────────────────────
-- The caller must be an active owner of an active business (Super Admin can
-- lift a suspension), past the authenticator when they have one.
create or replace function app_private.require_owner(p_tenant_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if not app_private.mfa_satisfied() then
    raise exception 'Enter the code from your authenticator app first.' using errcode = 'MZ030';
  end if;
  if not exists (
    select 1 from public.tenant_users tu
    join public.tenants t on t.id = tu.tenant_id
    where tu.tenant_id = p_tenant_id and tu.user_id = v_user and tu.is_owner
      and tu.status = 'active' and t.status = 'active'
  ) then
    raise exception 'Only the business''s owners can do this.' using errcode = '42501';
  end if;
  return v_user;
end;
$$;

revoke all on function app_private.require_owner(uuid) from public;

-- An export, as owners see it.
create or replace function app_private.data_export_json(p_request public.data_requests)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_request.id,
    'status', case when p_request.status = 'ready' and p_request.expires_at <= now() then 'expired'
                   else p_request.status end,
    'requested_at', p_request.requested_at,
    'requested_by', (select p.full_name from public.profiles p where p.user_id = p_request.requested_by),
    'completed_at', p_request.completed_at,
    'expires_at', p_request.expires_at,
    'parts', (
      select coalesce(jsonb_agg(jsonb_build_object('number', n, 'size_bytes', (part ->> 'size_bytes')::bigint)
                                order by n), '[]'::jsonb)
      from jsonb_array_elements(case when p_request.status = 'ready' and p_request.expires_at > now()
                                     then p_request.parts else '[]'::jsonb end)
        with ordinality as x (part, n)
    ),
    'summary', p_request.summary,
    'error', case when p_request.status = 'failed' then p_request.last_error end
  )
$$;

revoke all on function app_private.data_export_json(public.data_requests) from public;

-- ── Owners ─────────────────────────────────────────────────────────────────
-- Asks for an export. One at a time, at most 3 a day.
create or replace function public.request_data_export(p_tenant_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := app_private.require_owner(p_tenant_id);
  v_id   uuid;
begin
  -- One request at a time per business, even when two arrive together.
  perform pg_advisory_xact_lock(hashtextextended('data_export:' || p_tenant_id::text, 0));
  if exists (
    select 1 from public.data_requests r
    where r.tenant_id = p_tenant_id and r.type = 'export' and r.status in ('requested', 'processing')
  ) then
    raise exception 'An export is already being prepared.' using errcode = 'MZ035';
  end if;
  if (
    select count(*) from public.data_requests r
    where r.tenant_id = p_tenant_id and r.type = 'export' and r.requested_at > now() - interval '24 hours'
  ) >= 3 then
    raise exception 'You can ask for 3 exports a day. Try again tomorrow.' using errcode = 'MZ036';
  end if;

  insert into public.data_requests (tenant_id, type, requested_by)
  values (p_tenant_id, 'export', v_user)
  returning id into v_id;
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'data.export_requested', 'data_request', v_id::text);
  return v_id;
end;
$$;

-- The latest 10 exports.
create or replace function public.list_data_exports(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.require_owner(p_tenant_id);
  return coalesce((
    select jsonb_agg(app_private.data_export_json(r) order by r.requested_at desc)
    from (
      select * from public.data_requests
      where tenant_id = p_tenant_id and type = 'export'
      order by requested_at desc
      limit 10
    ) r
  ), '[]'::jsonb);
end;
$$;

-- Where part p_part (from 1) of a ready export is stored, for the app to sign
-- a short download link. Audited.
create or replace function public.data_export_download(p_tenant_id uuid, p_id uuid, p_part integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := app_private.require_owner(p_tenant_id);
  v_request public.data_requests;
  v_part    jsonb;
begin
  select * into v_request from public.data_requests
  where tenant_id = p_tenant_id and id = p_id and type = 'export';
  if not found then
    raise exception 'This export was not found.' using errcode = 'P0002';
  end if;
  if v_request.status <> 'ready' or v_request.expires_at <= now() then
    raise exception 'This export can no longer be downloaded. Ask for a new one.' using errcode = 'MZ037';
  end if;
  v_part := v_request.parts -> (p_part - 1);
  if p_part < 1 or v_part is null then
    raise exception 'This export has no such part.' using errcode = 'P0002';
  end if;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'data.export_downloaded', 'data_request', p_id::text,
    jsonb_build_object('part', p_part));
  return jsonb_build_object(
    'path', v_part ->> 'path',
    'size_bytes', (v_part ->> 'size_bytes')::bigint,
    'parts', jsonb_array_length(v_request.parts),
    'requested_at', v_request.requested_at
  );
end;
$$;

-- ── The job (service role) ─────────────────────────────────────────────────
-- Claims the oldest export waiting, or one whose run stopped (its lock ran
-- out), for p_lock_seconds. After 3 runs in a row that stopped without
-- handing over, or a day of work, it has failed.
create or replace function public.claim_data_export(p_lock_seconds integer default 600)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests;
begin
  loop
    select * into v_request from public.data_requests r
    where r.type = 'export'
      and (r.status = 'requested'
           or (r.status = 'processing' and (r.locked_until is null or r.locked_until < now())))
    order by r.requested_at
    limit 1
    for update skip locked;
    if not found then
      return null;
    end if;

    if v_request.attempts >= 3 or v_request.started_at < now() - interval '1 day' then
      perform app_private.finish_data_export_failure(v_request,
        case when v_request.attempts >= 3 then 'The export stopped three times before it was finished.'
             else 'The export took more than a day.' end);
      continue;
    end if;

    update public.data_requests
    set status = 'processing',
        attempts = attempts + 1,
        started_at = coalesce(started_at, now()),
        locked_until = now() + make_interval(secs => greatest(p_lock_seconds, 60))
    where id = v_request.id
    returning * into v_request;

    return jsonb_build_object(
      'id', v_request.id,
      'tenant_id', v_request.tenant_id,
      'requested_at', v_request.requested_at,
      'attempts', v_request.attempts,
      'progress', v_request.progress,
      'parts', v_request.parts
    );
  end loop;
end;
$$;

-- Everything the job needs before reading rows: the business, its team, and
-- each exported table with its row count.
create or replace function public.data_export_plan(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests;
  v_tables  jsonb := '[]'::jsonb;
  v_table   app_private.data_export_tables;
  v_rows    bigint;
begin
  select * into v_request from public.data_requests where id = p_id and status = 'processing';
  if not found then
    raise exception 'This export is not being prepared.' using errcode = 'P0002';
  end if;

  for v_table in
    select * from app_private.data_export_tables where included order by table_name
  loop
    execute format('select count(*) from public.%I where tenant_id = $1 and (%s)',
                   v_table.table_name, coalesce(v_table.row_filter, 'true'))
      into v_rows using v_request.tenant_id;
    v_tables := v_tables || jsonb_build_object(
      'name', v_table.table_name,
      'rows', v_rows,
      'note', v_table.note,
      'columns', (
        select jsonb_agg(a.attname order by a.attnum)
        from pg_attribute a
        where a.attrelid = format('public.%I', v_table.table_name)::regclass
          and a.attnum > 0 and not a.attisdropped and a.attname <> all (v_table.drop_columns)
      )
    );
  end loop;

  return jsonb_build_object(
    'tenant_id', v_request.tenant_id,
    'requested_at', v_request.requested_at,
    'business', (select to_jsonb(t) from public.tenants t where t.id = v_request.tenant_id),
    'team', coalesce((
      select jsonb_agg(jsonb_build_object(
          'user_id', tu.user_id,
          'name', p.full_name,
          'email', u.email,
          'phone', p.phone,
          'status', tu.status,
          'is_owner', tu.is_owner,
          'all_branches', tu.all_branches,
          'joined_at', tu.joined_at,
          'roles', (
            select coalesce(jsonb_agg(r.name order by r.name), '[]'::jsonb)
            from public.user_roles ur
            join public.roles r on r.tenant_id = ur.tenant_id and r.id = ur.role_id
            where ur.tenant_id = tu.tenant_id and ur.tenant_user_id = tu.id
          )
        ) order by tu.created_at, tu.id)
      from public.tenant_users tu
      left join public.profiles p on p.user_id = tu.user_id
      left join auth.users u on u.id = tu.user_id
      where tu.tenant_id = v_request.tenant_id
    ), '[]'::jsonb),
    'tables', v_tables,
    'left_out', (
      select coalesce(jsonb_agg(jsonb_build_object('name', table_name, 'note', note) order by table_name), '[]'::jsonb)
      from app_private.data_export_tables where not included
    )
  );
end;
$$;

-- Rows of one exported table, without the columns left out: p_limit (at most
-- 1000) in primary key order after p_after (null: from the start). Returns
-- { rows, after }; pass "after" back for the next rows (null: no more).
-- Paging by key, not offset, so rows added meanwhile can't push others out.
create or replace function public.data_export_rows(
  p_id uuid, p_table text, p_after jsonb default null, p_limit integer default 1000
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_table  app_private.data_export_tables;
  v_key    text;
  v_desc   text;
  v_from   text;
  v_build  text;
  v_result jsonb;
  v_limit  integer := least(greatest(coalesce(p_limit, 1000), 1), 1000);
  -- A JSON null is no key either.
  v_after  jsonb := case when jsonb_typeof(p_after) = 'object' then p_after end;
begin
  select tenant_id into v_tenant from public.data_requests where id = p_id and status = 'processing';
  if not found then
    raise exception 'This export is not being prepared.' using errcode = 'P0002';
  end if;
  select * into v_table from app_private.data_export_tables where table_name = p_table and included;
  if not found then
    raise exception 'That table is not exported.' using errcode = '22023';
  end if;

  select string_agg(format('t.%I', a.attname), ', ' order by k.ord),
         string_agg(format('t.%I desc', a.attname), ', ' order by k.ord),
         string_agg(format('($3 ->> %L)::%s', a.attname, format_type(a.atttypid, a.atttypmod)), ', ' order by k.ord),
         string_agg(format('%L, t.%I', a.attname, a.attname), ', ' order by k.ord)
    into v_key, v_desc, v_from, v_build
  from pg_index i
  cross join lateral unnest(i.indkey) with ordinality as k (attnum, ord)
  join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
  where i.indrelid = format('public.%I', p_table)::regclass and i.indisprimary;
  if v_key is null then
    raise exception 'Table % has no primary key.', p_table using errcode = '22023';
  end if;

  execute format(
    'with page as (
       select * from public.%1$I t
       where t.tenant_id = $1 and (%2$s) and ($3 is null or (%3$s) > (%4$s))
       order by %3$s
       limit $4
     )
     select jsonb_build_object(
       ''rows'', coalesce((select jsonb_agg(to_jsonb(t) - $2 order by %3$s) from page t), ''[]''::jsonb),
       ''after'', case when (select count(*) from page) = $4
                       then (select jsonb_build_object(%5$s) from page t order by %6$s limit 1) end
     )',
    p_table, coalesce(v_table.row_filter, 'true'), v_key, v_from, v_build, v_desc)
    into v_result
    using v_tenant, v_table.drop_columns, v_after, v_limit;
  return v_result;
end;
$$;

-- The files to put in the export, p_limit at a time after (p_after_created,
-- p_after_id): the business's uploads and the support attachments it can
-- see, kept when the export was asked for.
create or replace function public.data_export_files(
  p_id uuid, p_after_created timestamptz default null, p_after_id uuid default null, p_limit integer default 100
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests;
begin
  select * into v_request from public.data_requests where id = p_id and status = 'processing';
  if not found then
    raise exception 'This export is not being prepared.' using errcode = 'P0002';
  end if;

  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at, x.id)
    from (
      select * from (
        select f.id, f.created_at, 'file' as source, f.bucket, f.path, f.original_name as name,
               f.mime, f.size_bytes
        from public.files f
        where f.tenant_id = v_request.tenant_id and f.deleted_at is null and f.bucket = 'tenant-files'
          and f.created_at <= v_request.requested_at
        union all
        select a.id, a.created_at, 'support', 'tenant-files', a.path, a.original_name, a.mime, a.size_bytes
        from public.support_ticket_attachments a
        where a.tenant_id = v_request.tenant_id and not a.is_internal
          and a.created_at <= v_request.requested_at
      ) all_files
      where p_after_created is null or (all_files.created_at, all_files.id) > (p_after_created, p_after_id)
      order by all_files.created_at, all_files.id
      limit least(greatest(coalesce(p_limit, 100), 1), 500)
    ) x
  ), '[]'::jsonb);
end;
$$;

-- Saves where the job got to, and keeps the lock for p_lock_seconds more
-- (0: hand over, the next run continues).
create or replace function public.save_data_export_progress(
  p_id uuid, p_progress jsonb, p_parts jsonb, p_lock_seconds integer default 600
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.data_requests
  set progress = coalesce(p_progress, '{}'::jsonb),
      parts = coalesce(p_parts, '[]'::jsonb),
      locked_until = case when p_lock_seconds > 0 then now() + make_interval(secs => p_lock_seconds) end,
      -- A run that hands over cleanly doesn't count against the export.
      attempts = case when p_lock_seconds > 0 then attempts else 0 end
  where id = p_id and status = 'processing';
  if not found then
    raise exception 'This export is not being prepared.' using errcode = 'P0002';
  end if;
end;
$$;

-- Tells the person who asked (in the app and by email).
create or replace function app_private.notify_data_export(p_request public.data_requests, p_event_key text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel text;
begin
  if p_request.requested_by is null then
    return;
  end if;
  foreach v_channel in array array['in_app', 'email'] loop
    perform app_private.enqueue_notification(p_request.tenant_id, p_event_key, v_channel, p_request.requested_by, null,
      jsonb_build_object('link', '/settings/data',
                         'expires_on', to_char(p_request.expires_at at time zone 'Asia/Kolkata', 'FMDD Mon YYYY')),
      p_dedupe_key => p_event_key || ':' || p_request.id || ':' || v_channel);
  end loop;
end;
$$;

-- Finished: downloadable for 7 days.
create or replace function public.complete_data_export(p_id uuid, p_parts jsonb, p_summary jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests;
begin
  if jsonb_typeof(p_parts) <> 'array' or jsonb_array_length(p_parts) = 0 then
    raise exception 'An export needs at least one part.' using errcode = '22023';
  end if;
  update public.data_requests
  set status = 'ready',
      parts = p_parts,
      summary = coalesce(p_summary, '{}'::jsonb),
      completed_at = now(),
      expires_at = now() + interval '7 days',
      locked_until = null,
      last_error = null
  where id = p_id and status = 'processing'
  returning * into v_request;
  if not found then
    raise exception 'This export is not being prepared.' using errcode = 'P0002';
  end if;
  perform app_private.record_audit(v_request.tenant_id, 'system', null, 'data.export_ready', 'data_request',
    p_id::text, jsonb_build_object('parts', jsonb_array_length(p_parts), 'bytes', p_summary -> 'bytes'));
  perform app_private.notify_data_export(v_request, 'data_export.ready');
end;
$$;

create or replace function app_private.finish_data_export_failure(p_request public.data_requests, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests;
begin
  update public.data_requests
  set status = 'failed', locked_until = null, completed_at = now(), last_error = left(p_error, 500)
  where id = p_request.id
  returning * into v_request;
  perform app_private.record_audit(v_request.tenant_id, 'system', null, 'data.export_failed', 'data_request',
    v_request.id::text, jsonb_build_object('error', v_request.last_error));
  perform app_private.notify_data_export(v_request, 'data_export.failed');
end;
$$;

-- A run that failed: tried again (up to 3 runs in all), else failed.
-- Returns the status it now has.
create or replace function public.fail_data_export(p_id uuid, p_error text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.data_requests;
begin
  select * into v_request from public.data_requests where id = p_id and status = 'processing' for update;
  if not found then
    raise exception 'This export is not being prepared.' using errcode = 'P0002';
  end if;
  if v_request.attempts >= 3 then
    perform app_private.finish_data_export_failure(v_request, p_error);
    return 'failed';
  end if;
  -- Tried again in 2 minutes, not straight away by the same run.
  update public.data_requests
  set locked_until = now() + interval '2 minutes', last_error = left(p_error, 500)
  where id = p_id;
  return 'processing';
end;
$$;

-- Exports past their 7 days, and failed ones, give up their stored parts:
-- returns [{ id, paths }] and marks them expired. The job deletes the objects.
create or replace function public.expire_data_exports(p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  with due as (
    select r.id, r.parts from public.data_requests r
    where r.type = 'export' and jsonb_array_length(r.parts) > 0
      and ((r.status = 'ready' and r.expires_at <= now()) or r.status = 'failed')
    order by r.requested_at
    limit least(greatest(p_limit, 1), 100)
    for update skip locked
  ), done as (
    update public.data_requests r
    set status = case when r.status = 'ready' then 'expired' else r.status end,
        parts = '[]'::jsonb
    from due
    where r.id = due.id
    returning r.id, due.parts as old_parts
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', d.id,
           'paths', (select coalesce(jsonb_agg(p ->> 'path'), '[]'::jsonb) from jsonb_array_elements(d.old_parts) p)
         )), '[]'::jsonb)
    into v_result
  from done d;
  return v_result;
end;
$$;

-- ── Storage ────────────────────────────────────────────────────────────────
-- Private, without policies: only the service role reads or writes it. Owners
-- download through /api/v1/data-exports/{id}/parts/{n} (a 5-minute signed link).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('data-exports', 'data-exports', false, 52428800, array['application/zip'])
on conflict (id) do nothing;

-- ── Notifications ──────────────────────────────────────────────────────────
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('data_export.ready', 'email', 'en',
   'Your data export is ready',
   E'The export of your business''s data is ready to download until {{expires_on}}:\n\n{{app_url}}/settings/data\n\nIt holds your customers'' details, so keep the files somewhere safe.'),
  ('data_export.ready', 'in_app', 'en',
   'Your data export is ready', 'Download it by {{expires_on}}.'),
  ('data_export.failed', 'email', 'en',
   'Your data export could not be made',
   E'We couldn''t finish the export of your business''s data. Ask for a new one, and if it fails again, contact support: {{app_url}}/settings/data'),
  ('data_export.failed', 'in_app', 'en',
   'Your data export could not be made', 'Ask for a new one, or contact support.');

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.request_data_export(uuid) from public, anon;
revoke all on function public.list_data_exports(uuid) from public, anon;
revoke all on function public.data_export_download(uuid, uuid, integer) from public, anon;
grant execute on function public.request_data_export(uuid) to authenticated;
grant execute on function public.list_data_exports(uuid) to authenticated;
grant execute on function public.data_export_download(uuid, uuid, integer) to authenticated;

revoke all on function public.claim_data_export(integer) from public, anon, authenticated;
revoke all on function public.data_export_plan(uuid) from public, anon, authenticated;
revoke all on function public.data_export_rows(uuid, text, jsonb, integer) from public, anon, authenticated;
revoke all on function public.data_export_files(uuid, timestamptz, uuid, integer) from public, anon, authenticated;
revoke all on function public.save_data_export_progress(uuid, jsonb, jsonb, integer) from public, anon, authenticated;
revoke all on function public.complete_data_export(uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.fail_data_export(uuid, text) from public, anon, authenticated;
revoke all on function public.expire_data_exports(integer) from public, anon, authenticated;
grant execute on function public.claim_data_export(integer) to service_role;
grant execute on function public.data_export_plan(uuid) to service_role;
grant execute on function public.data_export_rows(uuid, text, jsonb, integer) to service_role;
grant execute on function public.data_export_files(uuid, timestamptz, uuid, integer) to service_role;
grant execute on function public.save_data_export_progress(uuid, jsonb, jsonb, integer) to service_role;
grant execute on function public.complete_data_export(uuid, jsonb, jsonb) to service_role;
grant execute on function public.fail_data_export(uuid, text) to service_role;
grant execute on function public.expire_data_exports(integer) to service_role;

revoke all on function app_private.notify_data_export(public.data_requests, text) from public;
revoke all on function app_private.finish_data_export_failure(public.data_requests, text) from public;
