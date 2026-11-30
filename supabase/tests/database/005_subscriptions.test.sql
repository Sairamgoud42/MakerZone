-- Task 2.5: plans, usage metrics, subscriptions, entitlements, usage counters
-- (migrations 20261130063302_create_subscriptions, *_sync_platform_catalog, 20261130063501_seed_plans).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(33);

-- ── Tables, RLS, privileges ────────────────────────────────────────────────
create temp table expected_tables (oid regclass);
insert into expected_tables values
  ('platform.usage_metrics'), ('platform.plans'), ('platform.plan_prices'), ('platform.plan_modules'),
  ('platform.plan_features'), ('platform.plan_limits'), ('public.subscriptions'),
  ('public.subscription_items'), ('public.subscription_events'), ('public.tenant_modules'),
  ('public.tenant_entitlements'), ('public.tenant_limit_overrides'), ('public.usage_counters');

select is((select count(*)::int from expected_tables), 13, 'all 13 tables exist');
select ok((select bool_and(c.relrowsecurity) from pg_class c join expected_tables e on e.oid = c.oid),
  'RLS on all 13 tables');
select is(
  (select count(*)::int from information_schema.role_table_grants g
   join expected_tables e on e.oid = (quote_ident(g.table_schema) || '.' || quote_ident(g.table_name))::regclass
   where g.grantee in ('anon', 'authenticated', 'service_role')),
  0,
  'API roles have no privileges yet (granted with policies in 2.8)'
);

-- ── Usage metrics (from the registry) ──────────────────────────────────────
select is((select count(*)::int from platform.usage_metrics), 13, 'the 13 §8.B usage metrics are synced');
select throws_ok(
  $$ insert into platform.usage_metrics (key, name, type, unit, module_key)
     values ('things', 'Things', 'period', 'count', 'core') $$,
  '23514', null, 'period metrics must be named *_per_month'
);

-- ── Seeded plans ───────────────────────────────────────────────────────────
select results_eq(
  $$ select key from platform.plans order by sort $$,
  $$ values ('starter'), ('growth'), ('professional'), ('enterprise') $$,
  'the four §2.2 plans are seeded'
);
select results_eq(
  $$ select pp.billing_cycle, pp.amount from platform.plan_prices pp
     join platform.plans p on p.id = pp.plan_id where p.key = 'starter' order by 1 $$,
  $$ values ('monthly', 499.00::numeric), ('yearly', 4990.00::numeric) $$,
  'Starter costs ₹499 / month and ₹4,990 / year'
);
select ok(
  (select is_custom and not is_public from platform.plans where key = 'enterprise')
    and not exists (select 1 from platform.plan_prices pp join platform.plans p on p.id = pp.plan_id
                    where p.key = 'enterprise'),
  'Enterprise is a custom, non-public plan without list prices'
);
select results_eq(
  $$ select pl.metric_key, pl.soft_limit, pl.hard_limit from platform.plan_limits pl
     join platform.plans p on p.id = pl.plan_id
     where p.key = 'starter' and pl.metric_key in ('users', 'branches', 'sms_per_month') order by 1 $$,
  $$ values ('branches', 1::bigint, 1::bigint), ('sms_per_month', 0::bigint, 0::bigint), ('users', 2::bigint, 3::bigint) $$,
  'soft limits are 80% of hard (at least 1, 0 stays 0)'
);
select is(
  (select count(*)::int from platform.plan_modules pm join platform.plans p on p.id = pm.plan_id
   where p.key = 'enterprise'),
  (select count(*)::int from platform.modules where is_sellable),
  'Enterprise includes every sellable and add-on module'
);

-- ── Fixtures ───────────────────────────────────────────────────────────────
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000501', 'owner@example.com');
insert into public.tenants (id, slug, legal_name, display_name, business_type, owner_user_id) values
  ('00000000-0000-0000-0000-00000000f501', 'subs-one', 'One', 'One', 'salon', '00000000-0000-0000-0000-000000000501'),
  ('00000000-0000-0000-0000-00000000f502', 'subs-two', 'Two', 'Two', 'clinic', '00000000-0000-0000-0000-000000000501');

create function pg_temp.plan_id(p_key text) returns uuid language sql as
  $$ select id from platform.plans where key = p_key $$;
