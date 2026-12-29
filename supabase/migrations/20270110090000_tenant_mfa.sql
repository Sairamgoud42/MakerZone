-- Phase 11 · Task 11.9: two-step sign-in for business members (§26.1 MFA,
-- CR) and sign-in attempt monitoring (§26.1, CR).
--
-- Anyone may add an authenticator app (TOTP, kept by Supabase Auth). From then
-- on their sessions need aal2 (the code checked after the password) to reach
-- any business: enforced here, not only in the app, so a password alone gets
-- nothing even straight from the API.
--
--   app_private.mfa_satisfied()         the caller has no verified authenticator, or passed it (aal2)
--   restrictive policy mfa_verified     on every table signed-in users can reach, and storage.objects
--   app_private.user_permission_keys()  raises MZ030 for the caller until then, so access_context,
--                                       require_permission and every function checking it refuse too
--
--   public.login_failures(email, ip)    failed sign-ins in the last 15 minutes (service role: the lockout)
--   public.my_sign_in_activity(limit)   the caller's own recent sign-ins, failures and code checks
--   public.member_security(tenant)      which members use an authenticator (business_admin.user.view)
--
-- Enforcing it for a whole business is ENT (Phase 16).
--
-- Error codes: MZ030 → MFA_REQUIRED (403, "Verify with your authenticator app to continue").

-- ── The rule ───────────────────────────────────────────────────────────────
create or replace function app_private.mfa_satisfied()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2'
      or not exists (
        select 1 from auth.mfa_factors f
        where f.user_id = (select auth.uid()) and f.status = 'verified'
      )
$$;

revoke all on function app_private.mfa_satisfied() from public;
grant execute on function app_private.mfa_satisfied() to authenticated, service_role;

comment on function app_private.mfa_satisfied() is
  'The caller has no verified authenticator, or passed it in this session (aal2). Task 11.9.';

-- Every table signed-in users can reach, and the files bucket, need it. New
-- tables need the same policy: pgTAP 000 checks.
do $$
declare
  r record;
begin
  for r in
    select n.nspname, c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'platform', 'audit')
      and c.relkind in ('r', 'p')
      and has_table_privilege('authenticated', c.oid, 'select, insert, update, delete')
  loop
    execute format(
      'create policy mfa_verified on %I.%I as restrictive for all to authenticated '
      'using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()))',
      r.nspname, r.relname);
  end loop;
end;
$$;

create policy mfa_verified on storage.objects as restrictive for all to authenticated
  using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()));

-- Effective permissions of a user in a tenant (union over roles, §15.1). For
-- the caller themself, only once their authenticator is passed.
create or replace function app_private.user_permission_keys(p_user_id uuid, p_tenant_id uuid)
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_user_id = (select auth.uid()) and not app_private.mfa_satisfied() then
    raise exception 'verify with your authenticator app first' using errcode = 'MZ030';
  end if;
  return query
    select distinct rp.permission_key
    from public.tenant_users tu
    join public.user_roles ur on ur.tenant_id = tu.tenant_id and ur.tenant_user_id = tu.id
    join public.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
    where tu.user_id = p_user_id and tu.tenant_id = p_tenant_id and tu.status = 'active';
end;
$$;

revoke all on function app_private.user_permission_keys(uuid, uuid) from public;

-- ── Sign-in monitoring ─────────────────────────────────────────────────────
alter table audit.auth_events drop constraint auth_events_event_check;
alter table audit.auth_events add constraint auth_events_event_check check (
  event in ('login', 'logout', 'logout_all', 'login_failed', 'login_locked', 'mfa_challenge',
            'mfa_verified', 'mfa_failed', 'mfa_enrolled', 'mfa_removed', 'password_reset_requested',
            'password_changed', 'email_verified'));

create index auth_events_ip_failed_idx on audit.auth_events (ip, occurred_at desc)
  where event = 'login_failed';

-- Failed sign-ins in the last 15 minutes, for the address and for the IP.
create or replace function public.login_failures(p_email text, p_ip text default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'email', (
      select count(*) from audit.auth_events e
      where e.event = 'login_failed'
        and e.email operator(extensions.=) p_email::extensions.citext
        and e.occurred_at > now() - interval '15 minutes'),
    'ip', case when p_ip is null then 0 else (
      select count(*) from audit.auth_events e
      where e.event = 'login_failed'
        and e.ip = p_ip::inet
        and e.occurred_at > now() - interval '15 minutes') end)
$$;

-- The caller's own sign-in activity of the last 30 days, latest first:
-- sign-ins, failed attempts with their address, code checks, authenticator
-- changes and password changes. [{ event, occurred_at, ip, user_agent }]
create or replace function public.my_sign_in_activity(p_limit integer default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user  uuid := (select auth.uid());
  v_email text := (select auth.jwt()) ->> 'email';
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'event', x.event, 'occurred_at', x.occurred_at, 'ip', host(x.ip), 'user_agent', x.user_agent)
      order by x.occurred_at desc, x.id desc)
    from (
      select e.id, e.event, e.occurred_at, e.ip, e.user_agent
      from audit.auth_events e
      where (e.user_id = v_user
             or (e.user_id is null and v_email is not null
                 and e.email operator(extensions.=) v_email::extensions.citext))
        and e.event in ('login', 'login_failed', 'login_locked', 'logout_all', 'mfa_verified',
                        'mfa_failed', 'mfa_enrolled', 'mfa_removed', 'password_changed')
        and e.occurred_at > now() - interval '30 days'
      order by e.occurred_at desc, e.id desc
      limit least(greatest(coalesce(p_limit, 20), 1), 50)
    ) x), '[]'::jsonb);
end;
$$;

-- Which members of the business use an authenticator app.
-- [{ member_id, mfa_enabled }]
create or replace function public.member_security(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.user.view');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'member_id', tu.id,
      'mfa_enabled', exists (
        select 1 from auth.mfa_factors f where f.user_id = tu.user_id and f.status = 'verified'))
      order by tu.id)
    from public.tenant_users tu
    where tu.tenant_id = p_tenant_id and tu.status in ('active', 'suspended')), '[]'::jsonb);
end;
$$;

revoke all on function public.login_failures(text, text) from public, anon, authenticated;
revoke all on function public.my_sign_in_activity(integer) from public, anon;
revoke all on function public.member_security(uuid) from public, anon;
grant execute on function public.login_failures(text, text) to service_role;
grant execute on function public.my_sign_in_activity(integer) to authenticated;
grant execute on function public.member_security(uuid) to authenticated;
