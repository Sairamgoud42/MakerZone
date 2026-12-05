-- Task 6.13: usage counters wired (§8.B, §16): customers, users, branches and
-- file storage, counted live and held to the plan's hard limits.
--
--   customers  counted live (6.1); create_customer refuses at the limit (MZ016)
--   branches   counted live; create / reactivate refuse at the limit (MZ012)
--   users      counted live; reactivating a member already refused at the
--              limit; now inviting and accepting an invitation do too (MZ016)
--   storage    now counted live: the size of the business's live files.
--              prepare_file_upload refuses an upload that would go over the
--              limit, and a trigger on public.files checks again whenever a
--              file is recorded (register_file, set_branding_file), so two
--              uploads at once can't both squeeze in (MZ016).
--
-- current_usage() feeds the access guard, the subscription page, Super Admin's
-- entitlements view and usage alerts, so storage now shows everywhere.

-- Sum of a business's live files, read from the index alone.
create index files_tenant_live_size_idx on public.files (tenant_id) include (size_bytes)
  where deleted_at is null;

-- ── current_usage: storage counted live ────────────────────────────────────
create or replace function app_private.current_usage(p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with month as (
    select to_char(now() at time zone coalesce(
      (select s.timezone from public.tenant_settings s where s.tenant_id = p_tenant_id), 'Asia/Kolkata'),
      'YYYY-MM') as period
  )
  select coalesce(jsonb_object_agg(m.key, u.used), '{}'::jsonb)
  from platform.usage_metrics m
  cross join month
  cross join lateral (
    select case m.key
      when 'users' then (select count(*) from public.tenant_users tu
                         where tu.tenant_id = p_tenant_id and tu.status = 'active')
      when 'branches' then (select count(*) from public.tenant_branches b
                            where b.tenant_id = p_tenant_id and b.is_active)
      when 'active_modules' then (select count(*) from public.tenant_modules tm
                                  where tm.tenant_id = p_tenant_id and tm.is_enabled)
      when 'customers' then (select count(*) from public.customers c
                             where c.tenant_id = p_tenant_id and c.deleted_at is null)
      when 'storage_bytes' then (select coalesce(sum(f.size_bytes), 0) from public.files f
                                 where f.tenant_id = p_tenant_id and f.deleted_at is null)
      else (select uc.used from public.usage_counters uc
            where uc.tenant_id = p_tenant_id and uc.metric_key = m.key
              and uc.period = case when m.type = 'period' then month.period else 'all' end)
    end as used
  ) u
  where u.used is not null
$$;

-- ── Storage limit ──────────────────────────────────────────────────────────
-- "1 GB", "500 MB", "512 KB": plan limits as people read them.
create or replace function app_private.format_bytes(p_bytes bigint)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_value numeric;
  v_unit  text;
begin
  if p_bytes >= 1073741824 then
    v_value := round(p_bytes / 1073741824.0, 1); v_unit := 'GB';
  elsif p_bytes >= 1048576 then
    v_value := round(p_bytes / 1048576.0, 1); v_unit := 'MB';
  elsif p_bytes >= 1024 then
    v_value := round(p_bytes / 1024.0); v_unit := 'KB';
  else
    return p_bytes || ' B';
  end if;
  -- 10.0 → "10", 1.5 → "1.5"
  return case when v_value = trunc(v_value) then trunc(v_value)::bigint::text else v_value::text end
         || ' ' || v_unit;
end;
$$;

-- Raises MZ016 when adding p_add bytes would go over the strictest hard limit.
-- detail: { metric, limit, used }. No limit = unlimited.
create or replace function app_private.check_storage_limit(p_tenant_id uuid, p_add bigint)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit bigint;
  v_used  bigint;
begin
  select min((te.limits -> 'storage_bytes' ->> 'hard')::bigint) into v_limit
  from public.tenant_entitlements te
  where te.tenant_id = p_tenant_id and te.limits -> 'storage_bytes' ->> 'hard' is not null;
  if v_limit is null then
    return;
  end if;
  select coalesce(sum(size_bytes), 0) into v_used
  from public.files where tenant_id = p_tenant_id and deleted_at is null;
  if v_used + coalesce(p_add, 0) > v_limit then
    raise exception 'your plan allows % of file storage', app_private.format_bytes(v_limit)
      using errcode = 'MZ016',
            detail = json_build_object('metric', 'storage_bytes', 'limit', v_limit, 'used', v_used)::text;
  end if;
end;
$$;

-- Whatever records a file, the limit holds. One at a time per business, so
-- two uploads at once can't both fit in the last space.
create or replace function app_private.files_storage_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.tenant_id is not null and new.deleted_at is null then
    perform 1 from public.tenants where id = new.tenant_id for update;
    perform app_private.check_storage_limit(new.tenant_id, new.size_bytes);
  end if;
  return new;
end;
$$;

revoke all on function app_private.format_bytes(bigint) from public;
revoke all on function app_private.check_storage_limit(uuid, bigint) from public;
revoke all on function app_private.files_storage_limit() from public;

create trigger files_storage_limit
  before insert on public.files
  for each row execute function app_private.files_storage_limit();

-- prepare_file_upload: as in 20261204090000, and refused up front when the
-- upload would go over the storage limit (before any bytes are sent).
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
  perform app_private.check_storage_limit(p_tenant_id, v_size);

  return jsonb_build_object(
    'path', p_tenant_id::text || '/' || v_rules.module || '/' || v_rules.folder || '/' || v_entity::text
            || '/' || gen_random_uuid()::text || '.' || app_private.file_ext_for_mime(v_mime),
    'max_bytes', v_rules.max_bytes);
end;
$$;

-- ── Users limit on invitations ─────────────────────────────────────────────
-- create_invitation: as in 20261130114843, refused when the active members
-- already fill the plan (check_user_limit, MZ016).
create or replace function public.create_invitation(
  p_tenant_id    uuid,
  p_email        text,
  p_role_ids     uuid[],
  p_branch_ids   uuid[],
  p_all_branches boolean,
  p_token_hash   text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user       uuid := (select auth.uid());
  v_email      text := lower(btrim(p_email));
  v_inviter    public.tenant_users%rowtype;
  v_invitation uuid;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if not exists (
    select 1 from app_private.user_permission_keys(v_user, p_tenant_id) k
    where k = 'business_admin.user.create'
  ) then
    raise exception 'you cannot invite users to this business' using errcode = '42501';
  end if;
  if not exists (select 1 from public.tenants where id = p_tenant_id and status = 'active') then
    raise exception 'this business is not active' using errcode = 'MZ005';
  end if;

  select * into v_inviter from public.tenant_users
  where tenant_id = p_tenant_id and user_id = v_user and status = 'active';

  if exists (
    select 1 from public.tenant_users tu join auth.users u on u.id = tu.user_id
    where tu.tenant_id = p_tenant_id and tu.status = 'active' and lower(u.email) = v_email
  ) then
    raise exception '% is already a member', v_email using errcode = 'MZ006';
  end if;
  perform app_private.check_user_limit(p_tenant_id);

  -- Roles: at least one, all of this tenant, never Owner (§15.1: ownership is transferred).
  if coalesce(cardinality(p_role_ids), 0) = 0 then
    raise exception 'choose at least one role' using errcode = 'MZ011';
  end if;
  if exists (
    select r from unnest(p_role_ids) r
    except select id from public.roles where tenant_id = p_tenant_id
  ) then
    raise exception 'unknown role' using errcode = '23503';
  end if;
  if exists (select 1 from public.roles where id = any (p_role_ids) and key = 'owner') then
    raise exception 'the owner role cannot be given by invitation' using errcode = 'MZ007';
  end if;
  -- Nobody can grant permissions they do not hold (§15.1).
  if exists (
    select rp.permission_key from public.role_permissions rp
    where rp.tenant_id = p_tenant_id and rp.role_id = any (p_role_ids)
    except select k from app_private.user_permission_keys(v_user, p_tenant_id) k
  ) then
    raise exception 'you cannot grant permissions you do not hold' using errcode = '42501';
  end if;

  -- Branch scope: all branches, or at least one branch of this tenant.
  if not coalesce(p_all_branches, false) then
    if coalesce(cardinality(p_branch_ids), 0) = 0 then
      raise exception 'choose all branches or at least one branch' using errcode = 'MZ011';
    end if;
    if exists (
      select b from unnest(p_branch_ids) b
      except select id from public.tenant_branches where tenant_id = p_tenant_id and is_active
    ) then
      raise exception 'unknown branch' using errcode = '23503';
    end if;
  end if;
  -- A branch-scoped inviter can only invite into their own branches.
  if not v_inviter.all_branches and (
    coalesce(p_all_branches, false)
    or exists (
      select b from unnest(p_branch_ids) b
      except select branch_id from public.tenant_user_branches where tenant_user_id = v_inviter.id
    )
  ) then
    raise exception 'you can only invite to your own branches' using errcode = '42501';
  end if;

  insert into public.invitations
    (tenant_id, email, role_ids, branch_ids, all_branches, token_hash, invited_by)
  values
    (p_tenant_id, v_email, p_role_ids,
     case when coalesce(p_all_branches, false) then '{}'::uuid[] else p_branch_ids end,
     coalesce(p_all_branches, false), p_token_hash, v_user)
  returning id into v_invitation;

  perform app_private.record_audit(
    p_tenant_id, 'user', v_user, 'invitation.created', 'invitation', v_invitation::text,
    jsonb_build_object('after', jsonb_build_object(
      'email', v_email, 'role_ids', to_jsonb(p_role_ids), 'all_branches', coalesce(p_all_branches, false)))
  );
  return app_private.invitation_email_details(v_invitation);
end;
$$;

-- accept_invitation: as in 20261130114843, refused when joining would go over
-- the plan's active users (an invitation sent earlier may be accepted later).
create or replace function public.accept_invitation(p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := (select auth.uid());
  v_user_row  record;
  v_inv       public.invitations%rowtype;
  v_member    public.tenant_users%rowtype;
  v_known     boolean;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select email, email_confirmed_at into v_user_row from auth.users where id = v_user;

  select * into v_inv from public.invitations where token_hash = p_token_hash for update;
  if not found then
    raise exception 'invitation not found' using errcode = 'P0002';
  end if;
  if v_inv.status <> 'pending' then
    raise exception 'the invitation is %', v_inv.status using errcode = 'MZ008';
  end if;
  if v_inv.expires_at <= now() then
    raise exception 'the invitation has expired' using errcode = 'MZ004';
  end if;
  if lower(v_user_row.email) is distinct from v_inv.email::text then
    raise exception 'this invitation is for another email address' using errcode = 'MZ009';
  end if;
  if v_user_row.email_confirmed_at is null then
    raise exception 'confirm your email address first' using errcode = 'MZ010';
  end if;
  if not exists (select 1 from public.tenants where id = v_inv.tenant_id and status = 'active') then
    raise exception 'this business is not active' using errcode = 'MZ005';
  end if;

  select * into v_member from public.tenant_users
  where tenant_id = v_inv.tenant_id and user_id = v_user for update;
  -- Kept: the PERFORM below resets FOUND.
  v_known := found;

  if v_known and v_member.status = 'active' then
    null; -- already a member: just close the invitation below
  else
    perform app_private.check_user_limit(v_inv.tenant_id);
    if v_known then
      -- Former, suspended or invited member: the invitation defines the new access.
      update public.tenant_users
         set status = 'active', status_changed_at = now(), all_branches = v_inv.all_branches,
             joined_at = coalesce(joined_at, now()), invited_by = v_inv.invited_by, updated_by = v_user
       where id = v_member.id
      returning * into v_member;
      delete from public.user_roles where tenant_user_id = v_member.id;
      delete from public.tenant_user_branches where tenant_user_id = v_member.id;
    else
      insert into public.tenant_users
        (tenant_id, user_id, status, is_owner, all_branches, invited_by, joined_at, created_by, updated_by)
      values
        (v_inv.tenant_id, v_user, 'active', false, v_inv.all_branches, v_inv.invited_by, now(), v_user, v_user)
      returning * into v_member;
    end if;

    -- Roles and branches that still exist (the owner role is never granted here).
    insert into public.user_roles (tenant_id, tenant_user_id, role_id, created_by)
    select v_inv.tenant_id, v_member.id, r.id, v_inv.invited_by
    from public.roles r
    where r.tenant_id = v_inv.tenant_id and r.id = any (v_inv.role_ids) and r.key <> 'owner';

    if not v_inv.all_branches then
      insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id, created_by)
      select v_inv.tenant_id, v_member.id, b.id, v_inv.invited_by
      from public.tenant_branches b
      where b.tenant_id = v_inv.tenant_id and b.id = any (v_inv.branch_ids) and b.is_active;
    end if;
  end if;

  update public.invitations
     set status = 'accepted', accepted_at = now(), accepted_by = v_user
   where id = v_inv.id;

  perform app_private.record_audit(
    v_inv.tenant_id, 'user', v_user, 'invitation.accepted', 'invitation', v_inv.id::text,
    jsonb_build_object('after', jsonb_build_object('tenant_user_id', v_member.id)));
  return v_inv.tenant_id;
end;
$$;
