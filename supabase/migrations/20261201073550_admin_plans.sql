-- Phase 4 · Task 4.5: plans, prices, modules, features, limits (FR-SA-05) and
-- add-on module prices (FR-SA-04), edited by Super Admins.
--
--   admin_list_plans()                               every plan with current prices,
--                                                    modules, features, limits, subscribers
--   admin_save_plan(key, plan)                       create, or edit details
--   admin_set_plan_price(key, cycle, amount)         new price version (null: stop offering)
--   admin_set_plan_modules(key, modules[])           the sellable modules a plan includes
--   admin_set_plan_feature(key, feature, enabled, value)   enabled null: remove
--   admin_set_plan_limit(key, metric, soft, hard)    both null: unlimited
--   admin_list_module_prices() / admin_set_module_price(module, cycle, amount)
--
-- Viewing: any platform admin with MFA. Changes: Super Admin, audited.
-- Prices are versioned (valid_from / valid_to): a change closes the current row
-- and starts a new one, so history and what a subscriber agreed to stay intact.
-- Modules, features and limits apply at once: live subscriptions on the plan
-- have their entitlements recomputed in the same transaction.
--
-- Error codes: 42501 not allowed · P0002 unknown plan / module / metric ·
-- MZ011 invalid change · 23505 plan key taken · 23514 out-of-range value · 22023 unknown field

-- ── module_prices (FR-SA-04) ───────────────────────────────────────────────
create table platform.module_prices (
  id            uuid primary key default gen_random_uuid(),
  module_key    text not null references platform.modules (key) on delete restrict,
  billing_cycle text not null,
  currency      char(3) not null default 'INR',
  -- GST-exclusive, like plan prices.
  amount        numeric(18, 2) not null,
  valid_from    timestamptz not null default now(),
  valid_to      timestamptz,
  created_at    timestamptz not null default now(),

  constraint module_prices_unique_version unique (module_key, billing_cycle, currency, valid_from),
  constraint module_prices_billing_cycle_check check (billing_cycle in ('monthly', 'yearly')),
  constraint module_prices_currency_format check (currency ~ '^[A-Z]{3}$'),
  constraint module_prices_amount_non_negative check (amount >= 0),
  constraint module_prices_valid_range check (valid_to is null or valid_to > valid_from)
);

-- One current price per module, cycle and currency.
create unique index module_prices_one_current_idx
  on platform.module_prices (module_key, billing_cycle, currency) where valid_to is null;

comment on table platform.module_prices is
  'Add-on module prices (FR-SA-04), versioned like plan_prices. Only sellable / add-on modules.';

alter table platform.module_prices enable row level security;
grant select on platform.module_prices to authenticated;
grant select, insert, update, delete on platform.module_prices to service_role;
-- Public price list: everyone signed in may read it (like the module catalogue).
create policy module_prices_select_all on platform.module_prices
  for select to authenticated using (true);

-- Plan prices get the same "one current price" guarantee.
create unique index if not exists plan_prices_one_current_idx
  on platform.plan_prices (plan_id, billing_cycle, currency) where valid_to is null;

-- ── Helpers ────────────────────────────────────────────────────────────────
create or replace function app_private.require_super_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.is_platform_admin(array['super_admin']) then
    raise exception 'Super Admins only' using errcode = '42501';
  end if;
  return (select auth.uid());
end;
$$;

