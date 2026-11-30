-- Phase 2 · Task 2.5: plans, usage metrics, subscriptions, entitlements, usage counters.
-- Requirements: §2.2 (plans), §8.B (usage & quotas), §16 (subscription model and
-- lifecycle), §17 (module activation), §24.1.
--
-- platform.usage_metrics comes from code (registry → catalogue sync migration).
-- platform.plans* are DB-only configuration (Super Admin); seeded once by
-- *_seed_plans.sql and never overwritten.
--
-- As in 2.2–2.4: RLS on, no grants or policies until Task 2.8.

-- ── Shared trigger: append-only tables ─────────────────────────────────────
create or replace function app_private.prevent_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is append-only: % is not allowed', tg_table_name, lower(tg_op)
    using errcode = 'check_violation';
end;
$$;

comment on function app_private.prevent_mutation() is
  'BEFORE UPDATE OR DELETE trigger for append-only history tables.';
revoke all on function app_private.prevent_mutation() from public;

-- ── platform.usage_metrics (from the registry) ─────────────────────────────
create table platform.usage_metrics (
  key        text primary key,
  name       text not null,
  -- gauge: current count · period: per calendar month
  type       text not null,
  unit       text not null,
  module_key text not null references platform.modules (key) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint usage_metrics_key_format check (key ~ '^[a-z][a-z0-9_]*$'),
  constraint usage_metrics_type_check check (type in ('gauge', 'period')),
  constraint usage_metrics_period_naming check ((type = 'period') = (key like '%\_per\_month')),
  constraint usage_metrics_unit_check check (unit in ('count', 'bytes', 'inr'))
);

comment on table platform.usage_metrics is
  'Usage metrics (§8.B), from src/modules/registry.ts via the catalogue sync migration.';

-- ── platform.plans and their configuration (DB-only) ───────────────────────
create table platform.plans (
  id             uuid primary key default gen_random_uuid(),
  key            text not null,
  name           text not null,
  description    text,
  is_public      boolean not null default true,
  -- Custom (Enterprise) plans are priced per contract: no plan_prices rows needed.
  is_custom      boolean not null default false,
  trial_days     integer not null default 14,
  grace_days     integer not null default 7,
  read_only_days integer not null default 30,
  sort           integer not null default 0,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint plans_key_key unique (key),
  constraint plans_key_format check (key ~ '^[a-z][a-z0-9_]*$'),
  constraint plans_name_length check (char_length(btrim(name)) between 1 and 100),
  constraint plans_trial_days_range check (trial_days between 0 and 365),
  constraint plans_grace_days_range check (grace_days between 0 and 90),
  constraint plans_read_only_days_range check (read_only_days between 0 and 365)
);

comment on table platform.plans is 'Subscription plans (§2.2). Configuration, editable by Super Admin.';

create table platform.plan_prices (
  id               uuid primary key default gen_random_uuid(),
  plan_id          uuid not null references platform.plans (id) on delete restrict,
  billing_cycle    text not null,
  currency         char(3) not null default 'INR',
  -- GST-exclusive (§2.2): tax is added on the platform invoice.
  amount           numeric(18, 2) not null,
  provider_plan_id text,
  valid_from       timestamptz not null default now(),
  valid_to         timestamptz,
  created_at       timestamptz not null default now(),

  constraint plan_prices_unique_version unique (plan_id, billing_cycle, currency, valid_from),
  constraint plan_prices_billing_cycle_check check (billing_cycle in ('monthly', 'yearly')),
  constraint plan_prices_currency_format check (currency ~ '^[A-Z]{3}$'),
  constraint plan_prices_amount_non_negative check (amount >= 0),
  constraint plan_prices_valid_range check (valid_to is null or valid_to > valid_from)
);

comment on table platform.plan_prices is
  'Versioned prices: a change adds a row with a new valid_from; existing subscriptions keep theirs until renewal.';

create table platform.plan_modules (
  plan_id    uuid not null references platform.plans (id) on delete cascade,
  module_key text not null references platform.modules (key) on delete restrict,
  primary key (plan_id, module_key)
);

comment on table platform.plan_modules is
  'Modules included in a plan. Always-on modules (platform/core kinds) are not listed; dependencies are resolved by recompute_entitlements().';

