-- Task 5.2: onboarding wizard (migration 20261201113000_onboarding_wizard).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(52);

-- A owns T1 (Starter) · B owns T2 (Professional) · S is staff in T1
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000003101', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000003102', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000003103', 's@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003101'); end $$;
insert into ids values ('t1', public.provision_tenant('ow-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003102'); end $$;
insert into ids values ('t2', public.provision_tenant('ow-two', 'Two', 'Two', 'salon', 'professional'));
reset role;

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at)
select '00000000-0000-0000-0000-00000000d103'::uuid, id, '00000000-0000-0000-0000-000000003103'::uuid, true, now()
from ids where name = 't1';
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000d103'::uuid, r.id
from public.roles r where r.tenant_id = (select id from ids where name = 't1') and r.key = 'staff';

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'set_enabled_modules', array['uuid', 'text[]'], 'anon', array[]::text[],
  'anon cannot choose modules');
select function_privs_are('public', 'update_tenant_settings', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot change settings');
select function_privs_are('public', 'update_tenant_branding', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot change branding');
select function_privs_are('public', 'complete_onboarding_step', array['uuid', 'text', 'text'], 'anon', array[]::text[],
  'anon cannot change onboarding progress');

-- ── list_trial_plans (anyone) ──────────────────────────────────────────────
set local role anon;
select results_eq(
  $$ select p ->> 'key' from jsonb_array_elements(public.list_trial_plans()) p $$,
  $$ values ('starter'), ('growth'), ('professional') $$,
  'anon sees the self-service trial plans in order (no custom Enterprise plan)');
select ok(
  (select (p ->> 'monthly_price')::numeric = 499 and (p ->> 'yearly_price')::numeric = 4990
          and (p ->> 'trial_days')::int = 14 and p -> 'modules' = '["appointments"]'::jsonb
   from jsonb_array_elements(public.list_trial_plans()) p where p ->> 'key' = 'starter'),
  'each plan has its current prices, trial length and modules');
reset role;

-- ── Direct writes are gone ─────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003101'); end $$;
select throws_ok(
  $$ update public.tenant_settings set tax_mode = 'inclusive' where tenant_id = (select id from ids where name = 't1') $$,
  '42501', null, 'settings are written only through update_tenant_settings()');
select throws_ok(
  $$ update public.tenant_branding set app_name = 'X' where tenant_id = (select id from ids where name = 't1') $$,
  '42501', null, 'branding is written only through update_tenant_branding()');
select throws_ok(
  $$ update public.tenant_modules set is_enabled = false where tenant_id = (select id from ids where name = 't1') $$,
  '42501', null, 'modules are switched only through set_enabled_modules()');

-- ── set_enabled_modules ────────────────────────────────────────────────────
select ok(
  (select 'appointments' <> all (public.set_enabled_modules((select id from ids where name = 't1'), '{}'))),
  'an entitled module can be turned off');
select ok(
  (select not is_enabled and disabled_at is not null from public.tenant_modules
   where tenant_id = (select id from ids where name = 't1') and module_key = 'appointments'),
  'turning a module off is stored');
select ok(
  (select is_enabled from public.tenant_modules
   where tenant_id = (select id from ids where name = 't1') and module_key = 'core'),
  'core modules stay on');
select ok(
  (select 'appointments' = any (public.set_enabled_modules((select id from ids where name = 't1'), '{appointments}'))),
  'and back on');
select throws_ok(
  $$ select public.set_enabled_modules((select id from ids where name = 't1'), '{crm}') $$,
  'MZ014', null, 'a module outside the plan cannot be turned on');
select throws_ok(
  $$ select public.set_enabled_modules((select id from ids where name = 't1'), '{nope}') $$,
  '22023', null, 'unknown modules are rejected');
select throws_ok(
  $$ select public.set_enabled_modules((select id from ids where name = 't1'), null) $$,
  '22023', null, 'a missing list is rejected');
select throws_ok(
  $$ select public.set_enabled_modules((select id from ids where name = 't2'), '{appointments}') $$,
  '42501', null, 'another business''s modules cannot be changed');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003102'); end $$;
select ok(
  (select public.set_enabled_modules((select id from ids where name = 't2'), '{salon}')
          @> array['salon', 'appointments', 'core']),
  'hard dependencies are added (salon needs appointments)');
select results_eq(
  $$ select module_key from public.tenant_modules
     where tenant_id = (select id from ids where name = 't2') and is_enabled
       and module_key in ('appointments', 'crm', 'salon', 'clinic', 'inventory') order by 1 $$,
  $$ values ('appointments'), ('salon') $$,
  'modules left out are turned off');
reset role;
select ok(
  exists (select 1 from audit.logs
          where tenant_id = (select id from ids where name = 't2') and action = 'modules.updated'
            and changes -> 'enabled' = '[]'::jsonb and changes -> 'disabled' ? 'crm'),
  'module changes are audited');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003103'); end $$;
select throws_ok(
  $$ select public.set_enabled_modules((select id from ids where name = 't1'), '{appointments}') $$,
  '42501', null, 'staff (no module.manage) cannot choose modules');
reset role;

-- ── update_tenant_settings ─────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003101'); end $$;
select lives_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'),
       '{"tax_mode": "inclusive", "timezone": " Asia/Dubai ", "currency": "aed",
         "invoice_settings": {"prefix": "GLW"}, "booking_settings": {"slot_interval_minutes": 15}}') $$,
  'the owner saves the initial settings');
select lives_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'),
       '{"booking_settings": {"min_notice_minutes": 60}, "fy_start_month": 1}') $$,
  'and changes some of them later');
