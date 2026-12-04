-- Task 6.12: import / export framework v1 (§8.E) for customers and services.
--
-- An import is a job:
--   1. The server reads the uploaded CSV / Excel file, checks every row
--      (the same schemas as the forms) and stores the preview:
--      create_import_job() keeps the rows that are ready (as the input of
--      create_customer / create_service) and every problem found.
--   2. commit_import_job() imports the ready rows in one transaction, each
--      through the same function the app uses (permissions, duplicates, the
--      plan's limits, audit), so a row the database refuses is reported
--      with the others instead of being half-imported. The job records the
--      result in the same transaction: an import is never committed without
--      its result. Committing a job twice returns the first result.
-- Exports are downloaded directly; record_export() audits each one.

create table public.import_jobs (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id) on delete restrict,
  entity         text not null,
  file_name      text,
  status         text not null default 'validated',
  rows_total     integer not null,
  rows_succeeded integer not null default 0,
  rows_failed    integer not null default 0,
  -- Ready rows: [{ "line": 2, "data": { …create input… }, "category": "Hair" }].
  -- Cleared once the job is committed or cancelled.
  rows           jsonb,
  -- Problems: [{ "line": 3, "column": "Phone", "message": "…" }] (preview and commit).
  errors         jsonb not null default '[]'::jsonb,
  -- For lists, without reading the arrays.
  ready_count    integer not null generated always as (coalesce(jsonb_array_length(rows), 0)) stored,
  problem_count  integer not null generated always as (jsonb_array_length(errors)) stored,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  completed_at   timestamptz,

  constraint import_jobs_tenant_id_id_key unique (tenant_id, id),
  constraint import_jobs_entity_check check (entity in ('customers', 'services')),
  constraint import_jobs_status_check check (
    status in ('validated', 'completed', 'partially_completed', 'failed', 'cancelled')),
  constraint import_jobs_counts check (
    rows_total >= 0 and rows_succeeded >= 0 and rows_failed >= 0
    and rows_succeeded + rows_failed <= rows_total),
  constraint import_jobs_rows_array check (rows is null or jsonb_typeof(rows) = 'array'),
  constraint import_jobs_errors_array check (jsonb_typeof(errors) = 'array'),
  constraint import_jobs_file_name_length check (file_name is null or char_length(file_name) <= 255)
);

create index import_jobs_tenant_created_idx on public.import_jobs (tenant_id, created_at desc);

comment on table public.import_jobs is
  'Imports of customers and services (§8.E): preview, result and problems. Written only by functions.';

alter table public.import_jobs enable row level security;
revoke all on public.import_jobs from authenticated, anon;
grant select on public.import_jobs to authenticated;
grant select, insert, update, delete on public.import_jobs to service_role;
create policy import_jobs_select_permitted on public.import_jobs
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('core.import_export.view')));

-- ── Permissions per entity ─────────────────────────────────────────────────
-- Importing needs core.import_export.create and the right to create the records.
create or replace function app_private.require_import_permission(p_tenant_id uuid, p_entity text)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  perform app_private.require_permission(p_tenant_id, 'core.import_export.create');
  if p_entity = 'customers' then
    perform app_private.require_permission(p_tenant_id, 'core.customer.create');
  elsif p_entity = 'services' then
    -- The catalogue is business-wide: all branches (as create_service).
    perform app_private.require_branch_permission(p_tenant_id, 'core.service.create');
  else
    raise exception 'unknown import: %', p_entity using errcode = '22023';
  end if;
end;
$$;

revoke all on function app_private.require_import_permission(uuid, text) from public;