create table platform.plan_features (
  plan_id     uuid not null references platform.plans (id) on delete cascade,
  -- `{module}.{feature}`, as defined in the registry.
  feature_key text not null,
  enabled     boolean not null default true,
  value       jsonb,
  primary key (plan_id, feature_key),
  constraint plan_features_key_format check (feature_key ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$')
);

create table platform.plan_limits (
  plan_id    uuid not null references platform.plans (id) on delete cascade,
  metric_key text not null references platform.usage_metrics (key) on delete restrict,
  -- NULL = no limit. soft → warning, hard → block (§8.B).
  soft_limit bigint,
  hard_limit bigint,
  primary key (plan_id, metric_key),
  constraint plan_limits_non_negative check (coalesce(soft_limit, 0) >= 0 and coalesce(hard_limit, 0) >= 0),
  constraint plan_limits_soft_le_hard check (soft_limit is null or hard_limit is null or soft_limit <= hard_limit)
);

comment on table platform.plan_limits is 'Per-plan limits. A metric without a row is unlimited on that plan.';

-- ── public.subscriptions ───────────────────────────────────────────────────
create table public.subscriptions (
  id                       uuid primary key default gen_random_uuid(),
  tenant_id                uuid not null references public.tenants (id) on delete restrict,
  plan_id                  uuid not null references platform.plans (id) on delete restrict,
  status                   text not null,
  status_changed_at        timestamptz not null default now(),
  billing_cycle            text not null default 'monthly',
  trial_ends_at            timestamptz,
  current_period_start     timestamptz not null default now(),
  current_period_end       timestamptz not null,
  grace_ends_at            timestamptz,
  read_only_ends_at        timestamptz,
  -- Cancellation is a flag, not a status (§16.2).
  cancel_at_period_end     boolean not null default false,
  provider                 text not null default 'manual',
  provider_subscription_id text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  created_by               uuid references auth.users (id) on delete set null,
  updated_by               uuid references auth.users (id) on delete set null,

  constraint subscriptions_tenant_id_id_key unique (tenant_id, id),
  constraint subscriptions_status_check check (
    status in ('trialing', 'active', 'past_due', 'grace', 'read_only', 'suspended', 'expired', 'closed')
  ),
  constraint subscriptions_billing_cycle_check check (billing_cycle in ('monthly', 'yearly')),
  constraint subscriptions_provider_check check (provider in ('manual', 'razorpay', 'stripe')),
  constraint subscriptions_period_order check (current_period_end > current_period_start),
  constraint subscriptions_trialing_has_end check (status <> 'trialing' or trial_ends_at is not null),
  constraint subscriptions_grace_has_end check (status <> 'grace' or grace_ends_at is not null),
  constraint subscriptions_read_only_has_end check (status <> 'read_only' or read_only_ends_at is not null)
);

-- One live subscription per tenant: every status except expired / closed (§16.2).
create unique index subscriptions_one_live_per_tenant_idx
  on public.subscriptions (tenant_id) where status not in ('expired', 'closed');

create unique index subscriptions_provider_id_idx
  on public.subscriptions (provider, provider_subscription_id) where provider_subscription_id is not null;

create index subscriptions_plan_id_idx on public.subscriptions (plan_id);

comment on table public.subscriptions is
  'Platform subscription of a tenant. Never deleted; resubscribing after expiry creates a new row (§16.2).';

-- ── public.subscription_items ──────────────────────────────────────────────
create table public.subscription_items (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null,
  subscription_id uuid not null,
  -- plan: the base plan · module: add-on module · quota_pack: extra units of a metric
  item_type       text not null,
  -- plan key, module key or metric key, depending on item_type
  ref_key         text not null,
  quantity        integer not null default 1,
  unit_amount     numeric(18, 2) not null default 0,
  currency        char(3) not null default 'INR',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint subscription_items_subscription_fkey foreign key (tenant_id, subscription_id)
    references public.subscriptions (tenant_id, id) on delete restrict,
  constraint subscription_items_unique_ref unique (subscription_id, item_type, ref_key),
  constraint subscription_items_item_type_check check (item_type in ('plan', 'module', 'quota_pack')),
  constraint subscription_items_ref_key_format check (ref_key ~ '^[a-z][a-z0-9_]*$'),
  constraint subscription_items_quantity_positive check (quantity > 0),
  constraint subscription_items_unit_amount_non_negative check (unit_amount >= 0),
  constraint subscription_items_currency_format check (currency ~ '^[A-Z]{3}$')
);

-- ref_key points at a different table per item_type, so it is checked here.
create or replace function app_private.validate_subscription_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.item_type = 'plan' and not exists (select 1 from platform.plans where key = new.ref_key))
     or (new.item_type = 'module' and not exists (select 1 from platform.modules where key = new.ref_key))
     or (new.item_type = 'quota_pack' and not exists (select 1 from platform.usage_metrics where key = new.ref_key))
  then
    raise exception 'unknown % "%"', new.item_type, new.ref_key
      using errcode = 'foreign_key_violation';
  end if;
  return new;