create or replace function app_private.plan_id(p_key text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select id into v_id from platform.plans where key = p_key;
  if v_id is null then
    raise exception 'unknown plan %', p_key using errcode = 'P0002';
  end if;
  return v_id;
end;
$$;

-- Recomputes every business with a live subscription on the plan.
create or replace function app_private.recompute_entitlements_for_plan(p_plan_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_count  integer := 0;
begin
  for v_tenant in
    select distinct tenant_id from public.subscriptions
    where plan_id = p_plan_id and status not in ('expired', 'closed')
  loop
    perform app_private.recompute_entitlements(v_tenant);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function app_private.require_super_admin() from public;
revoke all on function app_private.plan_id(text) from public;
revoke all on function app_private.recompute_entitlements_for_plan(uuid) from public;

-- ── admin_list_plans ───────────────────────────────────────────────────────
create or replace function public.admin_list_plans()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'key', p.key, 'name', p.name, 'description', p.description,
      'is_public', p.is_public, 'is_custom', p.is_custom, 'is_active', p.is_active,
      'trial_days', p.trial_days, 'grace_days', p.grace_days, 'read_only_days', p.read_only_days,
      'sort', p.sort,
      'prices', coalesce((
        select jsonb_agg(jsonb_build_object('billing_cycle', pp.billing_cycle, 'currency', pp.currency,
                                            'amount', pp.amount, 'valid_from', pp.valid_from)
                         order by pp.billing_cycle desc)
        from platform.plan_prices pp where pp.plan_id = p.id and pp.valid_to is null), '[]'::jsonb),
      'modules', coalesce((
        select jsonb_agg(pm.module_key order by pm.module_key)
        from platform.plan_modules pm where pm.plan_id = p.id), '[]'::jsonb),
      'features', coalesce((
        select jsonb_agg(jsonb_build_object('key', f.feature_key, 'enabled', f.enabled, 'value', f.value)
                         order by f.feature_key)
        from platform.plan_features f where f.plan_id = p.id), '[]'::jsonb),
      'limits', coalesce((
        select jsonb_agg(jsonb_build_object('metric', l.metric_key, 'soft', l.soft_limit, 'hard', l.hard_limit)
                         order by l.metric_key)
        from platform.plan_limits l where l.plan_id = p.id), '[]'::jsonb),
      'subscribers', (select count(*) from public.subscriptions s
                      where s.plan_id = p.id and s.status not in ('expired', 'closed'))
    ) order by p.sort, p.key)
    from platform.plans p
  ), '[]'::jsonb);
end;
$$;

