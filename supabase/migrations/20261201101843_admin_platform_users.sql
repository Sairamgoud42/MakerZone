-- Phase 4 · Task 4.9: platform users (FR-SA-10) — the people who run MakerZone.
--
--   admin_list_platform_users()                      admins with MFA status and last sign-in
--   admin_add_platform_user(email, role, reason)     an existing user becomes an admin
--   admin_update_platform_user(user, role, is_active, reason)   change role, (de)activate
--   admin_reset_platform_user_mfa(user, reason)      remove their authenticators (lost phone)
--
-- Viewing: any platform admin with MFA. Changes: Super Admin, reason required,
-- audited. Nobody changes their own access (no self-lockout, no self-promotion),
-- and the last active Super Admin cannot be removed (also enforced by the
-- platform_admins_keep_a_super_admin trigger). Access is checked on every
-- request, so a deactivated admin loses the portal at once.
--
-- Error codes: 42501 not allowed · P0002 unknown user / admin · MZ006 already
-- an admin · MZ011 invalid change (own access, last Super Admin, nothing to change)

create or replace function public.admin_list_platform_users()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'user_id', pa.user_id, 'email', u.email::text, 'role', pa.role, 'is_active', pa.is_active,
      'mfa_required', pa.mfa_required,
      'mfa_enrolled', exists (select 1 from auth.mfa_factors f
                              where f.user_id = pa.user_id and f.status = 'verified'),
      'last_sign_in_at', u.last_sign_in_at, 'created_at', pa.created_at,
      'added_by_email', adder.email::text, 'deactivated_at', pa.deactivated_at,
      'is_me', pa.user_id = (select auth.uid()))
      order by pa.is_active desc, pa.role desc, u.email)
    from platform.platform_admins pa
    join auth.users u on u.id = pa.user_id
    left join auth.users adder on adder.id = pa.created_by
  ), '[]'::jsonb);
end;
$$;

create or replace function public.admin_add_platform_user(p_email text, p_role text, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_super_admin();
  v_reason text := app_private.require_reason(p_reason);
  v_user   uuid;
  v_before platform.platform_admins%rowtype;
begin
  if p_role not in ('super_admin', 'support_admin') then
    raise exception 'role must be super_admin or support_admin' using errcode = 'MZ011';
  end if;
  select id into v_user from auth.users where lower(email) = lower(btrim(p_email));
  if v_user is null then
    raise exception 'no user with the email %; ask them to sign up first', btrim(p_email) using errcode = 'P0002';
  end if;

  select * into v_before from platform.platform_admins where user_id = v_user for update;
  if v_before.is_active then
    raise exception '% is already a platform admin', btrim(p_email) using errcode = 'MZ006';
  end if;

  insert into platform.platform_admins (user_id, role, is_active, mfa_required, created_by)
  values (v_user, p_role, true, true, v_admin)
  on conflict (user_id) do update
    set role = excluded.role, is_active = true, deactivated_at = null, mfa_required = true;

  perform app_private.record_audit(null, 'platform_admin', v_admin,
    case when v_before.user_id is null then 'platform_admin.added' else 'platform_admin.reactivated' end,
    'platform_admin', v_user::text,
    jsonb_build_object('email', lower(btrim(p_email)), 'role', p_role, 'reason', v_reason));
  return v_user;
end;
$$;

create or replace function public.admin_update_platform_user(
  p_user_id uuid, p_role text, p_is_active boolean, p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_super_admin();
  v_reason text := app_private.require_reason(p_reason);
  v_before platform.platform_admins%rowtype;
  v_role   text;
  v_active boolean;
begin
  if p_user_id = v_admin then
    raise exception 'you cannot change your own access; ask another Super Admin' using errcode = 'MZ011';
  end if;
  select * into v_before from platform.platform_admins where user_id = p_user_id for update;
  if not found then
    raise exception 'not a platform admin' using errcode = 'P0002';
  end if;

  v_role := coalesce(p_role, v_before.role);
  v_active := coalesce(p_is_active, v_before.is_active);
  if v_role not in ('super_admin', 'support_admin') then
    raise exception 'role must be super_admin or support_admin' using errcode = 'MZ011';
  end if;
  if v_role = v_before.role and v_active = v_before.is_active then
    raise exception 'nothing to change' using errcode = 'MZ011';
  end if;
  -- A clear message before the deferred trigger would refuse it at commit.
  if v_before.role = 'super_admin' and v_before.is_active and (v_role <> 'super_admin' or not v_active)
     and not exists (select 1 from platform.platform_admins
                     where role = 'super_admin' and is_active and user_id <> p_user_id) then
    raise exception 'the platform must keep at least one active Super Admin' using errcode = 'MZ011';
  end if;

  update platform.platform_admins
     set role = v_role, is_active = v_active,
         deactivated_at = case when v_active then null else coalesce(deactivated_at, now()) end,
         mfa_required = case when v_role = 'super_admin' then true else mfa_required end
   where user_id = p_user_id;

  perform app_private.record_audit(null, 'platform_admin', v_admin,
    case when v_before.is_active and not v_active then 'platform_admin.deactivated'
         when not v_before.is_active and v_active then 'platform_admin.reactivated'
         else 'platform_admin.role_changed' end,
    'platform_admin', p_user_id::text,
    jsonb_build_object('before', jsonb_build_object('role', v_before.role, 'is_active', v_before.is_active),
                       'after', jsonb_build_object('role', v_role, 'is_active', v_active),
                       'reason', v_reason));
end;
$$;

-- Checks and records an MFA reset. The authenticators themselves are removed by
-- the server through the Supabase Auth admin API right after (auth tables are
-- managed by Auth, not changed with SQL).
create or replace function public.admin_reset_platform_user_mfa(p_user_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_super_admin();
  v_reason text := app_private.require_reason(p_reason);
begin
  if p_user_id = v_admin then
    raise exception 'you cannot reset your own authenticator; ask another Super Admin' using errcode = 'MZ011';
  end if;
  if not exists (select 1 from platform.platform_admins where user_id = p_user_id) then
    raise exception 'not a platform admin' using errcode = 'P0002';
  end if;

  perform app_private.record_audit(null, 'platform_admin', v_admin, 'platform_admin.mfa_reset', 'platform_admin',
    p_user_id::text, jsonb_build_object('reason', v_reason));
end;
$$;

revoke all on function public.admin_list_platform_users() from public, anon;
revoke all on function public.admin_add_platform_user(text, text, text) from public, anon;
revoke all on function public.admin_update_platform_user(uuid, text, boolean, text) from public, anon;
revoke all on function public.admin_reset_platform_user_mfa(uuid, text) from public, anon;
grant execute on function public.admin_list_platform_users() to authenticated;
grant execute on function public.admin_add_platform_user(text, text, text) to authenticated;
grant execute on function public.admin_update_platform_user(uuid, text, boolean, text) to authenticated;
grant execute on function public.admin_reset_platform_user_mfa(uuid, text) to authenticated;
