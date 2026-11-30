-- Task 2.6: feature_flags, feature_flag_rules, platform_admins, platform_settings
-- (migration 20261130064751_create_flags_and_platform_admins).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(28);

-- ── Tables, RLS, privileges ────────────────────────────────────────────────
select has_table('platform', 'feature_flags', 'feature_flags exists');
select has_table('platform', 'feature_flag_rules', 'feature_flag_rules exists');
select has_table('platform', 'platform_admins', 'platform_admins exists');
select has_table('platform', 'platform_settings', 'platform_settings exists');
select ok(
  (select bool_and(relrowsecurity) from pg_class
   where oid in ('platform.feature_flags'::regclass, 'platform.feature_flag_rules'::regclass,
                 'platform.platform_admins'::regclass, 'platform.platform_settings'::regclass)),
  'RLS on all four tables'
);
select is(
  (select count(*)::int from information_schema.role_table_grants
   where table_schema = 'platform'
     and table_name in ('feature_flags', 'feature_flag_rules', 'platform_admins', 'platform_settings')
     and grantee in ('anon', 'authenticated', 'service_role')),
  0, 'API roles have no privileges yet (granted with policies in 2.8)'
);

-- ── Fixtures ───────────────────────────────────────────────────────────────
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000601', 'owner@example.com'),
  ('00000000-0000-0000-0000-000000000602', 'admin1@example.com'),
  ('00000000-0000-0000-0000-000000000603', 'admin2@example.com');
insert into public.tenants (id, slug, legal_name, display_name, business_type, owner_user_id) values
  ('00000000-0000-0000-0000-00000000f601', 'flags-one', 'One', 'One', 'salon', '00000000-0000-0000-0000-000000000601'),
  ('00000000-0000-0000-0000-00000000f602', 'flags-two', 'Two', 'Two', 'salon', '00000000-0000-0000-0000-000000000601');
insert into public.subscriptions (tenant_id, plan_id, status, current_period_end)
select '00000000-0000-0000-0000-00000000f602', id, 'active', now() + interval '1 month'
from platform.plans where key = 'growth';

insert into platform.feature_flags (key, description, type, default_enabled) values
  ('appointments.waitlist', 'Waitlist for full slots', 'beta', false),
  ('ops.new_checkout', 'New checkout flow', 'kill_switch', true),
  ('ops.rollout_demo', 'Rollout demo', 'release', false);

-- ── Flag constraints ───────────────────────────────────────────────────────
select throws_ok(
  $$ insert into platform.feature_flags (key, description) values ('nodot', 'x') $$,
  '23514', null, 'flag keys are dotted (module.feature or area.name)'
);
select throws_ok(
  $$ insert into platform.feature_flags (key, description, type) values ('ops.x', 'x', 'experiment') $$,
  '23514', null, 'unknown flag types are rejected'
);
select throws_ok(
  $$ insert into platform.feature_flag_rules (flag_key, scope, enabled, plan_id)
     select 'appointments.waitlist', 'tenant', true, id from platform.plans where key = 'growth' $$,
  '23514', null, 'a tenant rule must target a tenant (and only a tenant)'
);
select throws_ok(
  $$ insert into platform.feature_flag_rules (flag_key, scope, enabled, tenant_id, rollout_percent)
     values ('appointments.waitlist', 'tenant', true, '00000000-0000-0000-0000-00000000f601', 50) $$,
  '23514', null, 'percentage rollout is only for global rules'
);
select throws_ok(
  $$ insert into platform.feature_flag_rules (flag_key, scope, enabled, rollout_percent)
     values ('ops.rollout_demo', 'global', true, 101) $$,
  '23514', null, 'rollout is a percentage (0–100)'
);

-- ── Evaluation order: tenant → plan → global rollout → default ────────────
select ok(not app_private.feature_flag_enabled('does.not_exist', '00000000-0000-0000-0000-00000000f601'),
  'unknown flags are off');
select ok(not app_private.feature_flag_enabled('appointments.waitlist', '00000000-0000-0000-0000-00000000f601'),
  'without rules the default applies (off)');
select ok(app_private.feature_flag_enabled('ops.new_checkout', '00000000-0000-0000-0000-00000000f601'),
  'without rules the default applies (kill switch on)');