create function pg_temp.entitlement(p_module text) returns public.tenant_entitlements language sql as
  $$ select * from public.tenant_entitlements
     where tenant_id = '00000000-0000-0000-0000-00000000f501' and module_key = p_module $$;

-- ── recompute without a subscription: always-on modules only ───────────────
do $$ begin perform app_private.recompute_entitlements('00000000-0000-0000-0000-00000000f501'); end $$;
select results_eq(
  $$ select module_key, source from public.tenant_entitlements
     where tenant_id = '00000000-0000-0000-0000-00000000f501' order by 1 $$,
  $$ select key, 'core'::text from platform.modules where is_core order by 1 $$,
  'without a subscription only the always-on modules are entitled'
);

-- ── Subscriptions ──────────────────────────────────────────────────────────
insert into public.subscriptions (id, tenant_id, plan_id, status, trial_ends_at, current_period_end) values
  ('00000000-0000-0000-0000-00000000a501', '00000000-0000-0000-0000-00000000f501', pg_temp.plan_id('starter'),
   'trialing', now() + interval '14 days', now() + interval '14 days');

select throws_ok(
  $$ insert into public.subscriptions (tenant_id, plan_id, status, current_period_end)
     values ('00000000-0000-0000-0000-00000000f501', pg_temp.plan_id('growth'), 'active', now() + interval '1 month') $$,
  '23505', null, 'a tenant has at most one live subscription'
);
select throws_ok(
  $$ insert into public.subscriptions (tenant_id, plan_id, status, current_period_end)
     values ('00000000-0000-0000-0000-00000000f502', pg_temp.plan_id('starter'), 'trialing', now() + interval '14 days') $$,
  '23514', null, 'a trialing subscription needs trial_ends_at'
);
select throws_ok(
  $$ insert into public.subscriptions (tenant_id, plan_id, status, current_period_start, current_period_end)
     values ('00000000-0000-0000-0000-00000000f502', pg_temp.plan_id('starter'), 'active', now(), now() - interval '1 day') $$,
  '23514', null, 'the period must end after it starts'
);

-- ── Subscription events are recorded and append-only ───────────────────────
select is(
  (select event_type || ':' || to_status from public.subscription_events
   where subscription_id = '00000000-0000-0000-0000-00000000a501'),
  'created:trialing', 'creating a subscription records a created event'
);
select throws_ok(
  $$ update public.subscription_events set event_type = 'tampered' $$,
  '23514', null, 'subscription events cannot be changed'
);

-- ── Subscription items ─────────────────────────────────────────────────────
select throws_ok(
  $$ insert into public.subscription_items (tenant_id, subscription_id, item_type, ref_key)
     values ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000a501', 'module', 'unicorns') $$,
  '23503', null, 'add-on items must reference a known module'
);
select throws_ok(
  $$ insert into public.subscription_items (tenant_id, subscription_id, item_type, ref_key)
     values ('00000000-0000-0000-0000-00000000f502', '00000000-0000-0000-0000-00000000a501', 'module', 'crm') $$,
  '23503', null, 'items cannot point at another tenant''s subscription'
);

-- ── recompute with a Starter trial ─────────────────────────────────────────
do $$ begin perform app_private.recompute_entitlements('00000000-0000-0000-0000-00000000f501'); end $$;
select ok(
  (pg_temp.entitlement('appointments')).source = 'plan'
    and (pg_temp.entitlement('appointments')).valid_until = (select trial_ends_at from public.subscriptions
                                                             where id = '00000000-0000-0000-0000-00000000a501')
    and (pg_temp.entitlement('crm')) is null,
  'Starter entitles Appointments (valid until the trial ends), not CRM'
);
select is(
  (pg_temp.entitlement('business_admin')).limits -> 'users',
  '{"soft": 2, "hard": 3}'::jsonb,
  'plan limits are attached to the module that owns the metric'
);

-- Add-ons: Salon directly, E-commerce which needs Inventory.
insert into public.subscription_items (tenant_id, subscription_id, item_type, ref_key) values
  ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000a501', 'module', 'salon'),
  ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000a501', 'module', 'ecommerce'),
  ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000a501', 'quota_pack', 'sms_per_month');
