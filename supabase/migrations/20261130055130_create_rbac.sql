-- Phase 2 · Task 2.4: module catalogue and RBAC.
-- Requirements: §12.2 (dependencies), §15 (RBAC), §17 (registry ↔ DB), §24.1–24.2.
--
-- platform.*  catalogue owned by code: src/modules/registry.ts and role-templates.ts,
--             written by the generated *_sync_platform_catalog.sql migrations.
--             Super Admin may later change module_dependencies (seeded defaults).
-- public.*    per-tenant roles, their permissions and assignments.
--
-- As in 2.2/2.3: RLS on, no grants or policies until Task 2.8.

-- ── platform.modules ───────────────────────────────────────────────────────
create table platform.modules (
  key         text primary key,
  name        text not null,
  description text,
  -- platform: run by us · core: always on · sellable / addon: need an entitlement
  kind        text not null,
  release     text not null,
  is_core     boolean generated always as (kind in ('platform', 'core')) stored,
  is_sellable boolean generated always as (kind in ('sellable', 'addon')) stored,
  is_active   boolean not null default true,
  sort        integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint modules_key_format check (key ~ '^[a-z][a-z0-9_]*$'),
  constraint modules_name_length check (char_length(btrim(name)) between 1 and 100),
  constraint modules_kind_check check (kind in ('platform', 'core', 'sellable', 'addon')),
  constraint modules_release_check check (release in ('MVP', 'CR', 'ADV', 'ENT'))
);

comment on table platform.modules is
  'Product modules (§4). Rows come from src/modules/registry.ts via the catalogue sync migration.';

-- ── platform.module_dependencies ───────────────────────────────────────────
create table platform.module_dependencies (
  module_key          text not null references platform.modules (key) on delete restrict,
  requires_module_key text not null references platform.modules (key) on delete restrict,
  -- hard: must be active before activation · soft: optional integration
  type                text not null,
  created_at          timestamptz not null default now(),

  primary key (module_key, requires_module_key),
  constraint module_dependencies_no_self check (module_key <> requires_module_key),
  constraint module_dependencies_type_check check (type in ('hard', 'soft'))
);

create index module_dependencies_requires_idx on platform.module_dependencies (requires_module_key);

comment on table platform.module_dependencies is
  'Seeded from the registry (§12.2) and configurable by Super Admin; the sync never overwrites existing rows.';

-- ── platform.permissions ───────────────────────────────────────────────────
create table platform.permissions (
  key         text primary key,
  module_key  text not null references platform.modules (key) on delete restrict,
  resource    text not null,
  action      text not null,
  description text not null,
  created_at  timestamptz not null default now(),

  constraint permissions_resource_format check (resource ~ '^[a-z][a-z0-9_]*$'),
  constraint permissions_action_check check (
    action in ('view', 'create', 'update', 'delete', 'export', 'approve', 'manage')
  ),
  -- `{module}.{resource}.{action}` (§15.1)
  constraint permissions_key_matches_parts check (key = module_key || '.' || resource || '.' || action)
);

create index permissions_module_key_idx on platform.permissions (module_key);

comment on table platform.permissions is
  'Permission catalogue, seeded from the registry. Code defines what exists; roles define who has it.';

-- ── platform.role_templates ────────────────────────────────────────────────
create table platform.role_templates (
  key         text primary key,
  name        text not null,
  description text not null,
  is_locked   boolean not null default false,
  sort        integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint role_templates_key_format check (key ~ '^[a-z][a-z0-9_]*$')
);

comment on table platform.role_templates is
  'System roles (§15.2), copied into each tenant at provisioning. From src/modules/role-templates.ts.';

create table platform.role_template_permissions (
  role_template_key text not null references platform.role_templates (key) on delete cascade,
  permission_key    text not null references platform.permissions (key) on delete restrict,
  -- all: every record in the member's branch scope · own: only the member's own records
  scope             text not null default 'all',

  primary key (role_template_key, permission_key),
  constraint role_template_permissions_scope_check check (scope in ('all', 'own'))
);

