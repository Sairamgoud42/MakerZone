-- Phase 3 · Task 3.4: invitations (FR-BA-06) — create, resend, revoke, preview, accept.
--
-- The token itself is never stored: the server generates it, keeps only its
-- SHA-256 hash here, and puts the token in the email link.
--
-- Error codes (mapped in src/modules/tenants/services/invitations.ts):
--   28000 not signed in · 42501 not allowed (missing permission, granting more
--   than you hold, branch scope) · 23503 unknown role / branch · 23505 already
--   invited (pending) · P0002 not found
--   MZ003 resend too soon / too often · MZ004 expired · MZ005 business not active
--   MZ006 already a member · MZ007 owner role cannot be invited · MZ008 not pending
--   MZ009 email does not match · MZ010 email not confirmed · MZ011 no role / branch given

-- ── Helpers ────────────────────────────────────────────────────────────────
-- Effective permissions of a user in a tenant (union over roles, §15.1).
create or replace function app_private.user_permission_keys(p_user_id uuid, p_tenant_id uuid)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select distinct rp.permission_key
  from public.tenant_users tu
  join public.user_roles ur on ur.tenant_id = tu.tenant_id and ur.tenant_user_id = tu.id
  join public.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
  where tu.user_id = p_user_id and tu.tenant_id = p_tenant_id and tu.status = 'active'
$$;

revoke all on function app_private.user_permission_keys(uuid, uuid) from public;

-- What the invitation email needs.
create or replace function app_private.invitation_email_details(p_invitation_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'invitation_id', i.id,
    'tenant_id', i.tenant_id,
    'email', i.email::text,
    'tenant_display_name', t.display_name,
    'inviter_name', coalesce(nullif(p.full_name, ''), u.email::text),
    'expires_at', i.expires_at
  )
  from public.invitations i
  join public.tenants t on t.id = i.tenant_id
  left join auth.users u on u.id = i.invited_by
  left join public.profiles p on p.user_id = i.invited_by
  where i.id = p_invitation_id
$$;

revoke all on function app_private.invitation_email_details(uuid) from public;

-- ── create_invitation ──────────────────────────────────────────────────────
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

-- ── resend_invitation (rotates the token) ──────────────────────────────────
create or replace function public.resend_invitation(p_invitation_id uuid, p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_inv  public.invitations%rowtype;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_inv from public.invitations where id = p_invitation_id for update;
  if not found or not exists (
    select 1 from app_private.user_permission_keys(v_user, v_inv.tenant_id) k
    where k = 'business_admin.user.create'
  ) then
    -- Same answer for "missing" and "not yours": ids of other tenants stay secret.
    raise exception 'invitation not found' using errcode = 'P0002';
  end if;
  if v_inv.status <> 'pending' then
    raise exception 'the invitation is %', v_inv.status using errcode = 'MZ008';
  end if;
  if v_inv.last_sent_at > now() - interval '60 seconds' or v_inv.send_count >= 10 then
    raise exception 'the invitation was sent too recently or too often' using errcode = 'MZ003';
  end if;

  update public.invitations
     set token_hash = p_token_hash,
         expires_at = now() + interval '7 days',
         last_sent_at = now(),
         send_count = send_count + 1
   where id = p_invitation_id;

  perform app_private.record_audit(
    v_inv.tenant_id, 'user', v_user, 'invitation.resent', 'invitation', p_invitation_id::text);
  return app_private.invitation_email_details(p_invitation_id);
end;
$$;

-- ── revoke_invitation ──────────────────────────────────────────────────────
create or replace function public.revoke_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_inv  public.invitations%rowtype;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_inv from public.invitations where id = p_invitation_id for update;
  if not found or not exists (
    select 1 from app_private.user_permission_keys(v_user, v_inv.tenant_id) k
    where k = 'business_admin.user.delete'
  ) then
    raise exception 'invitation not found' using errcode = 'P0002';
  end if;
  if v_inv.status <> 'pending' then
    raise exception 'the invitation is %', v_inv.status using errcode = 'MZ008';
  end if;

  update public.invitations
     set status = 'revoked', revoked_at = now(), revoked_by = v_user
   where id = p_invitation_id;

  perform app_private.record_audit(
    v_inv.tenant_id, 'user', v_user, 'invitation.revoked', 'invitation', p_invitation_id::text);
end;
$$;

-- ── invitation_preview (anyone holding the token) ──────────────────────────
-- Status, business and inviter for the accept page. NULL for an unknown token.
create or replace function public.invitation_preview(p_token_hash text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.invitation_email_details(i.id) || jsonb_build_object(
    'status', case when i.status = 'pending' and i.expires_at <= now() then 'expired' else i.status end
  )
  from public.invitations i
  where i.token_hash = p_token_hash
$$;

-- ── accept_invitation ──────────────────────────────────────────────────────
-- The signed-in user joins the business with the invited roles and branches.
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

  if found and v_member.status = 'active' then
    null; -- already a member: just close the invitation below
  else
    if found then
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

-- ── Privileges ─────────────────────────────────────────────────────────────
revoke all on function public.create_invitation(uuid, text, uuid[], uuid[], boolean, text) from public, anon;
revoke all on function public.resend_invitation(uuid, text) from public, anon;
revoke all on function public.revoke_invitation(uuid) from public, anon;
revoke all on function public.accept_invitation(text) from public, anon;
revoke all on function public.invitation_preview(text) from public;

grant execute on function public.create_invitation(uuid, text, uuid[], uuid[], boolean, text) to authenticated;
grant execute on function public.resend_invitation(uuid, text) to authenticated;
grant execute on function public.revoke_invitation(uuid) to authenticated;
grant execute on function public.accept_invitation(text) to authenticated;
-- Signed-out visitors open the link first, so the preview works without a session.
grant execute on function public.invitation_preview(text) to anon, authenticated;