update public.subscription_items set quantity = 100 where ref_key = 'sms_per_month';
do $$ begin perform app_private.recompute_entitlements('00000000-0000-0000-0000-00000000f501'); end $$;

select ok((pg_temp.entitlement('salon')).source = 'addon' and (pg_temp.entitlement('ecommerce')).source = 'addon',
  'add-on modules are entitled');
select is((pg_temp.entitlement('inventory')).source, 'dependency',
  'hard dependencies of an add-on are entitled automatically');
select is(
  (pg_temp.entitlement('notifications')).limits -> 'sms_per_month',
  '{"soft": 100, "hard": 100}'::jsonb,
  'quota packs add to the plan limit'
);

-- Overrides replace plan limits until they expire.
insert into public.tenant_limit_overrides (tenant_id, metric_key, soft_limit, hard_limit, reason) values
  ('00000000-0000-0000-0000-00000000f501', 'users', 8, 10, 'Pilot customer');
insert into public.tenant_limit_overrides (tenant_id, metric_key, soft_limit, hard_limit, reason, expires_at) values
  ('00000000-0000-0000-0000-00000000f501', 'branches', 5, 5, 'Expired promo', now() - interval '1 day');
do $$ begin perform app_private.recompute_entitlements('00000000-0000-0000-0000-00000000f501'); end $$;
select is((pg_temp.entitlement('business_admin')).limits -> 'users', '{"soft": 8, "hard": 10}'::jsonb,
  'an override replaces the plan limit');
select is((pg_temp.entitlement('business_admin')).limits -> 'branches', '{"soft": 1, "hard": 1}'::jsonb,
  'an expired override is ignored');

-- ── tenant_modules activation ──────────────────────────────────────────────
select ok(
  (select is_enabled from public.tenant_modules
   where tenant_id = '00000000-0000-0000-0000-00000000f501' and module_key = 'salon'),
  'newly entitled modules are enabled automatically'
);
update public.tenant_modules set is_enabled = false, disabled_at = now()
  where tenant_id = '00000000-0000-0000-0000-00000000f501' and module_key = 'salon';
do $$ begin perform app_private.recompute_entitlements('00000000-0000-0000-0000-00000000f501'); end $$;
select ok(
  not (select is_enabled from public.tenant_modules
       where tenant_id = '00000000-0000-0000-0000-00000000f501' and module_key = 'salon'),
  'a module the tenant disabled stays disabled after recompute'
);

-- ── Lifecycle ──────────────────────────────────────────────────────────────
update public.subscriptions set status = 'expired' where id = '00000000-0000-0000-0000-00000000a501';
select is(
  (select from_status || '->' || to_status from public.subscription_events
   where subscription_id = '00000000-0000-0000-0000-00000000a501' and event_type = 'status_changed'),
  'trialing->expired', 'status changes are recorded with from / to'
);
do $$ begin perform app_private.recompute_entitlements('00000000-0000-0000-0000-00000000f501'); end $$;
select ok(
  not exists (select 1 from public.tenant_entitlements
              where tenant_id = '00000000-0000-0000-0000-00000000f501' and source <> 'core'),
  'after expiry only the always-on modules remain entitled'
);
select lives_ok(
  $$ insert into public.subscriptions (tenant_id, plan_id, status, current_period_end)
     values ('00000000-0000-0000-0000-00000000f501', pg_temp.plan_id('growth'), 'active', now() + interval '1 month') $$,
  'resubscribing after expiry creates a new subscription'
);
select throws_ok(
  $$ select app_private.recompute_entitlements('00000000-0000-0000-0000-000000000000') $$,
  'P0002', null, 'recompute rejects an unknown tenant'
);

-- ── usage_counters, privileges ─────────────────────────────────────────────
select throws_ok(
  $$ insert into public.usage_counters (tenant_id, metric_key, period)
     values ('00000000-0000-0000-0000-00000000f501', 'appointments_per_month', '2026-13') $$,
  '23514', null, 'usage periods are ''all'' or YYYY-MM'
);
select function_privs_are('app_private', 'recompute_entitlements', array['uuid'], 'authenticated', array[]::text[],
  'recompute_entitlements is not executable by authenticated');

select * from finish();
rollback;
