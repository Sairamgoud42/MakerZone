-- Task 4.4: module catalogue and dependencies (migration 20261201071300_admin_modules).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(19);

-- P Super Admin · S Support Admin · G owns a Growth business · T owns a Starter business
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000002301', 'p@example.com', now()),
  ('00000000-0000-0000-0000-000000002302', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000002303', 'g@example.com', now()),
  ('00000000-0000-0000-0000-000000002304', 't@example.com', now());
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000002301', 'super_admin'),
  ('00000000-0000-0000-0000-000000002302', 'support_admin');

create function pg_temp.login(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002303', 'aal1'); end $$;
insert into ids values ('growth', public.provision_tenant('mods-growth', 'G', 'G', 'salon', 'growth'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002304', 'aal1'); end $$;
insert into ids values ('starter', public.provision_tenant('mods-starter', 'T', 'T', 'salon', 'starter'));
reset role;

create function pg_temp.entitled(p_tenant text, p_module text) returns boolean language sql as $$
  select exists (select 1 from public.tenant_entitlements e join ids on ids.id = e.tenant_id
                 where ids.name = p_tenant and e.module_key = p_module)
$$;

-- ── Access ─────────────────────────────────────────────────────────────────
select function_privs_are('public', 'admin_update_module', array['text', 'jsonb'], 'anon', array[]::text[],
  'anon cannot change modules');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002303'); end $$;
select throws_ok($$ select public.admin_list_modules() $$, '42501', null, 'business owners cannot see the catalogue');
reset role;

-- ── List (Support Admin) ───────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002302'); end $$;
select ok(
  (select m -> 'required_by' @> '[{"key": "salon", "type": "hard"}]'::jsonb
          and m -> 'plans' ? 'growth' and (m ->> 'tenants_entitled')::int = 2
   from jsonb_array_elements(public.admin_list_modules()) m where m ->> 'key' = 'appointments'),
  'a module shows what needs it, which plans include it and how many businesses have it');
select throws_ok($$ select public.admin_update_module('crm', '{"description": "x"}') $$, '42501', null,
  'support admins cannot change modules');
reset role;

-- ── Switching modules off and on (Super Admin) ─────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002301'); end $$;
select throws_ok($$ select public.admin_update_module('core', '{"is_active": false}') $$, 'MZ011', null,
  'core modules are always on');
select throws_ok($$ select public.admin_update_module('appointments', '{"is_active": false}') $$, 'MZ006', null,
  'a module other active modules need cannot be switched off');
select throws_ok($$ select public.admin_update_module('nope', '{"is_active": false}') $$, 'P0002', null,
  'unknown modules are not found');
select throws_ok($$ select public.admin_update_module('crm', '{"price": 1}') $$, '22023', null,
  'only description and is_active can be changed');
select is((public.admin_update_module('crm', '{"is_active": false, "description": " Leads and follow-ups "}')
           ->> 'businesses_recomputed')::int, 1, 'switching CRM off recomputes the businesses that had it');
reset role;

select ok(not pg_temp.entitled('growth', 'crm'), 'the Growth business loses CRM');
select results_eq($$ select description, is_active from platform.modules where key = 'crm' $$,
  $$ values ('Leads and follow-ups', false) $$, 'the description is saved, trimmed');
select ok(exists (select 1 from audit.logs where action = 'module.deactivated' and entity_id = 'crm'
                  and actor_type = 'platform_admin'), 'switching off is audited');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002301'); end $$;
select lives_ok($$ select public.admin_update_module('crm', '{"is_active": true}') $$, 'and back on');
reset role;
select ok(pg_temp.entitled('growth', 'crm'), 'the Growth business has CRM again');

-- ── Dependencies ───────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002301'); end $$;
select lives_ok($$ select public.admin_set_module_dependency('appointments', 'crm', 'hard') $$,
  'a Super Admin adds a hard dependency');
reset role;
select ok(pg_temp.entitled('starter', 'crm'), 'businesses with Appointments now also get CRM');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002301'); end $$;
select throws_ok($$ select public.admin_set_module_dependency('crm', 'appointments', 'hard') $$, 'MZ011', null,
  'a dependency loop is refused');
select throws_ok($$ select public.admin_set_module_dependency('crm', 'crm', 'soft') $$, 'MZ011', null,
  'a module cannot depend on itself');
select lives_ok($$ select public.admin_set_module_dependency('appointments', 'crm', null) $$,
  'and removes it again');
reset role;

select * from finish();
rollback;
