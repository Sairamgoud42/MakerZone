-- Phase 2 · Task 2.6: feature_flags, feature_flag_rules, platform_admins, platform_settings.
-- Requirements: §8.Q (flags), §13 rule 8 and §15.3 (platform admins), §14 check 6, §24.1.
--
-- All four tables are platform configuration (DB-only, Super Admin). As in
-- 2.2–2.5: RLS on, no grants or policies until Task 2.8.

-- ── platform.feature_flags ─────────────────────────────────────────────────
create table platform.feature_flags (
  -- e.g. appointments.waitlist (a registry feature) or ops.maintenance_banner
  key             text primary key,
  description     text not null,
  -- release: gradual launch · beta: opt-in tenants · ops: operational switch ·
  -- kill_switch: on by default, turned off to disable a risky path (§21.4)
  type            text not null default 'release',
  default_enabled boolean not null default false,
  module_key      text references platform.modules (key) on delete restrict,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      uuid references auth.users (id) on delete set null,

  constraint feature_flags_key_format check (key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  constraint feature_flags_type_check check (type in ('release', 'beta', 'ops', 'kill_switch')),
  constraint feature_flags_description_length check (char_length(btrim(description)) between 1 and 500)
);

comment on table platform.feature_flags is
  'Feature flags (§8.Q). Evaluated by app_private.feature_flag_enabled(); never merged with entitlements (§14).';

-- ── platform.feature_flag_rules ────────────────────────────────────────────
-- One rule per flag and target. The catalogue's polymorphic scope_id is split
-- into plan_id / tenant_id so foreign keys keep targets valid.
create table platform.feature_flag_rules (
  id              uuid primary key default gen_random_uuid(),
  flag_key        text not null references platform.feature_flags (key) on delete cascade,
  scope           text not null,
  plan_id         uuid references platform.plans (id) on delete cascade,
  tenant_id       uuid references public.tenants (id) on delete cascade,
  enabled         boolean not null,
  -- Global rules only: share of tenants (stable hash of flag + tenant) that get `enabled`.
  rollout_percent smallint,
  note            text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      uuid references auth.users (id) on delete set null,

  constraint feature_flag_rules_scope_check check (scope in ('global', 'plan', 'tenant')),
  constraint feature_flag_rules_scope_target check (
    (scope = 'global' and plan_id is null and tenant_id is null)
    or (scope = 'plan' and plan_id is not null and tenant_id is null)
    or (scope = 'tenant' and tenant_id is not null and plan_id is null)
  ),
  constraint feature_flag_rules_rollout_range check (rollout_percent is null or rollout_percent between 0 and 100),
  constraint feature_flag_rules_rollout_global_only check (rollout_percent is null or scope = 'global')
);

create unique index feature_flag_rules_one_global_idx on platform.feature_flag_rules (flag_key) where scope = 'global';
create unique index feature_flag_rules_one_per_plan_idx on platform.feature_flag_rules (flag_key, plan_id) where scope = 'plan';
create unique index feature_flag_rules_one_per_tenant_idx on platform.feature_flag_rules (flag_key, tenant_id) where scope = 'tenant';
create index feature_flag_rules_tenant_idx on platform.feature_flag_rules (tenant_id) where tenant_id is not null;

comment on table platform.feature_flag_rules is
  'Targeting for a flag: global (optionally a % rollout), per plan, or per tenant (beta lists, overrides).';

-- Evaluation order (§8.Q): tenant rule → plan rule (live subscription's plan)
-- → global rule (with rollout: only tenants in the bucket) → default.
-- Unknown flags are off. Security definer: reads rules regardless of RLS.
create or replace function app_private.feature_flag_enabled(p_flag_key text, p_tenant_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_default boolean;
  v_enabled boolean;
  v_rollout smallint;
begin
  select default_enabled into v_default from platform.feature_flags where key = p_flag_key;
  if not found then
    return false;
  end if;

  select r.enabled into v_enabled
  from platform.feature_flag_rules r
  where r.flag_key = p_flag_key and r.scope = 'tenant' and r.tenant_id = p_tenant_id;
  if found then
    return v_enabled;
  end if;

  select r.enabled into v_enabled
  from platform.feature_flag_rules r
  join public.subscriptions s
    on s.plan_id = r.plan_id and s.tenant_id = p_tenant_id and s.status not in ('expired', 'closed')
  where r.flag_key = p_flag_key and r.scope = 'plan';
  if found then
    return v_enabled;
  end if;

  select r.enabled, r.rollout_percent into v_enabled, v_rollout
  from platform.feature_flag_rules r
  where r.flag_key = p_flag_key and r.scope = 'global';
  if found then
    if v_rollout is null then
      return v_enabled;
    end if;
    if p_tenant_id is not null and app_private.rollout_bucket(p_flag_key, p_tenant_id) < v_rollout then
      return v_enabled;
    end if;
  end if;

  return v_default;
end;
$$;

comment on function app_private.feature_flag_enabled(text, uuid) is
  'Is the flag on for this tenant? Tenant rule → plan rule → global rollout → default (§8.Q).';

-- Stable bucket 0–99 per (flag, tenant): the same tenant keeps its answer, and
-- different flags pick different tenants. md5 keeps it stable across Postgres versions.
create or replace function app_private.rollout_bucket(p_flag_key text, p_tenant_id uuid)
returns integer
language sql
immutable
set search_path = ''
as $$
  select (('x' || left(md5(p_flag_key || ':' || p_tenant_id::text), 8))::bit(32)::bigint % 100)::integer
$$;

revoke all on function app_private.feature_flag_enabled(text, uuid) from public;
revoke all on function app_private.rollout_bucket(text, uuid) from public;

-- ── platform.platform_admins ───────────────────────────────────────────────
-- Never mixed with tenant roles (§15.1). The first Super Admin is added with SQL
-- (docs/database/migrations.md); later ones through Super Admin (Phase 4).
create table platform.platform_admins (
  user_id        uuid primary key references auth.users (id) on delete restrict,
  role           text not null,
  is_active      boolean not null default true,
  mfa_required   boolean not null default true,
  deactivated_at timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid references auth.users (id) on delete set null,

  constraint platform_admins_role_check check (role in ('super_admin', 'support_admin')),
  -- Super Admin: mandatory MFA (§3).
  constraint platform_admins_super_admin_mfa check (role <> 'super_admin' or mfa_required),
  constraint platform_admins_inactive_has_time check (is_active or deactivated_at is not null)
);

comment on table platform.platform_admins is
  'Platform staff (§15.3). Deactivated, never deleted. Checked with MFA (aal2) by the 2.8 helpers.';

-- Once there is a Super Admin, there must always be an active one.
-- Deferred, so a hand-over can add the new admin and retire the old in either order.
create or replace function app_private.ensure_active_super_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (old.role = 'super_admin' and old.is_active) then
    return null;
  end if;
  if tg_op = 'UPDATE' and new.role = 'super_admin' and new.is_active then
    return null;
  end if;
  if not exists (select 1 from platform.platform_admins where role = 'super_admin' and is_active) then
    raise exception 'the platform must keep at least one active super admin'
      using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

revoke all on function app_private.ensure_active_super_admin() from public;

create constraint trigger platform_admins_keep_a_super_admin
  after update or delete on platform.platform_admins
  deferrable initially deferred
  for each row execute function app_private.ensure_active_super_admin();

-- ── platform.platform_settings ─────────────────────────────────────────────
create table platform.platform_settings (
  -- dotted, e.g. billing.gst_rate_percent
  key         text primary key,
  value       jsonb not null,
  description text,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users (id) on delete set null,

  constraint platform_settings_key_format check (key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$')
);

comment on table platform.platform_settings is 'Platform-wide configuration (Super Admin → System configuration).';

-- §2.2: prices are GST-exclusive; 18% is added on the platform invoice (rate configurable).
insert into platform.platform_settings (key, value, description) values
  ('billing.gst_rate_percent', '18'::jsonb, 'GST rate added to platform subscription invoices (§2.2).')
on conflict (key) do nothing;

-- ── updated_at triggers ────────────────────────────────────────────────────
create trigger set_updated_at before update on platform.feature_flags
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on platform.feature_flag_rules
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on platform.platform_admins
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on platform.platform_settings
  for each row execute function app_private.set_updated_at();

-- ── Row Level Security (grants and policies in Task 2.8) ───────────────────
alter table platform.feature_flags      enable row level security;
alter table platform.feature_flag_rules enable row level security;
alter table platform.platform_admins    enable row level security;
alter table platform.platform_settings  enable row level security;
