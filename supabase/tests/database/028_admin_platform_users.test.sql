-- Task 4.9: platform users (migration 20261201101843_admin_platform_users).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(17);

-- P: the only Super Admin · S: Support Admin · N: a signed-up user
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000002801', 'p@example.com'),
  ('00000000-0000-0000-0000-000000002802', 's@example.com'),
  ('00000000-0000-0000-0000-000000002803', 'n@example.com');
-- Earlier test files roll back, so P is the only Super Admin here.
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000002801', 'super_admin'),
  ('00000000-0000-0000-0000-000000002802', 'support_admin');

create function pg_temp.login(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

-- ── Viewing (Support Admin) ────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002802'); end $$;
select results_eq(
  $$ select u ->> 'email', u ->> 'role', (u ->> 'is_me')::boolean
     from jsonb_array_elements(public.admin_list_platform_users()) u order by 1 $$,
  $$ values ('p@example.com', 'super_admin', false), ('s@example.com', 'support_admin', true) $$,
  'platform admins are listed, with the viewer marked');
select throws_ok($$ select public.admin_add_platform_user('n@example.com', 'support_admin', 'Joins support') $$,
  '42501', null, 'support admins cannot add admins');
reset role;

-- ── Adding (Super Admin) ───────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002801'); end $$;
select throws_ok($$ select public.admin_add_platform_user('nobody@example.com', 'support_admin', 'New hire') $$,
  'P0002', null, 'only people who signed up can be added');
select throws_ok($$ select public.admin_add_platform_user('n@example.com', 'owner', 'New hire') $$,
  'MZ011', null, 'only the two platform roles exist');
select throws_ok($$ select public.admin_add_platform_user('n@example.com', 'support_admin', '') $$,
  'MZ011', null, 'a reason is required');
select is(public.admin_add_platform_user(' N@Example.com ', 'support_admin', 'New support hire'),
  '00000000-0000-0000-0000-000000002803'::uuid, 'a Super Admin adds a support admin by email');
select throws_ok($$ select public.admin_add_platform_user('n@example.com', 'super_admin', 'Again') $$,
  'MZ006', null, 'an active admin cannot be added twice');

-- ── Changing ───────────────────────────────────────────────────────────────
select throws_ok($$ select public.admin_update_platform_user('00000000-0000-0000-0000-000000002801', 'support_admin', null, 'Step down') $$,
  'MZ011', null, 'nobody changes their own access');
select lives_ok($$ select public.admin_update_platform_user('00000000-0000-0000-0000-000000002803', 'super_admin', null, 'Promoted') $$,
  'a Super Admin promotes an admin');
select throws_ok($$ select public.admin_update_platform_user('00000000-0000-0000-0000-000000002803', 'super_admin', true, 'Same') $$,
  'MZ011', null, 'a change must change something');
select lives_ok($$ select public.admin_update_platform_user('00000000-0000-0000-0000-000000002802', null, false, 'Left the company') $$,
  'and deactivates another');
select throws_ok($$ select public.admin_reset_platform_user_mfa('00000000-0000-0000-0000-000000002801', 'Lost phone') $$,
  'MZ011', null, 'nobody resets their own authenticator');
select lives_ok($$ select public.admin_reset_platform_user_mfa('00000000-0000-0000-0000-000000002803', 'Lost phone') $$,
  'an MFA reset for another admin is checked and recorded');
reset role;

select results_eq(
  $$ select role, is_active, deactivated_at is not null from platform.platform_admins
     where user_id in ('00000000-0000-0000-0000-000000002802', '00000000-0000-0000-0000-000000002803') order by user_id $$,
  $$ values ('support_admin', false, true), ('super_admin', true, false) $$,
  'the changes are stored');
select ok(
  (select count(*) = 4 from audit.logs where entity_type = 'platform_admin'
     and action in ('platform_admin.added', 'platform_admin.role_changed', 'platform_admin.deactivated',
                    'platform_admin.mfa_reset')),
  'every change is audited');

-- ── The last Super Admin stays ─────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002803'); end $$;
select lives_ok($$ select public.admin_update_platform_user('00000000-0000-0000-0000-000000002801', null, false, 'Covering for P') $$,
  'with two Super Admins, one can deactivate the other');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002801'); end $$;
select throws_ok($$ select public.admin_list_platform_users() $$, '42501', null,
  'a deactivated admin loses access at once');
reset role;

select * from finish();
rollback;
