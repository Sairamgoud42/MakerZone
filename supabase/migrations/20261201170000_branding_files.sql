-- Task 5.9: logo and favicon (FR-BA-03).
--
-- The browser uploads the image straight into the private tenant-files bucket
-- at {tenant_id}/branding/{kind}/{uuid}.{ext} (the storage policy already
-- limits members to their own tenant's folder). set_branding_file() then
-- attaches it: it checks the permission, the path, and the type and size the
-- storage API recorded for the object (not what the caller claims), records
-- it in public.files and points tenant_branding at it. The file it replaces
-- is soft-deleted; a cleanup job removes the storage object later (§24).
--
-- Only PNG / JPEG / WebP (and ICO for the favicon): no SVG, which can carry
-- script (no custom HTML/CSS/JS in branding, §18.3).

-- ── rules per kind ─────────────────────────────────────────────────────────
-- { mimes: text[], exts: text[], max_bytes: bigint }, null for an unknown kind.
create or replace function app_private.branding_file_rules(p_kind text)
returns table (mimes text[], exts text[], max_bytes bigint)
language sql
immutable
set search_path = ''
as $$
  select r.mimes, r.exts, r.max_bytes
  from (values
    ('logo',    array['image/png', 'image/jpeg', 'image/webp'],
                array['png', 'jpg', 'jpeg', 'webp'], 1048576::bigint),     -- 1 MB
    ('favicon', array['image/png', 'image/x-icon', 'image/vnd.microsoft.icon'],
                array['png', 'ico'], 262144::bigint)                        -- 256 KB
  ) as r (kind, mimes, exts, max_bytes)
  where r.kind = p_kind;
$$;

revoke all on function app_private.branding_file_rules(text) from public;

-- ── set_branding_file ──────────────────────────────────────────────────────
-- Returns the new file id.
create or replace function public.set_branding_file(p_tenant_id uuid, p_kind text, p_path text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_rules   record;
  v_ext     text;
  v_mime    text;
  v_size    bigint;
  v_before  uuid;
  v_file_id uuid;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'business_admin.settings.update');
  perform app_private.require_active_tenant(p_tenant_id);

  select * into v_rules from app_private.branding_file_rules(p_kind);
  if not found then
    raise exception 'unknown branding file: %', p_kind using errcode = '22023';
  end if;

  v_ext := lower(substring(p_path from '\.([A-Za-z0-9]+)$'));
  if p_path is null
     or p_path !~ ('^' || p_tenant_id::text || '/branding/' || p_kind
                   || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9]+$')
     or v_ext <> all (v_rules.exts) then
    raise exception 'upload the file to %/branding/%/<uuid>.<%>', p_tenant_id, p_kind,
      array_to_string(v_rules.exts, '|') using errcode = '22023';
  end if;

  select o.metadata ->> 'mimetype', (o.metadata ->> 'size')::bigint
    into v_mime, v_size
  from storage.objects o
  where o.bucket_id = 'tenant-files' and o.name = p_path;
  if not found then
    raise exception 'the uploaded file was not found' using errcode = 'P0002';
  end if;

  if v_mime is null or v_mime <> all (v_rules.mimes) then
    raise exception 'use a % image', case p_kind when 'logo' then 'PNG, JPEG or WebP' else 'PNG or ICO' end
      using errcode = '22023';
  end if;
  if v_size is null or v_size <= 0 or v_size > v_rules.max_bytes then
    raise exception 'the image must be at most %',
      case when v_rules.max_bytes >= 1048576 then (v_rules.max_bytes / 1048576) || ' MB'
           else (v_rules.max_bytes / 1024) || ' KB' end
      using errcode = '22023';
  end if;

  select case p_kind when 'logo' then b.logo_file_id else b.favicon_file_id end
    into v_before
  from public.tenant_branding b
  where b.tenant_id = p_tenant_id
  for update;
  if not found then
    raise exception 'branding not found' using errcode = 'P0002';
  end if;

  insert into public.files (tenant_id, bucket, path, original_name, mime, size_bytes,
                            entity_type, entity_id, uploaded_by)
  values (p_tenant_id, 'tenant-files', p_path, null, v_mime, v_size,
          'tenant_branding', p_tenant_id, v_user)
  returning id into v_file_id;

  update public.tenant_branding b set
    logo_file_id    = case when p_kind = 'logo' then v_file_id else b.logo_file_id end,
    favicon_file_id = case when p_kind = 'favicon' then v_file_id else b.favicon_file_id end,
    updated_by      = v_user
  where b.tenant_id = p_tenant_id;

  update public.files set deleted_at = now()
  where id = v_before and tenant_id = p_tenant_id and deleted_at is null;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'branding.file_changed', 'tenant',
    p_tenant_id::text, jsonb_build_object('kind', p_kind, 'before', v_before, 'after', v_file_id));

  return v_file_id;
end;
$$;

-- ── remove_branding_file ───────────────────────────────────────────────────
create or replace function public.remove_branding_file(p_tenant_id uuid, p_kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before uuid;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'business_admin.settings.update');
  perform app_private.require_active_tenant(p_tenant_id);
  if p_kind is null or p_kind not in ('logo', 'favicon') then
    raise exception 'unknown branding file: %', p_kind using errcode = '22023';
  end if;

  select case p_kind when 'logo' then b.logo_file_id else b.favicon_file_id end
    into v_before
  from public.tenant_branding b
  where b.tenant_id = p_tenant_id
  for update;
  if not found then
    raise exception 'branding not found' using errcode = 'P0002';
  end if;
  if v_before is null then
    return;
  end if;

  update public.tenant_branding b set
    logo_file_id    = case when p_kind = 'logo' then null else b.logo_file_id end,
    favicon_file_id = case when p_kind = 'favicon' then null else b.favicon_file_id end,
    updated_by      = v_user
  where b.tenant_id = p_tenant_id;

  update public.files set deleted_at = now()
  where id = v_before and tenant_id = p_tenant_id and deleted_at is null;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'branding.file_changed', 'tenant',
    p_tenant_id::text, jsonb_build_object('kind', p_kind, 'before', v_before, 'after', null));
end;
$$;

revoke all on function public.set_branding_file(uuid, text, text) from public, anon;
revoke all on function public.remove_branding_file(uuid, text) from public, anon;
grant execute on function public.set_branding_file(uuid, text, text) to authenticated;
grant execute on function public.remove_branding_file(uuid, text) to authenticated;