insert into platform.feature_flag_rules (flag_key, scope, enabled)
values ('ops.new_checkout', 'global', false);
select ok(not app_private.feature_flag_enabled('ops.new_checkout', '00000000-0000-0000-0000-00000000f601'),
  'a global rule overrides the default (kill switch pulled)');

insert into platform.feature_flag_rules (flag_key, scope, enabled, plan_id)
select 'appointments.waitlist', 'plan', true, id from platform.plans where key = 'growth';
select ok(app_private.feature_flag_enabled('appointments.waitlist', '00000000-0000-0000-0000-00000000f602'),
  'a plan rule applies to tenants on that plan');
select ok(not app_private.feature_flag_enabled('appointments.waitlist', '00000000-0000-0000-0000-00000000f601'),
  'a plan rule does not apply to tenants without that plan');

insert into platform.feature_flag_rules (flag_key, scope, enabled, tenant_id)
values ('appointments.waitlist', 'tenant', false, '00000000-0000-0000-0000-00000000f602');
select ok(not app_private.feature_flag_enabled('appointments.waitlist', '00000000-0000-0000-0000-00000000f602'),
  'a tenant rule beats the plan rule');
select throws_ok(
  $$ insert into platform.feature_flag_rules (flag_key, scope, enabled, tenant_id)
     values ('appointments.waitlist', 'tenant', true, '00000000-0000-0000-0000-00000000f602') $$,
  '23505', null, 'one rule per flag and tenant'
);

-- Percentage rollout: stable per tenant, roughly the requested share.
insert into platform.feature_flag_rules (flag_key, scope, enabled, rollout_percent)
values ('ops.rollout_demo', 'global', true, 50);
create temp table sample as select gen_random_uuid() as tenant_id from generate_series(1, 400);
select ok(
  (select count(*) from sample s
   where app_private.rollout_bucket('ops.rollout_demo', s.tenant_id) < 50) between 140 and 260,
  'a 50% rollout selects about half of the tenants'
);
select is(
  app_private.rollout_bucket('ops.rollout_demo', '00000000-0000-0000-0000-00000000f601'),
  app_private.rollout_bucket('ops.rollout_demo', '00000000-0000-0000-0000-00000000f601'),
  'the rollout bucket of a tenant is stable'
);
update platform.feature_flag_rules set rollout_percent = 100 where flag_key = 'ops.rollout_demo';
select ok(app_private.feature_flag_enabled('ops.rollout_demo', '00000000-0000-0000-0000-00000000f601'),
  'a 100% rollout enables the flag for everyone');
update platform.feature_flag_rules set rollout_percent = 0 where flag_key = 'ops.rollout_demo';
select ok(not app_private.feature_flag_enabled('ops.rollout_demo', '00000000-0000-0000-0000-00000000f601'),
  'a 0% rollout falls back to the default');

-- ── Platform admins ────────────────────────────────────────────────────────
select throws_ok(
  $$ insert into platform.platform_admins (user_id, role, mfa_required)
     values ('00000000-0000-0000-0000-000000000602', 'super_admin', false) $$,
  '23514', null, 'Super Admins must have MFA required'
);
insert into platform.platform_admins (user_id, role) values ('00000000-0000-0000-0000-000000000602', 'super_admin');

set constraints platform.platform_admins_keep_a_super_admin immediate;
select throws_ok(
  $$ update platform.platform_admins set is_active = false, deactivated_at = now()
     where user_id = '00000000-0000-0000-0000-000000000602' $$,
  '23514', null, 'the last active Super Admin cannot be deactivated'
);
insert into platform.platform_admins (user_id, role) values ('00000000-0000-0000-0000-000000000603', 'super_admin');
select lives_ok(
  $$ update platform.platform_admins set is_active = false, deactivated_at = now()
     where user_id = '00000000-0000-0000-0000-000000000602' $$,
  'a Super Admin can be deactivated while another one is active'
);

-- ── Settings, privileges ───────────────────────────────────────────────────
select is((select value from platform.platform_settings where key = 'billing.gst_rate_percent'), '18'::jsonb,
  'the GST rate setting is seeded at 18%');
select function_privs_are('app_private', 'feature_flag_enabled', array['text', 'uuid'], 'authenticated', array[]::text[],
  'feature_flag_enabled is not executable by authenticated');

select * from finish();
rollback;
