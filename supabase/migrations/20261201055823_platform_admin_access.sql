-- Phase 4 · Task 4.1: platform admin access (§3, §13.4 rule 8, §26.1).
--
-- my_platform_admin(): the caller's platform admin record, with whether this
-- session has passed MFA (aal2). The app uses it to tell "not an admin" (404)
-- from "admin, but verify MFA first". Every admin function checks again with
-- app_private.is_platform_admin(), which requires aal2 when mfa_required.
--
-- grant_platform_admin(): bootstrap the first Super Admin (pnpm admin:grant).
-- Service role only; managing platform users in the app comes in Task 4.9.

create or replace function public.my_platform_admin()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'role', pa.role,
    'mfa_required', pa.mfa_required,
    'aal', coalesce((select auth.jwt()) ->> 'aal', 'aal1'),
    'mfa_passed', coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2'
  )
  from platform.platform_admins pa
  where pa.user_id = (select auth.uid()) and pa.is_active
$$;

revoke all on function public.my_platform_admin() from public, anon;
grant execute on function public.my_platform_admin() to authenticated;

create or replace function public.grant_platform_admin(p_email text, p_role text default 'super_admin')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  select id into v_user from auth.users where lower(email) = lower(btrim(p_email));
  if v_user is null then
    raise exception 'no user with email %; sign up first', p_email using errcode = 'P0002';
  end if;

  insert into platform.platform_admins (user_id, role, is_active, mfa_required)
  values (v_user, p_role, true, true)
  on conflict (user_id) do update
    set role = excluded.role, is_active = true, deactivated_at = null, mfa_required = true;

  perform app_private.record_audit(null, 'system', null, 'platform_admin.granted', 'platform_admin',
    v_user::text, jsonb_build_object('after', jsonb_build_object('role', p_role)));
  return v_user;
end;
$$;

revoke all on function public.grant_platform_admin(text, text) from public, anon, authenticated;
grant execute on function public.grant_platform_admin(text, text) to service_role;