select ok(
  (select tax_mode = 'inclusive' and timezone = 'Asia/Dubai' and currency = 'AED' and fy_start_month = 1
          and invoice_settings = '{"prefix": "GLW"}'
          and booking_settings = '{"slot_interval_minutes": 15, "min_notice_minutes": 60}'
   from public.tenant_settings where tenant_id = (select id from ids where name = 't1')),
  'values are normalised and the settings objects are merged key by key');
select lives_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'),
       '{"booking_settings": {"min_notice_minutes": null}}') $$,
  'null removes a booking rule');
select is(
  (select booking_settings from public.tenant_settings where tenant_id = (select id from ids where name = 't1')),
  '{"slot_interval_minutes": 15}'::jsonb,
  'the removed rule is gone, the others kept');
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"owner": "me"}') $$,
  '22023', null, 'unknown settings are rejected');
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"invoice_settings": {"next": 5}}') $$,
  '22023', null, 'unknown invoice settings are rejected');
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"invoice_settings": {"prefix": "glow salon"}}') $$,
  '23514', null, 'the invoice prefix is short, upper-case letters, digits, / or -');
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"booking_settings": {"slot_interval_minutes": 7}}') $$,
  '23514', null, 'booking slots use the allowed intervals');
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"booking_settings": {"max_advance_days": "30"}}') $$,
  '23514', null, 'booking rules are numbers');
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"booking_settings": {"cancellation_notice_hours": 7.5}}') $$,
  '23514', null, 'booking rules are whole numbers (a check failure, not a cast error)');
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"tax_mode": "none"}') $$,
  '23514', null, 'tax mode is inclusive or exclusive');
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"fy_start_month": "april"}') $$,
  '22023', null, 'numeric settings must be numbers');
reset role;
select ok(
  exists (select 1 from audit.logs
          where tenant_id = (select id from ids where name = 't1') and action = 'settings.updated'
            and changes -> 'before' ->> 'tax_mode' = 'exclusive'
            and changes -> 'after' ->> 'tax_mode' = 'inclusive'),
  'settings changes are audited');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003103'); end $$;
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"tax_mode": "exclusive"}') $$,
  '42501', null, 'staff (no settings.update) cannot change settings');
reset role;

-- ── update_tenant_branding ─────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003101'); end $$;
select lives_ok(
  $$ select public.update_tenant_branding((select id from ids where name = 't1'),
       '{"app_name": " Glow ", "primary_colour": "#7C3AED", "secondary_colour": "", "theme": "dark"}') $$,
  'the owner sets the app name, colours and theme');
select ok(
  (select app_name = 'Glow' and primary_colour = '#7c3aed' and secondary_colour is null and theme = 'dark'
   from public.tenant_branding where tenant_id = (select id from ids where name = 't1')),
  'colours are lower-cased and blanks cleared');
select throws_ok(
  $$ select public.update_tenant_branding((select id from ids where name = 't1'), '{"primary_colour": "#abc"}') $$,
  '23514', null, 'colours are #rrggbb');
select throws_ok(
  $$ select public.update_tenant_branding((select id from ids where name = 't1'), '{"theme": null}') $$,
  '23502', null, 'the theme cannot be cleared');
select throws_ok(
  $$ select public.update_tenant_branding((select id from ids where name = 't1'), '{"logo_file_id": null}') $$,
  '22023', null, 'the logo is not set here (uploads come with branding)');
reset role;

-- ── complete_onboarding_step ───────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003101'); end $$;
select ok(
  (select public.complete_onboarding_step((select id from ids where name = 't1'), 'module_selection')
          -> 'steps' -> 'module_selection' ->> 'status' = 'done'),
  'a step is marked done');
select ok(
  (select public.complete_onboarding_step((select id from ids where name = 't1'), 'team_invitations', 'skipped')
          -> 'steps' -> 'team_invitations' ->> 'status' = 'skipped'),
  'an optional step can be skipped');
select ok(
  (select public.complete_onboarding_step((select id from ids where name = 't1'), 'module_selection', 'skipped')
          -> 'steps' -> 'module_selection' ->> 'status' = 'done'),
  'a done step stays done');
select throws_ok(
  $$ select public.complete_onboarding_step((select id from ids where name = 't1'), 'launch_rocket') $$,
  '22023', null, 'unknown steps are rejected');
select throws_ok(
  $$ select public.complete_onboarding_step((select id from ids where name = 't1'), 'branding', 'maybe') $$,
  '22023', null, 'the status is done or skipped');
select ok(
  (select public.complete_onboarding_step((select id from ids where name = 't1'), 'branch_setup') ->> 'completed_at' is null),
  'the wizard is not complete while steps remain');
select lives_ok(
  $$ select public.complete_onboarding_step((select id from ids where name = 't1'), s)
     from unnest(array['branding', 'domain']) s $$,
  'more steps are completed');
select ok(
  (select public.complete_onboarding_step((select id from ids where name = 't1'), 'initial_settings') ->> 'completed_at' is not null),
  'the last step completes the wizard');
reset role;
select is(
  (select count(*)::int from audit.logs
   where tenant_id = (select id from ids where name = 't1') and action = 'onboarding.completed'),
  1, 'completion is audited once');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003103'); end $$;
select throws_ok(
  $$ select public.complete_onboarding_step((select id from ids where name = 't1'), 'domain') $$,
  '42501', null, 'staff cannot change onboarding progress');
reset role;

-- ── A suspended business cannot be changed ─────────────────────────────────
update public.tenants set status = 'suspended' where id = (select id from ids where name = 't1');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003101'); end $$;
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"tax_mode": "exclusive"}') $$,
  'MZ005', null, 'settings of a suspended business are read-only');
reset role;

select * from finish();
rollback;
