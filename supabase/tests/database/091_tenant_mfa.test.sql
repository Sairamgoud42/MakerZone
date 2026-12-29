-- Task 11.9: two-step sign-in and sign-in monitoring (migration 20270110090000).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(26);

-- A owns T1 and adds an authenticator · S is staff in T1 (started adding one,
-- never finished) · B owns T2 (no authenticator).
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000009101', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000009102', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000009103', 'b@example.com', now());

create function pg_temp.login(p_user uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', p_user, 'role', 'authenticated', 'aal', p_aal,
    'email', (select email from auth.users where id = p_user))::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009101'); end $$;
insert into ids values ('t1', public.provision_tenant('mfa-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009103'); end $$;
insert into ids values ('t2', public.provision_tenant('mfa-two', 'Two', 'Two', 'salon'));
reset role;
insert into ids values ('s', gen_random_uuid());
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  (pg_temp.id('s'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000009102', true, now());
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select pg_temp.id('t1'), pg_temp.id('s'), id from public.roles where tenant_id = pg_temp.id('t1') and key = 'staff';
insert into public.customers (tenant_id, full_name) values (pg_temp.id('t1'), 'Priya');

-- ── Before anyone adds an authenticator ────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009101'); end $$;
select is((select count(*)::int from public.customers), 1, 'so the owner sees their business');
reset role;
select ok(app_private.mfa_satisfied(), 'a password is enough until someone adds an authenticator');

insert into auth.mfa_factors (id, user_id, status, factor_type, created_at, updated_at) values
  (gen_random_uuid(), '00000000-0000-0000-0000-000000009101', 'verified', 'totp', now(), now()),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000009102', 'unverified', 'totp', now(), now());

-- ── A password alone ───────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009101'); end $$;
select is((select count(*)::int from public.customers), 0, 'it reads no customers');
select is((select count(*)::int from public.tenants), 0, 'nor even the business');
select is((select count(*)::int from public.tenant_branches), 0, 'nor its branches');
select throws_ok($$ select public.access_context(pg_temp.id('t1')) $$,
  'MZ030', 'verify with your authenticator app first', 'the app is told to ask for the code');
select throws_ok($$ select public.list_roles(pg_temp.id('t1')) $$,
  'MZ030', 'verify with your authenticator app first', 'functions that check permissions refuse');
select throws_ok($$ select public.list_feedback(pg_temp.id('t1')) $$,
  'MZ030', 'verify with your authenticator app first', 'all of them');
select throws_ok($$ insert into public.customers (tenant_id, full_name) values (pg_temp.id('t1'), 'Ravi') $$,
  '42501', null, 'and nothing can be written');
reset role;
select ok((select count(*) from app_private.user_permission_keys('00000000-0000-0000-0000-000000009102', pg_temp.id('t1'))) > 0,
  'other members'' permissions still resolve (e.g. who gets a message)');
select ok(not app_private.mfa_satisfied(), 'once added, a session without the code doesn''t pass');

-- ── With the code ──────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009101', 'aal2'); end $$;
select is((select count(*)::int from public.customers), 1, 'and the business is back');
select ok((public.access_context(pg_temp.id('t1')) -> 'permissions') ? 'business_admin.role.view',
  'with all the owner''s permissions');
select is(public.member_security(pg_temp.id('t1')),
  (select jsonb_agg(x order by x ->> 'member_id') from (
    select jsonb_build_object('member_id', tu.id, 'mfa_enabled', tu.is_owner) x
    from public.tenant_users tu where tu.tenant_id = pg_temp.id('t1')) y),
  'the owner sees who uses an authenticator (an unfinished one doesn''t count)');
reset role;
select ok(app_private.mfa_satisfied(), 'after the code (aal2) it passes');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009102'); end $$;
select is((select count(*)::int from public.customers), 1, 'so staff carry on');
select throws_ok($$ select public.member_security(pg_temp.id('t1')) $$,
  '42501', null, 'staff don''t see who uses one');
reset role;
select ok(app_private.mfa_satisfied(), 'an authenticator never finished asks for nothing');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009103'); end $$;
select is((select count(*)::int from public.customers), 0, 'nobody else sees T1''s customers');
reset role;

select ok(exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                  and policyname = 'mfa_verified' and permissive = 'RESTRICTIVE'),
  'files need the code too');

-- ── Sign-in monitoring ─────────────────────────────────────────────────────
insert into audit.auth_events (user_id, email, event, ip, occurred_at) values
  (null, 'A@Example.com', 'login_failed', '203.0.113.9', now() - interval '1 minute'),
  (null, 'a@example.com', 'login_failed', '203.0.113.9', now() - interval '5 minutes'),
  (null, 'a@example.com', 'login_failed', '198.51.100.7', now() - interval '14 minutes'),
  (null, 'a@example.com', 'login_failed', '203.0.113.9', now() - interval '20 minutes'),
  (null, 'b@example.com', 'login_failed', '203.0.113.9', now() - interval '2 minutes'),
  ('00000000-0000-0000-0000-000000009101', 'a@example.com', 'login', '203.0.113.9', now() - interval '30 seconds'),
  ('00000000-0000-0000-0000-000000009101', 'a@example.com', 'mfa_enrolled', '203.0.113.9', now() - interval '10 seconds'),
  ('00000000-0000-0000-0000-000000009101', 'a@example.com', 'login', '203.0.113.9', now() - interval '40 days'),
  ('00000000-0000-0000-0000-000000009103', 'b@example.com', 'login', '198.51.100.7', now());

select is(public.login_failures('A@EXAMPLE.COM', '203.0.113.9'), '{"email": 3, "ip": 3}'::jsonb,
  'failed sign-ins of the last 15 minutes, by address whatever its case and by IP');
select is(public.login_failures('nobody@example.com'), '{"email": 0, "ip": 0}'::jsonb, 'none for others');
select ok(not has_function_privilege('authenticated', 'public.login_failures(text, text)', 'execute')
  and has_function_privilege('service_role', 'public.login_failures(text, text)', 'execute'),
  'the counts are for the server only');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009101'); end $$;
select is((select array_agg(x ->> 'event') from jsonb_array_elements(public.my_sign_in_activity()) x),
  array['mfa_enrolled', 'login', 'login_failed', 'login_failed', 'login_failed', 'login_failed'],
  'members see their own sign-ins and the failed attempts on their address, even before the code');
select is(public.my_sign_in_activity(2) -> 0 ->> 'ip', '203.0.113.9', 'with where they came from');
select is(jsonb_array_length(public.my_sign_in_activity(2)), 2, 'as many as asked');
reset role;

select * from finish();
rollback;
