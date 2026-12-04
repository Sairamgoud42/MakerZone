-- Task 6.11: file uploads through signed URLs (FR-CORE-10, §13.4 rule 7, §21).
--
-- An upload, for a purpose (customer_document, …) and the record it belongs to:
--
--   1. prepare_file_upload() checks the permission, the record, the type and
--      the size, and picks the path: {tenant}/{module}/{folder}/{entity}/{uuid}.{ext}.
--   2. The server signs an upload URL for exactly that path (service role);
--      the browser or app sends the bytes straight to Storage.
--   3. The server checks the first bytes (MIME sniffing), then
--      register_file() records it in public.files, from the type and size
--      Storage recorded (not what the caller claims).
--
-- Members can no longer write tenant files with their own session, except
-- the branding folder (logos, Task 5.9), and can read only branding objects
-- directly. Everything else is read through short-lived signed URLs the
-- server makes after checking who may see the record. public.files rows are
-- readable per record type: branding by every member, customer files with
-- core.customer.view. Rows are written only by functions.

alter table public.files
  add column purpose text,
  add constraint files_purpose_format check (purpose is null or purpose ~ '^[a-z][a-z0-9_]*$');

comment on column public.files.purpose is
  'Why it was uploaded (app_private.file_purpose_rules), e.g. customer_document. Null for branding images.';

-- ── Rules per purpose ──────────────────────────────────────────────────────
-- entity_type: what entity_id points at; module/folder: the path; the upload
-- permission also allows removing; view_permission must match
-- readable_file_scopes() below.
create or replace function app_private.file_purpose_rules(p_purpose text)
returns table (
  entity_type text, module text, folder text, upload_permission text, view_permission text,
  mimes text[], max_bytes bigint, label text
)
language sql
immutable
set search_path = ''
as $$
  select r.entity_type, r.module, r.folder, r.upload_permission, r.view_permission,
         r.mimes, r.max_bytes, r.label
  from (values
    ('customer_document', 'customer', 'core', 'customers', 'core.customer.update', 'core.customer.view',
     array['application/pdf', 'image/png', 'image/jpeg', 'image/webp'], 10485760::bigint,  -- 10 MB
     'a PDF, PNG, JPEG or WebP file')
  ) as r (purpose, entity_type, module, folder, upload_permission, view_permission, mimes, max_bytes, label)
  where r.purpose = p_purpose;
$$;

-- The extension a type is stored under.
create or replace function app_private.file_ext_for_mime(p_mime text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_mime
    when 'application/pdf' then 'pdf'
    when 'image/png' then 'png'
    when 'image/jpeg' then 'jpg'
    when 'image/webp' then 'webp'
  end;
$$;

-- A JSON string holding a uuid, else null (the caller says what is wrong).
create or replace function app_private.json_uuid(p_value jsonb)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) <> 'string' then
    return null;
  end if;
  return (p_value #>> '{}')::uuid;
exception when invalid_text_representation then
  return null;
end;
$$;

-- The record a file belongs to exists in this business (and is not deleted).
create or replace function app_private.file_entity_exists(p_tenant_id uuid, p_entity_type text, p_entity_id uuid)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_entity_type = 'customer' then
    return exists (select 1 from public.customers
                   where tenant_id = p_tenant_id and id = p_entity_id and deleted_at is null);
  end if;
  return false;
end;
$$;

revoke all on function app_private.file_purpose_rules(text) from public;
revoke all on function app_private.file_ext_for_mime(text) from public;
revoke all on function app_private.json_uuid(jsonb) from public;
revoke all on function app_private.file_entity_exists(uuid, text, uuid) from public;

-- ── Who reads which files (set-based, §13.4 rule 10) ───────────────────────
-- (tenant, entity_type) pairs: branding for every member; customer files with
-- core.customer.view. Add a line with each new purpose's record type.
create or replace function app_private.readable_file_scopes()
returns table (tenant_id uuid, entity_type text)
language sql
stable
security definer
set search_path = ''
as $$
  select t, 'tenant_branding' from app_private.current_user_tenant_ids() t
  union all
  select t, 'customer' from app_private.tenant_ids_with_permission('core.customer.view') t;
$$;

revoke all on function app_private.readable_file_scopes() from public;
grant execute on function app_private.readable_file_scopes() to authenticated;

drop policy files_select on public.files;
create policy files_select on public.files
  for select to authenticated
  using (
    (tenant_id is null and uploaded_by = (select auth.uid()))
    or (tenant_id, entity_type) in (select s.tenant_id, s.entity_type from app_private.readable_file_scopes() s)
  );

-- Rows only through functions (register_file, set_branding_file).
drop policy files_insert on public.files;
revoke insert on public.files from authenticated;
grant select, insert, update, delete on public.files to service_role;

-- ── Storage: own-session access only to the branding folder ────────────────
drop policy tenant_files_select on storage.objects;
drop policy tenant_files_insert on storage.objects;
drop policy tenant_files_update on storage.objects;

create policy tenant_files_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'tenant-files'
    and (storage.foldername(name))[2] = 'branding'
    and (storage.foldername(name))[1] in (select t::text from app_private.current_user_tenant_ids() t)
  );
