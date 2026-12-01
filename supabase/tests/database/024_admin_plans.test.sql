-- Task 4.5: plans, prices, modules, features, limits (migration 20261201073550_admin_plans).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(26);

-- P Super Admin · S Support Admin · G owns a Growth business
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000002401', 'p@example.com', now()),
  ('00000000-0000-0000-0000-000000002402', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000002403', 'g@example.com', now());
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000002401', 'super_admin'),
  ('00000000-0000-0000-0000-000000002402', 'support_admin');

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
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002403', 'aal1'); end $$;
insert into ids values ('g', public.provision_tenant('plans-growth', 'G', 'G', 'salon', 'growth'));
reset role;

create function pg_temp.entitlement(p_module text) returns jsonb language sql as $$
  select to_jsonb(e) from public.tenant_entitlements e
  where e.tenant_id = (select id from ids where name = 'g') and e.module_key = p_module
$$;

-- ── Access ─────────────────────────────────────────────────────────────────
select function_privs_are('public', 'admin_set_plan_price', array['text', 'text', 'numeric'], 'anon', array[]::text[],
  'anon cannot price plans');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002402'); end $$;
select ok(
  (select (p ->> 'subscribers')::int = 1 and p -> 'modules' ? 'crm'
   from jsonb_array_elements(public.admin_list_plans()) p where p ->> 'key' = 'growth'),
  'support admins see plans with their modules and subscribers');
select throws_ok($$ select public.admin_save_plan('growth', '{"name": "x"}') $$, '42501', null,
  'support admins cannot change plans');
reset role;

-- ── Plan details (Super Admin) ─────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002401'); end $$;
select lives_ok($$ select public.admin_save_plan('pilot', '{"name": "Pilot", "trial_days": 30, "is_public": false}') $$,
  'a Super Admin creates a plan');
select throws_ok($$ select public.admin_save_plan('Bad-Key', '{"name": "x"}') $$, '23514', null,
  'plan keys are lowercase words');
select throws_ok($$ select public.admin_save_plan('pilot', '{"trial_days": 500}') $$, '23514', null,
  'out-of-range durations are rejected');
select throws_ok($$ select public.admin_save_plan('pilot', '{"price": 1}') $$, '22023', null,
  'unknown fields are rejected');
select lives_ok($$ select public.admin_save_plan('pilot', '{"name": " Pilot Plus ", "grace_days": 3}') $$,
  'and edits it');
reset role;
select results_eq($$ select name, trial_days, grace_days, is_public from platform.plans where key = 'pilot' $$,
  $$ values ('Pilot Plus', 30, 3, false) $$, 'only the given fields change');
select ok(exists (select 1 from audit.logs where action = 'plan.created' and entity_id = 'pilot'),
  'creating a plan is audited');

-- ── Prices are versioned ───────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002401'); end $$;
select lives_ok($$ select public.admin_set_plan_price('growth', 'monthly', 1099) $$, 'a new monthly price');
select lives_ok($$ select public.admin_set_plan_price('growth', 'monthly', 1199.499) $$,
  'and another in the same transaction');
select lives_ok($$ select public.admin_set_plan_price('growth', 'monthly', 1199.50) $$, 'the same price again is a no-op');
select lives_ok($$ select public.admin_set_plan_price('growth', 'yearly', null) $$, 'stop offering yearly');
reset role;
select results_eq(
  $$ select pp.amount, pp.valid_to is null from platform.plan_prices pp join platform.plans p on p.id = pp.plan_id
     where p.key = 'growth' and pp.billing_cycle = 'monthly' order by pp.valid_from $$,
  $$ values (999.00, false), (1099.00, false), (1199.50, true) $$,
  'old prices are kept as history; only the newest is current');
select is((select count(*)::int from platform.plan_prices pp join platform.plans p on p.id = pp.plan_id
           where p.key = 'growth' and pp.billing_cycle = 'yearly' and pp.valid_to is null), 0,
  'yearly is no longer offered');

-- ── Module prices (FR-SA-04) ───────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002401'); end $$;
select lives_ok($$ select public.admin_set_module_price('crm', 'monthly', 299) $$, 'an add-on module gets a price');
select throws_ok($$ select public.admin_set_module_price('core', 'monthly', 99) $$, 'MZ011', null,
  'core modules are not sold separately');
select is((select p -> 'prices' -> 0 ->> 'amount' from jsonb_array_elements(public.admin_list_module_prices()) p
           where p ->> 'key' = 'crm'), '299.00', 'module prices are listed');

-- ── Modules, features and limits apply to the plan's businesses ────────────
select is((public.admin_set_plan_modules('growth', array['appointments', 'crm']) ->> 'businesses_recomputed')::int, 1,
  'changing the modules recomputes the plan''s businesses');
select throws_ok($$ select public.admin_set_plan_modules('growth', array['core']) $$, 'MZ011', null,
  'core modules are not listed on plans');
select lives_ok($$ select public.admin_set_plan_feature('growth', 'appointments.recurring', true, '{"max": 12}') $$,
  'a plan feature');
select throws_ok($$ select public.admin_set_plan_feature('growth', 'recurring', true) $$, 'MZ011', null,
  'features look like module.feature');
select throws_ok($$ select public.admin_set_plan_limit('growth', 'branches', 5, 3) $$, '23514', null,
  'a soft limit cannot be above the hard limit');
select lives_ok($$ select public.admin_set_plan_limit('growth', 'branches', 2, 3) $$, 'a plan limit');
reset role;

select ok(
  pg_temp.entitlement('reporting') is null
  and pg_temp.entitlement('appointments') -> 'features' -> 'appointments.recurring' = '{"max": 12}'::jsonb
  and (pg_temp.entitlement('business_admin') -> 'limits' -> 'branches' ->> 'hard')::int = 3,
  'the Growth business loses Reporting and gets the new feature and limit at once');

select * from finish();
rollback;
