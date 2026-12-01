-- Task 4.1: platform admin access (migration 20261201055823_platform_admin_access).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(12);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000002001', 'admin@example.com'),
  ('00000000-0000-0000-0000-000000002002', 'user@example.com'),
  ('00000000-0000-0000-0000-000000002003', 'former@example.com');

create function pg_temp.login(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

-- ── grant_platform_admin (service role only) ───────────────────────────────
select function_privs_are('public', 'grant_platform_admin', array['text', 'text'], 'authenticated', array[]::text[],
  'signed-in users cannot make anyone a platform admin');
select function_privs_are('public', 'grant_platform_admin', array['text', 'text'], 'service_role', array['EXECUTE'],
  'the service role bootstraps platform admins');

select is(public.grant_platform_admin('ADMIN@example.com'), '00000000-0000-0000-0000-000000002001'::uuid,
  'an existing user becomes Super Admin (email matched case-insensitively)');
select ok(
  (select role = 'super_admin' and is_active and mfa_required from platform.platform_admins
   where user_id = '00000000-0000-0000-0000-000000002001'),
  'platform admins always need MFA');
select ok(
  exists (select 1 from audit.logs where action = 'platform_admin.granted'
          and entity_id = '00000000-0000-0000-0000-000000002001'),
  'granting is audited');
select throws_ok($$ select public.grant_platform_admin('nobody@example.com') $$, 'P0002', null,
  'the user must exist');

-- A former support admin, deactivated.
insert into platform.platform_admins (user_id, role, is_active, deactivated_at)
values ('00000000-0000-0000-0000-000000002003', 'support_admin', false, now());

-- ── my_platform_admin ──────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002001', 'aal1'); end $$;
select is(public.my_platform_admin(),
  '{"role": "super_admin", "mfa_required": true, "aal": "aal1", "mfa_passed": false}'::jsonb,
  'before MFA the admin is known but not verified');
reset role; -- the claims stay set; app_private is not visible to authenticated
select ok(not app_private.is_platform_admin(), 'admin functions refuse an aal1 session');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002001', 'aal2'); end $$;
select ok((public.my_platform_admin() ->> 'mfa_passed')::boolean, 'after MFA the admin is verified');
reset role;
select ok(app_private.is_platform_admin(), 'admin functions accept the aal2 session');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002002', 'aal2'); end $$;
select is(public.my_platform_admin(), null, 'an ordinary user is not a platform admin');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002003', 'aal2'); end $$;
select is(public.my_platform_admin(), null, 'a deactivated platform admin is not one');
reset role;

select * from finish();
rollback;