create policy tenant_files_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'tenant-files'
    and (storage.foldername(name))[2] = 'branding'
    and (storage.foldername(name))[1] in (select t::text from app_private.current_user_tenant_ids() t)
  );
create policy tenant_files_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'tenant-files'
    and (storage.foldername(name))[2] = 'branding'
    and (storage.foldername(name))[1] in (select t::text from app_private.current_user_tenant_ids() t)
  )
  with check (
    bucket_id = 'tenant-files'
    and (storage.foldername(name))[2] = 'branding'
    and (storage.foldername(name))[1] in (select t::text from app_private.current_user_tenant_ids() t)
  );

-- ── prepare_file_upload ────────────────────────────────────────────────────
-- p_data: { purpose, entity_id, mime, size }. Returns { path, max_bytes }:
-- the only path the server will sign an upload URL for.
create or replace function public.prepare_file_upload(p_tenant_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rules  record;
  v_entity uuid;
  v_mime   text := lower(btrim(p_data ->> 'mime'));
  v_size   bigint;
begin
  perform app_private.reject_unknown_keys(p_data, array['purpose', 'entity_id', 'mime', 'size']);
  select * into v_rules from app_private.file_purpose_rules(p_data ->> 'purpose');
  if not found then
    raise exception 'unknown file purpose: %', p_data ->> 'purpose' using errcode = '22023';
  end if;
  perform app_private.require_permission(p_tenant_id, v_rules.upload_permission);
  perform app_private.require_active_tenant(p_tenant_id);

  v_entity := app_private.json_uuid(p_data -> 'entity_id');
  if v_entity is null or not app_private.file_entity_exists(p_tenant_id, v_rules.entity_type, v_entity) then
    raise exception 'choose a % of this business', v_rules.entity_type using errcode = '22023';
  end if;
  if v_mime is null or v_mime <> all (v_rules.mimes) then
    raise exception 'use %', v_rules.label using errcode = '22023';
  end if;
  begin
    v_size := (p_data ->> 'size')::bigint;
  exception when others then
    v_size := null;
  end;
  if v_size is null or v_size <= 0 then
    raise exception 'the file is empty' using errcode = '22023';
  end if;
  if v_size > v_rules.max_bytes then
    raise exception 'the file must be at most % MB', v_rules.max_bytes / 1048576 using errcode = '22023';
  end if;

  return jsonb_build_object(
    'path', p_tenant_id::text || '/' || v_rules.module || '/' || v_rules.folder || '/' || v_entity::text
            || '/' || gen_random_uuid()::text || '.' || app_private.file_ext_for_mime(v_mime),
    'max_bytes', v_rules.max_bytes);
end;
$$;

-- ── register_file ──────────────────────────────────────────────────────────
-- p_data: { purpose, entity_id, path, name }. Records an uploaded object and
-- returns its file id (the same id when it is already recorded).
create or replace function public.register_file(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_rules    record;
  v_entity   uuid;
  v_path     text := p_data ->> 'path';
  v_name     text;
  v_mime     text;
  v_size     bigint;
  v_existing public.files%rowtype;
  v_id       uuid;
begin
  perform app_private.reject_unknown_keys(p_data, array['purpose', 'entity_id', 'path', 'name']);
  select * into v_rules from app_private.file_purpose_rules(p_data ->> 'purpose');
  if not found then
    raise exception 'unknown file purpose: %', p_data ->> 'purpose' using errcode = '22023';
  end if;
  perform app_private.require_permission(p_tenant_id, v_rules.upload_permission);
  perform app_private.require_active_tenant(p_tenant_id);

  v_entity := app_private.json_uuid(p_data -> 'entity_id');
  if v_entity is null or not app_private.file_entity_exists(p_tenant_id, v_rules.entity_type, v_entity) then
    raise exception 'choose a % of this business', v_rules.entity_type using errcode = '22023';
  end if;
  if v_path is null
     or v_path !~ ('^' || p_tenant_id::text || '/' || v_rules.module || '/' || v_rules.folder || '/'
                   || v_entity::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z]+$') then
    raise exception 'upload the file to the path prepare_file_upload gave' using errcode = '22023';
  end if;

  select * into v_existing from public.files where bucket = 'tenant-files' and path = v_path;
  if found then
    if v_existing.tenant_id = p_tenant_id and v_existing.entity_id = v_entity and v_existing.deleted_at is null then
      return v_existing.id;
    end if;
    raise exception 'this upload is already recorded' using errcode = '22023';
  end if;

  select o.metadata ->> 'mimetype', (o.metadata ->> 'size')::bigint
    into v_mime, v_size
  from storage.objects o
  where o.bucket_id = 'tenant-files' and o.name = v_path;
  if not found then
    raise exception 'the uploaded file was not found' using errcode = 'P0002';
  end if;
  v_mime := lower(split_part(v_mime, ';', 1));
  if v_mime is null or v_mime <> all (v_rules.mimes)
     or app_private.file_ext_for_mime(v_mime) <> substring(v_path from '\.([a-z]+)$') then
    raise exception 'use %', v_rules.label using errcode = '22023';
  end if;
  if v_size is null or v_size <= 0 then
    raise exception 'the file is empty' using errcode = '22023';
  end if;
  if v_size > v_rules.max_bytes then
    raise exception 'the file must be at most % MB', v_rules.max_bytes / 1048576 using errcode = '22023';
  end if;

  -- The name as shown: no folders, no control characters, at most 200 characters.
  v_name := left(btrim(regexp_replace(regexp_replace(coalesce(p_data ->> 'name', ''), '^.*[\\/]', ''),
                                      '[[:cntrl:]]', '', 'g')), 200);

  insert into public.files (tenant_id, bucket, path, original_name, mime, size_bytes,
                            entity_type, entity_id, purpose, uploaded_by)
  values (p_tenant_id, 'tenant-files', v_path, nullif(v_name, ''), v_mime, v_size,
          v_rules.entity_type, v_entity, p_data ->> 'purpose', v_user)
  returning id into v_id;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'file.uploaded', 'file', v_id::text,
    jsonb_build_object('purpose', p_data ->> 'purpose', 'entity_type', v_rules.entity_type,
      'entity_id', v_entity, 'name', nullif(v_name, ''), 'mime', v_mime, 'size_bytes', v_size));
  return v_id;
end;
$$;

-- ── remove_file ────────────────────────────────────────────────────────────
-- Soft delete; the storage object is removed by the cleanup job (§24).
-- Branding images are changed from the branding settings instead.
create or replace function public.remove_file(p_file_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := (select auth.uid());
  v_file  public.files%rowtype;
  v_rules record;
begin
  select * into v_file from public.files where id = p_file_id and tenant_id is not null for update;
  if not found or v_file.tenant_id not in (select app_private.current_user_tenant_ids()) then
    raise exception 'file not found' using errcode = 'P0002';
  end if;
  select * into v_rules from app_private.file_purpose_rules(v_file.purpose);
  if not found then
    raise exception 'this file is managed elsewhere (e.g. branding settings)' using errcode = '22023';
  end if;
  perform app_private.require_permission(v_file.tenant_id, v_rules.upload_permission);
  perform app_private.require_active_tenant(v_file.tenant_id);
  if v_file.deleted_at is not null then
    return;
  end if;

  update public.files set deleted_at = now() where id = v_file.id;
  perform app_private.record_audit(v_file.tenant_id, 'user', v_user, 'file.deleted', 'file', v_file.id::text,
    jsonb_build_object('purpose', v_file.purpose, 'entity_type', v_file.entity_type,
      'entity_id', v_file.entity_id, 'name', v_file.original_name));
end;
$$;

revoke all on function public.prepare_file_upload(uuid, jsonb) from public, anon;
revoke all on function public.register_file(uuid, jsonb) from public, anon;
revoke all on function public.remove_file(uuid) from public, anon;
grant execute on function public.prepare_file_upload(uuid, jsonb) to authenticated;
grant execute on function public.register_file(uuid, jsonb) to authenticated;
grant execute on function public.remove_file(uuid) to authenticated;