end;
$$;

revoke all on function app_private.validate_subscription_item() from public;

create trigger validate_subscription_item
  before insert or update of item_type, ref_key on public.subscription_items
  for each row execute function app_private.validate_subscription_item();

-- ── public.subscription_events (append-only history) ───────────────────────
create table public.subscription_events (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null,
  subscription_id uuid not null,
  event_type      text not null,
  from_status     text,
  to_status       text,
  payload         jsonb not null default '{}'::jsonb,
  -- auth.uid() when a user caused it; NULL for webhooks, cron and SQL.
  actor_id        uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),

  constraint subscription_events_subscription_fkey foreign key (tenant_id, subscription_id)
    references public.subscriptions (tenant_id, id) on delete restrict,
  constraint subscription_events_event_type_format check (event_type ~ '^[a-z][a-z0-9_.]*$'),
  constraint subscription_events_payload_object check (jsonb_typeof(payload) = 'object')
);

create index subscription_events_tenant_created_idx
  on public.subscription_events (tenant_id, created_at desc);

comment on table public.subscription_events is
  'Every plan / status change of a subscription (§8.B "subscription history"). Append-only.';

create trigger subscription_events_append_only
  before update or delete on public.subscription_events
  for each row execute function app_private.prevent_mutation();

-- Record lifecycle changes automatically, whatever code path made them.
create or replace function app_private.log_subscription_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event text;
begin
  if tg_op = 'INSERT' then
    v_event := 'created';
  elsif new.status is distinct from old.status then
    v_event := 'status_changed';
  elsif new.plan_id is distinct from old.plan_id then
    v_event := 'plan_changed';
  elsif new.cancel_at_period_end and not old.cancel_at_period_end then
    v_event := 'cancel_scheduled';
  elsif old.cancel_at_period_end and not new.cancel_at_period_end then
    v_event := 'cancel_undone';
  else
    return null;
  end if;

  insert into public.subscription_events
    (tenant_id, subscription_id, event_type, from_status, to_status, payload, actor_id)
  values (
    new.tenant_id, new.id, v_event,
    case when tg_op = 'UPDATE' then old.status end,
    new.status,
    jsonb_build_object(
      'plan_id', new.plan_id,
      'previous_plan_id', case when tg_op = 'UPDATE' then old.plan_id end,
      'billing_cycle', new.billing_cycle,
      'cancel_at_period_end', new.cancel_at_period_end
    ),
    auth.uid()
  );
  return null;
end;
$$;

revoke all on function app_private.log_subscription_event() from public;

create trigger log_subscription_event
  after insert or update of status, plan_id, cancel_at_period_end on public.subscriptions
  for each row execute function app_private.log_subscription_event();

-- ── public.tenant_modules (activation by the tenant) ───────────────────────
create table public.tenant_modules (
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  module_key  text not null references platform.modules (key) on delete restrict,
  is_enabled  boolean not null default true,
  settings    jsonb not null default '{}'::jsonb,
  enabled_at  timestamptz,
  disabled_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users (id) on delete set null,

  primary key (tenant_id, module_key),
  constraint tenant_modules_settings_object check (jsonb_typeof(settings) = 'object'),
  constraint tenant_modules_enabled_has_time check (not is_enabled or enabled_at is not null)
);

comment on table public.tenant_modules is
  'Activation (§14 check 5): the tenant turned the module on. Never deleted; data is kept when disabled (§17).';