create index role_template_permissions_permission_idx on platform.role_template_permissions (permission_key);

-- ── public.roles ───────────────────────────────────────────────────────────
create table public.roles (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id) on delete restrict,
  key          text not null,
  name         text not null,
  description  text,
  -- Copied from a template at provisioning; cannot be deleted.
  is_system    boolean not null default false,
  -- Permissions cannot be changed by the tenant (Owner).
  is_locked    boolean not null default false,
  template_key text references platform.role_templates (key) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  created_by   uuid references auth.users (id) on delete set null,
  updated_by   uuid references auth.users (id) on delete set null,

  constraint roles_tenant_id_key_key unique (tenant_id, key),
  constraint roles_tenant_id_id_key unique (tenant_id, id),
  constraint roles_key_format check (key ~ '^[a-z][a-z0-9_]*$'),
  constraint roles_name_length check (char_length(btrim(name)) between 1 and 100),
  constraint roles_locked_is_system check (not is_locked or is_system)
);

comment on table public.roles is
  'Tenant roles: system roles copied from platform.role_templates, plus custom roles (CR).';

-- System roles are never deleted (§24.2: "delete if unassigned & not system").
create or replace function app_private.prevent_system_role_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.is_system then
    raise exception 'system role % cannot be deleted', old.key
      using errcode = 'check_violation';
  end if;
  return old;
end;
$$;

revoke all on function app_private.prevent_system_role_delete() from public;

create trigger prevent_system_role_delete
  before delete on public.roles
  for each row execute function app_private.prevent_system_role_delete();

-- ── public.role_permissions ────────────────────────────────────────────────
create table public.role_permissions (
  tenant_id      uuid not null,
  role_id        uuid not null,
  permission_key text not null references platform.permissions (key) on delete restrict,
  scope          text not null default 'all',
  created_at     timestamptz not null default now(),
  created_by     uuid references auth.users (id) on delete set null,

  primary key (role_id, permission_key),
  constraint role_permissions_role_fkey foreign key (tenant_id, role_id)
    references public.roles (tenant_id, id) on delete cascade,
  constraint role_permissions_scope_check check (scope in ('all', 'own'))
);

create index role_permissions_tenant_role_idx on public.role_permissions (tenant_id, role_id);
create index role_permissions_permission_idx on public.role_permissions (permission_key);

-- ── public.user_roles ──────────────────────────────────────────────────────
create table public.user_roles (
  tenant_id      uuid not null,
  tenant_user_id uuid not null,
  role_id        uuid not null,
  created_at     timestamptz not null default now(),
  created_by     uuid references auth.users (id) on delete set null,

  primary key (tenant_user_id, role_id),
  -- Composite FKs: member and role must belong to the same tenant (§13.1).
  constraint user_roles_member_fkey foreign key (tenant_id, tenant_user_id)
    references public.tenant_users (tenant_id, id) on delete cascade,
  -- A role cannot be deleted while assigned.
  constraint user_roles_role_fkey foreign key (tenant_id, role_id)
    references public.roles (tenant_id, id) on delete restrict
);

create index user_roles_tenant_role_idx on public.user_roles (tenant_id, role_id);

comment on table public.user_roles is
  'Roles held by a member. Effective permissions = union over all roles (§15.1).';

-- ── updated_at triggers ────────────────────────────────────────────────────
create trigger set_updated_at before update on platform.modules
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on platform.role_templates
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.roles
  for each row execute function app_private.set_updated_at();

-- ── Row Level Security (grants and policies in Task 2.8) ───────────────────
alter table platform.modules                   enable row level security;
alter table platform.module_dependencies       enable row level security;
alter table platform.permissions               enable row level security;
alter table platform.role_templates            enable row level security;
alter table platform.role_template_permissions enable row level security;
alter table public.roles                       enable row level security;
alter table public.role_permissions            enable row level security;
alter table public.user_roles                  enable row level security;