-- ── admin_save_plan ────────────────────────────────────────────────────────
-- p_plan: { name, description, is_public, is_custom, is_active, trial_days,
-- grace_days, read_only_days, sort }. A new key creates the plan (name required).
create or replace function public.admin_save_plan(p_key text, p_plan jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_super_admin();
  v_before platform.plans%rowtype;
  v_after  platform.plans%rowtype;
begin
  perform app_private.reject_unknown_keys(p_plan, array['name', 'description', 'is_public', 'is_custom',
    'is_active', 'trial_days', 'grace_days', 'read_only_days', 'sort']);

  select * into v_before from platform.plans where key = p_key for update;
  if not found then
    insert into platform.plans (key, name, description, is_public, is_custom, is_active,
                                trial_days, grace_days, read_only_days, sort)
    values (p_key, btrim(p_plan ->> 'name'), nullif(btrim(p_plan ->> 'description'), ''),
            coalesce((p_plan ->> 'is_public')::boolean, false),
            coalesce((p_plan ->> 'is_custom')::boolean, false),
            coalesce((p_plan ->> 'is_active')::boolean, true),
            coalesce((p_plan ->> 'trial_days')::int, 14), coalesce((p_plan ->> 'grace_days')::int, 7),
            coalesce((p_plan ->> 'read_only_days')::int, 30), coalesce((p_plan ->> 'sort')::int, 100))
    returning * into v_after;
  else
    update platform.plans set
      name           = case when p_plan ? 'name' then btrim(p_plan ->> 'name') else name end,
      description    = case when p_plan ? 'description' then nullif(btrim(p_plan ->> 'description'), '') else description end,
      is_public      = coalesce((p_plan ->> 'is_public')::boolean, is_public),
      is_custom      = coalesce((p_plan ->> 'is_custom')::boolean, is_custom),
      is_active      = coalesce((p_plan ->> 'is_active')::boolean, is_active),
      trial_days     = coalesce((p_plan ->> 'trial_days')::int, trial_days),
      grace_days     = coalesce((p_plan ->> 'grace_days')::int, grace_days),
      read_only_days = coalesce((p_plan ->> 'read_only_days')::int, read_only_days),
      sort           = coalesce((p_plan ->> 'sort')::int, sort)
    where key = p_key
    returning * into v_after;
  end if;

  perform app_private.record_audit(null, 'platform_admin', v_admin,
    case when v_before.id is null then 'plan.created' else 'plan.updated' end, 'plan', p_key,
    jsonb_build_object('before', case when v_before.id is null then null else to_jsonb(v_before) end,
                       'after', to_jsonb(v_after)));
end;
$$;

-- ── Prices (versioned) ─────────────────────────────────────────────────────
create or replace function public.admin_set_plan_price(p_key text, p_billing_cycle text, p_amount numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin   uuid := app_private.require_super_admin();
  v_plan    uuid := app_private.plan_id(p_key);
  v_current numeric;
  -- clock_timestamp, not now(): two changes in one transaction must not share a version time.
  v_at      timestamptz := clock_timestamp();
begin
  if p_billing_cycle not in ('monthly', 'yearly') then
    raise exception 'billing cycle must be monthly or yearly' using errcode = 'MZ011';
  end if;

  select amount into v_current from platform.plan_prices
  where plan_id = v_plan and billing_cycle = p_billing_cycle and currency = 'INR' and valid_to is null
  for update;
  if v_current is not distinct from p_amount then
    return; -- nothing to change
  end if;

  update platform.plan_prices set valid_to = v_at
  where plan_id = v_plan and billing_cycle = p_billing_cycle and currency = 'INR' and valid_to is null;
  if p_amount is not null then
    insert into platform.plan_prices (plan_id, billing_cycle, currency, amount, valid_from)
    values (v_plan, p_billing_cycle, 'INR', round(p_amount, 2), v_at);
  end if;

  perform app_private.record_audit(null, 'platform_admin', v_admin, 'plan.price_changed', 'plan', p_key,
    jsonb_build_object('billing_cycle', p_billing_cycle, 'before', v_current, 'after', round(p_amount, 2)));
end;
$$;

create or replace function public.admin_set_module_price(p_module_key text, p_billing_cycle text, p_amount numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin   uuid := app_private.require_super_admin();
  v_current numeric;
  v_at      timestamptz := clock_timestamp();
begin
  if not exists (select 1 from platform.modules where key = p_module_key) then
    raise exception 'unknown module %', p_module_key using errcode = 'P0002';
  end if;
  if not exists (select 1 from platform.modules where key = p_module_key and is_sellable) then
    raise exception 'only sellable and add-on modules have prices' using errcode = 'MZ011';
  end if;
  if p_billing_cycle not in ('monthly', 'yearly') then
    raise exception 'billing cycle must be monthly or yearly' using errcode = 'MZ011';
  end if;

  select amount into v_current from platform.module_prices
  where module_key = p_module_key and billing_cycle = p_billing_cycle and currency = 'INR' and valid_to is null
  for update;
  if v_current is not distinct from p_amount then
    return;
  end if;

  update platform.module_prices set valid_to = v_at
  where module_key = p_module_key and billing_cycle = p_billing_cycle and currency = 'INR' and valid_to is null;
  if p_amount is not null then
    insert into platform.module_prices (module_key, billing_cycle, currency, amount, valid_from)
    values (p_module_key, p_billing_cycle, 'INR', round(p_amount, 2), v_at);
  end if;

  perform app_private.record_audit(null, 'platform_admin', v_admin, 'module.price_changed', 'module', p_module_key,
    jsonb_build_object('billing_cycle', p_billing_cycle, 'before', v_current, 'after', round(p_amount, 2)));
end;
$$;

create or replace function public.admin_list_module_prices()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'key', m.key, 'name', m.name, 'kind', m.kind, 'is_active', m.is_active,
      'prices', coalesce((
        select jsonb_agg(jsonb_build_object('billing_cycle', mp.billing_cycle, 'currency', mp.currency,
                                            'amount', mp.amount, 'valid_from', mp.valid_from)
                         order by mp.billing_cycle desc)
        from platform.module_prices mp where mp.module_key = m.key and mp.valid_to is null), '[]'::jsonb)
    ) order by m.sort, m.key)
    from platform.modules m where m.is_sellable
  ), '[]'::jsonb);
end;
$$;