-- A database refusal, as shown in the error report.
create or replace function app_private.import_error_message(p_state text, p_message text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_state = '23505' then 'this duplicates a record that already exists'
    when p_state = '23514' then 'a value is not allowed here'
    when p_state like '22%' or p_state like 'MZ%' or p_state = 'P0002' then p_message
    else 'this row could not be imported'
  end;
$$;

revoke all on function app_private.import_error_message(text, text) from public;

-- ── create_import_job ──────────────────────────────────────────────────────
-- p_data: { entity, file_name, rows_total, rows, errors } (see the table).
create or replace function public.create_import_job(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_entity text := p_data ->> 'entity';
  v_rows   jsonb := coalesce(p_data -> 'rows', '[]'::jsonb);
  v_errors jsonb := coalesce(p_data -> 'errors', '[]'::jsonb);
  v_total  integer;
  v_id     uuid;
begin
  perform app_private.reject_unknown_keys(p_data, array['entity', 'file_name', 'rows_total', 'rows', 'errors']);
  perform app_private.require_import_permission(p_tenant_id, v_entity);
  perform app_private.require_active_tenant(p_tenant_id);

  if jsonb_typeof(v_rows) <> 'array' or jsonb_typeof(v_errors) <> 'array' then
    raise exception 'rows and errors must be arrays' using errcode = '22023';
  end if;
  if jsonb_array_length(v_rows) > 1000 then
    raise exception 'import at most 1000 rows at a time' using errcode = '22023';
  end if;
  begin
    v_total := (p_data ->> 'rows_total')::integer;
  exception when others then
    v_total := null;
  end;
  if v_total is null or v_total < jsonb_array_length(v_rows) or v_total > 100000 then
    raise exception 'rows_total must count every row of the file' using errcode = '22023';
  end if;

  insert into public.import_jobs (tenant_id, entity, file_name, rows_total, rows, errors, created_by)
  values (p_tenant_id, v_entity, left(nullif(btrim(p_data ->> 'file_name'), ''), 255), v_total,
          v_rows, v_errors, v_user)
  returning id into v_id;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'import.checked', 'import_job', v_id::text,
    jsonb_build_object('entity', v_entity, 'file_name', p_data ->> 'file_name', 'rows_total', v_total,
      'rows_ready', jsonb_array_length(v_rows)));
  return v_id;
end;
$$;

-- ── commit_import_job ──────────────────────────────────────────────────────
-- Imports the ready rows; returns { status, rows_total, rows_succeeded, rows_failed }.
create or replace function public.commit_import_job(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user       uuid := (select auth.uid());
  v_job        public.import_jobs%rowtype;
  v_row        jsonb;
  v_line       integer;
  v_category   text;
  v_categories jsonb := '{}'::jsonb;
  v_cat_id     uuid;
  v_done       integer := 0;
  v_failed     integer := 0;
  v_errors     jsonb := '[]'::jsonb;
  v_status     text;
begin
  select * into v_job from public.import_jobs where id = p_job_id for update;
  if not found or v_job.tenant_id not in (select app_private.current_user_tenant_ids()) then
    raise exception 'import not found' using errcode = 'P0002';
  end if;
  perform app_private.require_import_permission(v_job.tenant_id, v_job.entity);
  perform app_private.require_active_tenant(v_job.tenant_id);

  if v_job.status <> 'validated' then
    if v_job.status = 'cancelled' then
      raise exception 'this import was cancelled' using errcode = '22023';
    end if;
    return jsonb_build_object('status', v_job.status, 'rows_total', v_job.rows_total,
      'rows_succeeded', v_job.rows_succeeded, 'rows_failed', v_job.rows_failed);
  end if;

  for v_row in select e from jsonb_array_elements(coalesce(v_job.rows, '[]'::jsonb)) as t (e) loop
    v_line := (v_row ->> 'line')::integer;
    begin
      if v_job.entity = 'customers' then
        perform public.create_customer(v_job.tenant_id,
          (v_row -> 'data') || jsonb_build_object('source', 'import'));
      else
        -- Categories by name: an existing one, or created once for the whole import.
        v_cat_id := null;
        v_category := nullif(btrim(v_row ->> 'category'), '');
        if v_category is not null then
          v_cat_id := (v_categories ->> lower(v_category))::uuid;
          if v_cat_id is null then
            select id into v_cat_id from public.service_categories
            where tenant_id = v_job.tenant_id and deleted_at is null and lower(name) = lower(v_category)
            order by sort limit 1;
            if v_cat_id is null then
              v_cat_id := public.create_service_category(v_job.tenant_id, v_category);
            end if;
            v_categories := v_categories || jsonb_build_object(lower(v_category), v_cat_id);
          end if;
        end if;
        perform public.create_service(v_job.tenant_id,
          (v_row -> 'data') || jsonb_build_object('category_id', v_cat_id));
      end if;
      v_done := v_done + 1;
    exception when others then
      -- Only this row is undone (a category it created goes with it).
      v_failed := v_failed + 1;
      v_errors := v_errors || jsonb_build_array(jsonb_build_object(
        'line', v_line, 'column', null, 'message', app_private.import_error_message(sqlstate, sqlerrm)));
      if v_category is not null and v_categories ? lower(v_category)
         and not exists (select 1 from public.service_categories where id = v_cat_id) then
        v_categories := v_categories - lower(v_category);
      end if;
    end;
  end loop;

  -- Rows refused in the preview count as failed too.
  v_failed := v_job.rows_total - v_done;
  v_status := case when v_done = 0 then 'failed' when v_failed = 0 then 'completed' else 'partially_completed' end;
  update public.import_jobs set
    status = v_status,
    rows_succeeded = v_done,
    rows_failed = v_failed,
    errors = v_job.errors || v_errors,
    rows = null,
    completed_at = now()
  where id = v_job.id;

  perform app_private.record_audit(v_job.tenant_id, 'user', v_user, 'import.completed', 'import_job',
    v_job.id::text, jsonb_build_object('entity', v_job.entity, 'status', v_status,
      'rows_total', v_job.rows_total, 'rows_succeeded', v_done, 'rows_failed', v_failed));
  return jsonb_build_object('status', v_status, 'rows_total', v_job.rows_total,
    'rows_succeeded', v_done, 'rows_failed', v_failed);
end;
$$;

-- ── cancel_import_job ──────────────────────────────────────────────────────
create or replace function public.cancel_import_job(p_job_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.import_jobs%rowtype;
begin
  select * into v_job from public.import_jobs where id = p_job_id for update;
  if not found or v_job.tenant_id not in (select app_private.current_user_tenant_ids()) then
    raise exception 'import not found' using errcode = 'P0002';
  end if;
  perform app_private.require_permission(v_job.tenant_id, 'core.import_export.create');
  if v_job.status = 'cancelled' then
    return;
  end if;
  if v_job.status <> 'validated' then
    raise exception 'this import has already run' using errcode = '22023';
  end if;
  update public.import_jobs set status = 'cancelled', rows = null, completed_at = now() where id = v_job.id;
end;
$$;

-- ── find_existing_keys ─────────────────────────────────────────────────────
-- For the preview: which of these values already belong to a record.
--   customers: { phones: [], emails: [], codes: [] } → the same keys, matches only
--   services:  { names: [] } → { names: [lower-cased matches] }
create or replace function public.find_existing_keys(p_tenant_id uuid, p_entity text, p_values jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_list text[];
begin
  perform app_private.require_import_permission(p_tenant_id, p_entity);
  if p_entity = 'customers' then
    return jsonb_build_object(
      'phones', coalesce((select jsonb_agg(distinct c.phone_e164) from public.customers c
        where c.tenant_id = p_tenant_id and c.deleted_at is null
          and c.phone_e164 in (select jsonb_array_elements_text(coalesce(p_values -> 'phones', '[]')))), '[]'),
      'emails', coalesce((select jsonb_agg(distinct c.email::text) from public.customers c
        where c.tenant_id = p_tenant_id and c.deleted_at is null
          and lower(c.email::text) in (select lower(jsonb_array_elements_text(coalesce(p_values -> 'emails', '[]'))))), '[]'),
      'codes', coalesce((select jsonb_agg(distinct c.code) from public.customers c
        where c.tenant_id = p_tenant_id and c.deleted_at is null
          and c.code in (select jsonb_array_elements_text(coalesce(p_values -> 'codes', '[]')))), '[]'));
  end if;
  select array_agg(lower(v)) into v_list from jsonb_array_elements_text(coalesce(p_values -> 'names', '[]')) v;
  return jsonb_build_object('names', coalesce((select jsonb_agg(distinct lower(s.name)) from public.services s
    where s.tenant_id = p_tenant_id and s.deleted_at is null and lower(s.name) = any (v_list)), '[]'));
end;
$$;

-- ── record_export ──────────────────────────────────────────────────────────
-- Checks who may export and audits it (customer lists hold personal data).
create or replace function public.record_export(p_tenant_id uuid, p_entity text, p_format text, p_rows integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  perform app_private.require_permission(p_tenant_id, 'core.import_export.export');
  if p_entity = 'customers' then
    perform app_private.require_permission(p_tenant_id, 'core.customer.view');
  elsif p_entity = 'services' then
    perform app_private.require_permission(p_tenant_id, 'core.service.view');
  else
    raise exception 'unknown export: %', p_entity using errcode = '22023';
  end if;
  if p_format is null or p_format not in ('csv', 'xlsx') then
    raise exception 'export as csv or xlsx' using errcode = '22023';
  end if;
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'data.exported', p_entity, null,
    jsonb_build_object('format', p_format, 'rows', p_rows));
end;
$$;

revoke all on function public.create_import_job(uuid, jsonb) from public, anon;
revoke all on function public.commit_import_job(uuid) from public, anon;
revoke all on function public.cancel_import_job(uuid) from public, anon;
revoke all on function public.find_existing_keys(uuid, text, jsonb) from public, anon;
revoke all on function public.record_export(uuid, text, text, integer) from public, anon;
grant execute on function public.create_import_job(uuid, jsonb) to authenticated;
grant execute on function public.commit_import_job(uuid) to authenticated;
grant execute on function public.cancel_import_job(uuid) to authenticated;
grant execute on function public.find_existing_keys(uuid, text, jsonb) to authenticated;
grant execute on function public.record_export(uuid, text, text, integer) to authenticated;