-- ── public.tenant_entitlements (computed) ──────────────────────────────────
create table public.tenant_entitlements (
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  module_key  text not null references platform.modules (key) on delete restrict,
  -- { "<feature_key>": <value> } from plan_features
  features    jsonb not null default '{}'::jsonb,
  -- { "<metric_key>": { "soft": n | null, "hard": n | null } }; a missing metric is unlimited
  limits      jsonb not null default '{}'::jsonb,
  -- core: always on · plan · addon: subscription item · dependency: required by another module
  source      text not null,
  valid_until timestamptz,
  computed_at timestamptz not null default now(),

  primary key (tenant_id, module_key),
  constraint tenant_entitlements_features_object check (jsonb_typeof(features) = 'object'),
  constraint tenant_entitlements_limits_object check (jsonb_typeof(limits) = 'object'),
  constraint tenant_entitlements_source_check check (source in ('core', 'plan', 'addon', 'dependency'))
);

comment on table public.tenant_entitlements is
  'What the tenant has paid for (§14 check 4). Written only by app_private.recompute_entitlements().';

-- ── public.tenant_limit_overrides ──────────────────────────────────────────
create table public.tenant_limit_overrides (
  tenant_id  uuid not null references public.tenants (id) on delete restrict,
  metric_key text not null references platform.usage_metrics (key) on delete restrict,
  soft_limit bigint,
  hard_limit bigint,
  reason     text not null,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,

  primary key (tenant_id, metric_key),
  constraint tenant_limit_overrides_non_negative check (coalesce(soft_limit, 0) >= 0 and coalesce(hard_limit, 0) >= 0),
  constraint tenant_limit_overrides_soft_le_hard check (soft_limit is null or hard_limit is null or soft_limit <= hard_limit),
  constraint tenant_limit_overrides_reason_length check (char_length(btrim(reason)) between 1 and 500)
);

comment on table public.tenant_limit_overrides is
  'Super Admin override of a plan limit for one tenant. Replaces the plan values until expires_at.';