-- ── Modules, features, limits (recompute the plan's businesses) ────────────
create or replace function public.admin_set_plan_modules(p_key text, p_modules text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin   uuid := app_private.require_super_admin();
  v_plan    uuid := app_private.plan_id(p_key);
  v_before  text[];
  v_bad     text;
begin
  select m into v_bad from unnest(coalesce(p_modules, '{}')) m
  where not exists (select 1 from platform.modules pm where pm.key = m and pm.is_sellable)
  limit 1;
  if v_bad is not null then
    raise exception '% is not a sellable module (core modules are always included)', v_bad using errcode = 'MZ011';
  end if;

  select coalesce(array_agg(module_key order by module_key), '{}') into v_before
  from platform.plan_modules where plan_id = v_plan;

  delete from platform.plan_modules where plan_id = v_plan and module_key <> all (coalesce(p_modules, '{}'));
  insert into platform.plan_modules (plan_id, module_key)
  select v_plan, m from unnest(coalesce(p_modules, '{}')) m
  on conflict do nothing;

  perform app_private.record_audit(null, 'platform_admin', v_admin, 'plan.modules_changed', 'plan', p_key,
    jsonb_build_object('before', v_before,
                       'after', (select coalesce(array_agg(distinct m order by m), '{}') from unnest(coalesce(p_modules, '{}')) m)));
  return jsonb_build_object('businesses_recomputed', app_private.recompute_entitlements_for_plan(v_plan));
end;
$$;

create or replace function public.admin_set_plan_feature(p_key text, p_feature_key text, p_enabled boolean, p_value jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := app_private.require_super_admin();
  v_plan  uuid := app_private.plan_id(p_key);
begin
  if p_feature_key !~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'
     or not exists (select 1 from platform.modules where key = split_part(p_feature_key, '.', 1)) then
    raise exception 'features look like <module>.<feature>' using errcode = 'MZ011';
  end if;

  if p_enabled is null then
    delete from platform.plan_features where plan_id = v_plan and feature_key = p_feature_key;
  else
    insert into platform.plan_features (plan_id, feature_key, enabled, value)
    values (v_plan, p_feature_key, p_enabled, p_value)
    on conflict (plan_id, feature_key) do update set enabled = excluded.enabled, value = excluded.value;
  end if;

  perform app_private.record_audit(null, 'platform_admin', v_admin, 'plan.feature_changed', 'plan', p_key,
    jsonb_build_object('feature', p_feature_key, 'enabled', p_enabled, 'value', p_value));
  return jsonb_build_object('businesses_recomputed', app_private.recompute_entitlements_for_plan(v_plan));
end;
$$;

create or replace function public.admin_set_plan_limit(p_key text, p_metric text, p_soft bigint, p_hard bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := app_private.require_super_admin();
  v_plan  uuid := app_private.plan_id(p_key);
  v_before jsonb;
begin
  if not exists (select 1 from platform.usage_metrics where key = p_metric) then
    raise exception 'unknown metric %', p_metric using errcode = 'P0002';
  end if;
  select jsonb_build_object('soft', soft_limit, 'hard', hard_limit) into v_before
  from platform.plan_limits where plan_id = v_plan and metric_key = p_metric;

  if p_soft is null and p_hard is null then
    delete from platform.plan_limits where plan_id = v_plan and metric_key = p_metric;
  else
    insert into platform.plan_limits (plan_id, metric_key, soft_limit, hard_limit)
    values (v_plan, p_metric, p_soft, p_hard)
    on conflict (plan_id, metric_key) do update set soft_limit = excluded.soft_limit, hard_limit = excluded.hard_limit;
  end if;

  perform app_private.record_audit(null, 'platform_admin', v_admin, 'plan.limit_changed', 'plan', p_key,
    jsonb_build_object('metric', p_metric, 'before', v_before, 'after', jsonb_build_object('soft', p_soft, 'hard', p_hard)));
  return jsonb_build_object('businesses_recomputed', app_private.recompute_entitlements_for_plan(v_plan));
end;
$$;

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.admin_list_plans() from public, anon;
revoke all on function public.admin_save_plan(text, jsonb) from public, anon;
revoke all on function public.admin_set_plan_price(text, text, numeric) from public, anon;
revoke all on function public.admin_set_module_price(text, text, numeric) from public, anon;
revoke all on function public.admin_list_module_prices() from public, anon;
revoke all on function public.admin_set_plan_modules(text, text[]) from public, anon;
revoke all on function public.admin_set_plan_feature(text, text, boolean, jsonb) from public, anon;
revoke all on function public.admin_set_plan_limit(text, text, bigint, bigint) from public, anon;
grant execute on function public.admin_list_plans() to authenticated;
grant execute on function public.admin_save_plan(text, jsonb) to authenticated;
grant execute on function public.admin_set_plan_price(text, text, numeric) to authenticated;
grant execute on function public.admin_set_module_price(text, text, numeric) to authenticated;
grant execute on function public.admin_list_module_prices() to authenticated;
grant execute on function public.admin_set_plan_modules(text, text[]) to authenticated;
grant execute on function public.admin_set_plan_feature(text, text, boolean, jsonb) to authenticated;
grant execute on function public.admin_set_plan_limit(text, text, bigint, bigint) to authenticated;
