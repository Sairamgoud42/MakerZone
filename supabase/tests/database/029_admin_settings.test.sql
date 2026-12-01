-- Task 4.10: system settings (migration 20261201103536_admin_settings).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(15);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000002901', 'p@example.com'),
  ('00000000-0000-0000-0000-000000002902', 's@example.com');
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000002901', 'super_admin'),
  ('00000000-0000-0000-0000-000000002902', 'support_admin');

create function pg_temp.login(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

-- ── Notice: off by default, readable by anyone ─────────────────────────────
select function_privs_are('public', 'platform_notice', array[]::text[], 'anon', array['EXECUTE'],
  'everyone can read the banner');
set local role anon;
select is(public.platform_notice(), null, 'no banner by default');
reset role;

-- ── Viewing (Support Admin) ────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002902'); end $$;
select ok(
  (select s -> 'value' = '18'::jsonb from jsonb_array_elements(public.admin_list_settings()) s
   where s ->> 'key' = 'billing.gst_rate_percent'),
  'support admins see the settings');
select throws_ok($$ select public.admin_set_setting('billing.gst_rate_percent', '12', 'Rate change') $$,
  '42501', null, 'support admins cannot change them');
reset role;

-- ── Changing (Super Admin) ─────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002901'); end $$;
select throws_ok($$ select public.admin_set_setting('billing.gst_rate_percent', '"eighteen"', 'Typo') $$,
  'MZ011', null, 'values must have the right shape');
select throws_ok($$ select public.admin_set_setting('billing.gst_rate_percent', '150', 'Too much') $$,
  'MZ011', null, 'and be in range');
select throws_ok($$ select public.admin_set_setting('tenants.max_owned_per_user', '2.5', 'Half') $$,
  'MZ011', null, 'counts are whole numbers');
select throws_ok($$ select public.admin_set_setting('email.sender_name', '"Evil <x@y.com>"', 'Spoof') $$,
  'MZ011', null, 'a sender name cannot carry an address');
select throws_ok($$ select public.admin_set_setting('nope.nope', '1', 'New') $$,
  'P0002', null, 'only known settings exist');
select throws_ok($$ select public.admin_set_setting('ops.maintenance_banner', '{"enabled": true, "message": " ", "level": "info"}', 'Empty') $$,
  'MZ011', null, 'an enabled banner needs a message');
select lives_ok($$ select public.admin_set_setting('support.email', '"help@example.com"', 'Support inbox ready') $$,
  'a Super Admin sets the support email');
select lives_ok($$ select public.admin_set_setting('ops.maintenance_banner',
  '{"enabled": true, "message": "Maintenance tonight 11 pm–1 am IST", "level": "warning"}', 'Planned database upgrade') $$,
  'and turns on the banner');
reset role;

set local role anon;
select is(public.platform_notice(), '{"message": "Maintenance tonight 11 pm–1 am IST", "level": "warning"}'::jsonb,
  'everyone sees the banner at once');
reset role;
select results_eq(
  $$ select updated_by from platform.platform_settings where key = 'support.email' $$,
  $$ values ('00000000-0000-0000-0000-000000002901'::uuid) $$, 'who changed it is kept');
select ok(exists (select 1 from audit.logs where action = 'platform_setting.updated' and entity_id = 'ops.maintenance_banner'
                  and changes ->> 'reason' = 'Planned database upgrade'), 'changes are audited with the reason');

select * from finish();
rollback;