-- ── public.usage_counters ──────────────────────────────────────────────────
create table public.usage_counters (
  tenant_id  uuid not null references public.tenants (id) on delete restrict,
  metric_key text not null references platform.usage_metrics (key) on delete restrict,
  -- 'all' for gauges; 'YYYY-MM' (tenant calendar month) for period metrics
  period     text not null,
  used       bigint not null default 0,
  updated_at timestamptz not null default now(),

  primary key (tenant_id, metric_key, period),
  constraint usage_counters_period_format check (period = 'all' or period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  constraint usage_counters_used_non_negative check (used >= 0)
);

comment on table public.usage_counters is
  'Usage per metric and period. Incremented in the same transaction as the create (§8.B); reconciled nightly.';

-- ── recompute_entitlements ─────────────────────────────────────────────────
-- Rebuilds tenant_entitlements for one tenant (§16.1). Runs after every
-- subscription, item or override change. Entitled modules:
--   core        always-on modules (platform / core kinds)
--   plan        modules of the live subscription's plan
--   addon       subscription_items of type 'module'
--   dependency  hard dependencies of any of the above, transitively
-- Limits per metric: the override (if not expired) replaces the plan values,
-- then quota packs add their quantity. Newly entitled modules are enabled in
-- tenant_modules; a module the tenant disabled stays disabled.
create or replace function app_private.recompute_entitlements(p_tenant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub         public.subscriptions%rowtype;
  v_valid_until timestamptz;
begin
  -- One recompute per tenant at a time.
  perform 1 from public.tenants where id = p_tenant_id for update;
  if not found then
    raise exception 'tenant % not found', p_tenant_id using errcode = 'no_data_found';
  end if;

  select * into v_sub
  from public.subscriptions
  where tenant_id = p_tenant_id and status not in ('expired', 'closed');

  v_valid_until := case v_sub.status
    when 'trialing'  then v_sub.trial_ends_at
    when 'grace'     then v_sub.grace_ends_at
    when 'read_only' then v_sub.read_only_ends_at
    else v_sub.current_period_end
  end;

  delete from public.tenant_entitlements where tenant_id = p_tenant_id;

  with recursive
  direct (module_key, source) as (
    select key, 'core'::text from platform.modules where is_core and is_active
    union all
    select pm.module_key, 'plan'::text
    from platform.plan_modules pm
    where pm.plan_id = v_sub.plan_id
    union all
    select si.ref_key, 'addon'::text
    from public.subscription_items si
    where si.subscription_id = v_sub.id and si.item_type = 'module'
  ),
  resolved (module_key, source) as (
    select module_key, source from direct
    union
    select d.requires_module_key, 'dependency'::text
    from resolved r
    join platform.module_dependencies d on d.module_key = r.module_key and d.type = 'hard'
  ),
  entitled as (
    select distinct on (r.module_key) r.module_key, r.source
    from resolved r
    join platform.modules m on m.key = r.module_key and m.is_active
    order by r.module_key,
      case r.source when 'core' then 1 when 'plan' then 2 when 'addon' then 3 else 4 end
  ),
  metric_limits as (
    select um.key as metric_key, um.module_key,
           case when o.metric_key is not null then o.soft_limit else pl.soft_limit end as base_soft,
           case when o.metric_key is not null then o.hard_limit else pl.hard_limit end as base_hard,
           coalesce(packs.extra, 0) as extra
    from platform.usage_metrics um
    left join platform.plan_limits pl
      on pl.metric_key = um.key and pl.plan_id = v_sub.plan_id
    left join public.tenant_limit_overrides o
      on o.metric_key = um.key and o.tenant_id = p_tenant_id
     and (o.expires_at is null or o.expires_at > now())
    left join lateral (
      select sum(si.quantity)::bigint as extra
      from public.subscription_items si
      where si.subscription_id = v_sub.id and si.item_type = 'quota_pack' and si.ref_key = um.key
    ) packs on true
    where pl.metric_key is not null or o.metric_key is not null
  )
  insert into public.tenant_entitlements (tenant_id, module_key, features, limits, source, valid_until)
  select
    p_tenant_id,
    e.module_key,
    coalesce((
      select jsonb_object_agg(pf.feature_key, coalesce(pf.value, to_jsonb(pf.enabled)))
      from platform.plan_features pf
      where pf.plan_id = v_sub.plan_id and split_part(pf.feature_key, '.', 1) = e.module_key
    ), '{}'::jsonb),
    coalesce((
      select jsonb_object_agg(ml.metric_key, jsonb_build_object(
        'soft', ml.base_soft + case when ml.base_soft is null then null else ml.extra end,
        'hard', ml.base_hard + case when ml.base_hard is null then null else ml.extra end))
      from metric_limits ml
      where ml.module_key = e.module_key
    ), '{}'::jsonb),
    e.source,
    case when e.source = 'core' then null else v_valid_until end
  from entitled e;

  -- Auto-enable newly entitled modules (§17 step 2); keep the tenant's own choices.
  insert into public.tenant_modules (tenant_id, module_key, is_enabled, enabled_at)
  select p_tenant_id, te.module_key, true, now()
  from public.tenant_entitlements te
  where te.tenant_id = p_tenant_id
  on conflict (tenant_id, module_key) do nothing;
end;
$$;

comment on function app_private.recompute_entitlements(uuid) is
  'Rebuilds tenant_entitlements for a tenant from its live subscription, items, overrides and dependencies (§16.1).';

revoke all on function app_private.recompute_entitlements(uuid) from public;

-- ── updated_at triggers ────────────────────────────────────────────────────
create trigger set_updated_at before update on platform.usage_metrics
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on platform.plans
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.subscriptions
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.subscription_items
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.tenant_modules
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.tenant_limit_overrides
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.usage_counters
  for each row execute function app_private.set_updated_at();

-- ── Row Level Security (grants and policies in Task 2.8) ───────────────────
alter table platform.usage_metrics        enable row level security;
alter table platform.plans                enable row level security;
alter table platform.plan_prices          enable row level security;
alter table platform.plan_modules         enable row level security;
alter table platform.plan_features        enable row level security;
alter table platform.plan_limits          enable row level security;
alter table public.subscriptions          enable row level security;
alter table public.subscription_items     enable row level security;
alter table public.subscription_events    enable row level security;
alter table public.tenant_modules         enable row level security;
alter table public.tenant_entitlements    enable row level security;
alter table public.tenant_limit_overrides enable row level security;
alter table public.usage_counters         enable row level security;
