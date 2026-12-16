-- Task 2.10: entitlement computation and dependency resolution (§12.2, §16.1, §17),
-- beyond the basic paths in 005_subscriptions.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(8);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000001101', 'owner@example.com');
insert into public.tenants (id, slug, legal_name, display_name, business_type, owner_user_id) values
  ('00000000-0000-0000-0000-00000000bb01', 'ent-one', 'One', 'One', 'clinic', '00000000-0000-0000-0000-000000001101'),
  ('00000000-0000-0000-0000-00000000bb02', 'ent-two', 'Two', 'Two', 'clinic', '00000000-0000-0000-0000-000000001101');

create function pg_temp.entitled(p_tenant uuid) returns text[] language sql as $$
  select coalesce(array_agg(module_key order by module_key), '{}') from public.tenant_entitlements where tenant_id = p_tenant
$$;
create function pg_temp.source(p_tenant uuid, p_module text) returns text language sql as $$
  select source from public.tenant_entitlements where tenant_id = p_tenant and module_key = p_module
$$;

-- T1: Starter (Appointments) + Clinical Records as an add-on.
insert into public.subscriptions (id, tenant_id, plan_id, status, current_period_end)
select '00000000-0000-0000-0000-00000000cc01', '00000000-0000-0000-0000-00000000bb01', id, 'active', now() + interval '1 month'
from platform.plans where key = 'starter';
insert into public.subscription_items (tenant_id, subscription_id, item_type, ref_key) values
  ('00000000-0000-0000-0000-00000000bb01', '00000000-0000-0000-0000-00000000cc01', 'module', 'clinic_records');
do $$ begin perform app_private.recompute_entitlements('00000000-0000-0000-0000-00000000bb01'); end $$;

-- clinic_records → clinic → appointments → core → notifications → platform (§12.2).
select ok(
  pg_temp.source('00000000-0000-0000-0000-00000000bb01', 'clinic_records') = 'addon'
    and pg_temp.source('00000000-0000-0000-0000-00000000bb01', 'clinic') = 'dependency'
    and pg_temp.source('00000000-0000-0000-0000-00000000bb01', 'appointments') = 'plan',
  'hard dependencies are resolved transitively, keeping the strongest source'
);
select ok(
  not ('crm' = any (pg_temp.entitled('00000000-0000-0000-0000-00000000bb01')))
    and not ('reporting' = any (pg_temp.entitled('00000000-0000-0000-0000-00000000bb01'))),
  'optional (soft) dependencies are not entitled automatically'
);
-- Paid by hand: the period end plus the plan's grace days, the grace the
-- lifecycle job then starts (Task 9.3).
select is(
  (select valid_until from public.tenant_entitlements
   where tenant_id = '00000000-0000-0000-0000-00000000bb01' and module_key = 'appointments'),
  (select s.current_period_end + make_interval(days => p.grace_days)
   from public.subscriptions s join platform.plans p on p.id = s.plan_id
   where s.id = '00000000-0000-0000-0000-00000000cc01'),
  'an active subscription entitles until the end of the current period and its grace'
);

-- Recomputing again gives exactly the same result.
create temp table snapshot as
select module_key, features, limits, source, valid_until
from public.tenant_entitlements where tenant_id = '00000000-0000-0000-0000-00000000bb01';
do $$ begin perform app_private.recompute_entitlements('00000000-0000-0000-0000-00000000bb01'); end $$;
select set_eq(
  $$ select module_key, features, limits, source, valid_until from public.tenant_entitlements
     where tenant_id = '00000000-0000-0000-0000-00000000bb01' $$,
  $$ select * from snapshot $$,
  'recompute is idempotent'
);

-- Plan features flow into the entitlement of their module.
insert into platform.plan_features (plan_id, feature_key, enabled, value)
select id, 'appointments.waitlist', true, null from platform.plans where key = 'starter';
insert into platform.plan_features (plan_id, feature_key, enabled, value)
select id, 'appointments.max_resources', true, '3'::jsonb from platform.plans where key = 'starter';
do $$ begin perform app_private.recompute_entitlements('00000000-0000-0000-0000-00000000bb01'); end $$;
select is(
  (select features from public.tenant_entitlements
   where tenant_id = '00000000-0000-0000-0000-00000000bb01' and module_key = 'appointments'),
  '{"appointments.waitlist": true, "appointments.max_resources": 3}'::jsonb,
  'plan features appear on their module (value, or enabled when no value)'
);

-- A deactivated module is not entitled, even when bought.
update platform.modules set is_active = false where key = 'clinic_records';
do $$ begin perform app_private.recompute_entitlements('00000000-0000-0000-0000-00000000bb01'); end $$;
select ok(
  pg_temp.source('00000000-0000-0000-0000-00000000bb01', 'clinic_records') is null,
  'deactivated modules are not entitled'
);
update platform.modules set is_active = true where key = 'clinic_records';

-- T2: Enterprise → every active module.
insert into public.subscriptions (tenant_id, plan_id, status, current_period_end)
select '00000000-0000-0000-0000-00000000bb02', id, 'active', now() + interval '1 year'
from platform.plans where key = 'enterprise';
do $$ begin perform app_private.recompute_entitlements('00000000-0000-0000-0000-00000000bb02'); end $$;
select is(
  pg_temp.entitled('00000000-0000-0000-0000-00000000bb02'),
  (select array_agg(key order by key) from platform.modules where is_active),
  'Enterprise entitles every active module'
);

-- Grace: entitlements last until the grace period ends.
update public.subscriptions set status = 'grace', grace_ends_at = now() + interval '7 days'
where tenant_id = '00000000-0000-0000-0000-00000000bb02';
do $$ begin perform app_private.recompute_entitlements('00000000-0000-0000-0000-00000000bb02'); end $$;
select is(
  (select valid_until from public.tenant_entitlements
   where tenant_id = '00000000-0000-0000-0000-00000000bb02' and module_key = 'crm'),
  (select grace_ends_at from public.subscriptions where tenant_id = '00000000-0000-0000-0000-00000000bb02'),
  'during grace, entitlements are valid until the grace period ends'
);

select * from finish();
rollback;
