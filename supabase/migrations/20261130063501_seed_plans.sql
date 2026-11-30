-- Phase 2 · Task 2.5: initial plans (§2.2). Starting data only.
--
-- Plans, prices, modules per plan and limits are configuration owned by Super
-- Admin (Phase 4), not code. This migration runs once; every insert skips rows
-- that already exist, so it never overwrites later edits.
--
-- Prices are GST-exclusive INR (§2.2: 18% GST is added on the platform invoice).
-- Yearly = 10 × monthly (two months free).
-- Soft limit (warning) = 80% of the hard limit (block), at least 1; NULL / no row = unlimited.
-- Always-on modules (platform / core kinds) are not listed per plan.

insert into platform.plans
  (key, name, description, is_public, is_custom, trial_days, grace_days, read_only_days, sort)
values
  ('starter',      'Starter',      'Single location, one module, a few users.',             true,  false, 14, 7, 30, 10),
  ('growth',       'Growth',       'Small business: core modules and up to two branches.',  true,  false, 14, 7, 30, 20),
  ('professional', 'Professional', 'Multi-branch: most modules and higher limits.',         true,  false, 14, 7, 30, 30),
  ('enterprise',   'Enterprise',   'Chains: every module, custom limits and pricing.',      false, true,   0, 7, 30, 40)
on conflict (key) do nothing;

-- Prices (Enterprise is priced per contract).
insert into platform.plan_prices (plan_id, billing_cycle, currency, amount)
select p.id, v.billing_cycle, 'INR', v.amount
from (values
  ('starter',      'monthly',   499.00), ('starter',      'yearly',  4990.00),
  ('growth',       'monthly',   999.00), ('growth',       'yearly',  9990.00),
  ('professional', 'monthly',  1999.00), ('professional', 'yearly', 19990.00)
) as v (plan_key, billing_cycle, amount)
join platform.plans p on p.key = v.plan_key
where not exists (select 1 from platform.plan_prices pp where pp.plan_id = p.id);

-- Modules per plan.
insert into platform.plan_modules (plan_id, module_key)
select p.id, v.module_key
from (values
  ('starter',      'appointments'),
  ('growth',       'appointments'), ('growth', 'crm'), ('growth', 'reporting'),
  ('professional', 'appointments'), ('professional', 'crm'), ('professional', 'reporting'),
  ('professional', 'salon'), ('professional', 'clinic'), ('professional', 'inventory'),
  ('professional', 'ecommerce'), ('professional', 'integrations')
) as v (plan_key, module_key)
join platform.plans p on p.key = v.plan_key
on conflict do nothing;

-- Enterprise: every sellable and add-on module.
insert into platform.plan_modules (plan_id, module_key)
select p.id, m.key
from platform.plans p
cross join platform.modules m
where p.key = 'enterprise' and m.is_sellable
on conflict do nothing;

-- Hard limits; soft limits are derived (80%, at least 1, 0 stays 0).
insert into platform.plan_limits (plan_id, metric_key, soft_limit, hard_limit)
select p.id, v.metric_key,
       case when v.hard_limit = 0 then 0 else greatest(1, floor(v.hard_limit * 0.8))::bigint end,
       v.hard_limit
from (values
  ('starter',      'users',                  3::bigint),
  ('starter',      'branches',               1),
  ('starter',      'customers',              1000),
  ('starter',      'appointments_per_month', 500),
  ('starter',      'storage_bytes',          1073741824),   -- 1 GB
  ('starter',      'sms_per_month',          0),
  ('starter',      'whatsapp_per_month',     0),
  ('growth',       'users',                  10),
  ('growth',       'branches',               2),
  ('growth',       'customers',              5000),
  ('growth',       'appointments_per_month', 2000),
  ('growth',       'storage_bytes',          5368709120),   -- 5 GB
  ('growth',       'sms_per_month',          500),
  ('growth',       'whatsapp_per_month',     500),
  ('professional', 'users',                  25),
  ('professional', 'branches',               5),
  ('professional', 'customers',              25000),
  ('professional', 'appointments_per_month', 10000),
  ('professional', 'storage_bytes',          21474836480),  -- 20 GB
  ('professional', 'sms_per_month',          2000),
  ('professional', 'whatsapp_per_month',     2000)
) as v (plan_key, metric_key, hard_limit)
join platform.plans p on p.key = v.plan_key
on conflict do nothing;
