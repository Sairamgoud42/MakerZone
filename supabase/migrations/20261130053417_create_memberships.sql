-- Phase 2 · Task 2.3: tenant_users, tenant_user_branches, invitations, onboarding_progress.
-- Requirements: §15.1 (membership, branch scope, owner guard rails), §23.1, §24.1, §8.A, FR-BA-06.
--
-- As in 2.2: RLS on, no grants or policies until Task 2.8. Writes go through
-- security-definer functions (provisioning 3.3, invitations 3.4).

-- ── tenant_users (membership) ──────────────────────────────────────────────
create table public.tenant_users (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants (id) on delete restrict,
  user_id           uuid not null references auth.users (id) on delete restrict,
  status            text not null default 'active',
  status_changed_at timestamptz not null default now(),
  is_owner          boolean not null default false,
  -- true = every branch, now and future; false = only the rows in tenant_user_branches.
  all_branches      boolean not null default false,
  invited_by        uuid references auth.users (id) on delete set null,
  joined_at         timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references auth.users (id) on delete set null,
  updated_by        uuid references auth.users (id) on delete set null,

  constraint tenant_users_tenant_id_user_id_key unique (tenant_id, user_id),
  -- Target for composite FKs (tenant_id, tenant_user_id) from child tables.
  constraint tenant_users_tenant_id_id_key unique (tenant_id, id),
  constraint tenant_users_status_check check (status in ('invited', 'active', 'suspended', 'removed')),
  -- Owners always see every branch.
  constraint tenant_users_owner_all_branches check (not is_owner or all_branches),
  constraint tenant_users_active_has_joined_at check (status <> 'active' or joined_at is not null)
);

-- The RLS membership helper (2.8) looks up "active tenants of this user" on every query.
create index tenant_users_active_user_idx
  on public.tenant_users (user_id, tenant_id) where status = 'active';

comment on table public.tenant_users is
  'Membership of a user in a tenant. Never deleted: removing a member sets status = removed.';
comment on column public.tenant_users.is_owner is
  'Business Owner (§3). An open tenant always keeps at least one active owner.';

-- An open (not closed) tenant must keep at least one active owner (§15.1:
-- "the last Owner cannot be removed"). Deferred to the end of the transaction,
-- so an ownership transfer can promote the new owner and demote the old one
-- in either order. Security definer: sees every row regardless of RLS.
create or replace function app_private.ensure_tenant_keeps_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := old.tenant_id;
begin
  -- Only a change that takes away an active owner can break the rule.
  if not (old.is_owner and old.status = 'active') then
    return null;
  end if;
  if tg_op = 'UPDATE' and new.is_owner and new.status = 'active' and new.tenant_id = old.tenant_id then
    return null;
  end if;

  if exists (select 1 from public.tenants t where t.id = v_tenant_id and t.status <> 'closed')
     and not exists (
       select 1 from public.tenant_users tu
       where tu.tenant_id = v_tenant_id and tu.is_owner and tu.status = 'active'
     )
  then
    raise exception 'tenant % must keep at least one active owner', v_tenant_id
      using errcode = 'check_violation',
            hint = 'Transfer ownership to another member first.';
  end if;
  return null;
end;
$$;

comment on function app_private.ensure_tenant_keeps_owner() is
  'Deferred constraint trigger on tenant_users: an open tenant keeps at least one active owner.';

revoke all on function app_private.ensure_tenant_keeps_owner() from public;

create constraint trigger tenant_users_keep_an_owner
  after update or delete on public.tenant_users
  deferrable initially deferred
  for each row execute function app_private.ensure_tenant_keeps_owner();

-- ── tenant_user_branches (branch scope) ────────────────────────────────────
create table public.tenant_user_branches (
  tenant_id      uuid not null,
  tenant_user_id uuid not null,
  branch_id      uuid not null,
  created_at     timestamptz not null default now(),
  created_by     uuid references auth.users (id) on delete set null,

  primary key (tenant_user_id, branch_id),
  -- Composite FKs: the member and the branch must belong to the same tenant (§13.1).
  constraint tenant_user_branches_member_fkey foreign key (tenant_id, tenant_user_id)
    references public.tenant_users (tenant_id, id) on delete cascade,
  constraint tenant_user_branches_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete restrict
);

create index tenant_user_branches_branch_idx on public.tenant_user_branches (tenant_id, branch_id);

comment on table public.tenant_user_branches is
  'Branches a member may work in when tenant_users.all_branches is false.';

-- ── invitations ────────────────────────────────────────────────────────────
create table public.invitations (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id) on delete restrict,
  email        extensions.citext not null,
  -- Validated against roles / tenant_branches when the invitation is accepted (3.4).
  role_ids     uuid[] not null default '{}',
  branch_ids   uuid[] not null default '{}',
  all_branches boolean not null default false,
  -- SHA-256 (hex) of the token in the email link. The token itself is never stored.
  token_hash   text not null,
  status       text not null default 'pending',
  expires_at   timestamptz not null default (now() + interval '7 days'),
  invited_by   uuid references auth.users (id) on delete set null,
  last_sent_at timestamptz not null default now(),
  send_count   integer not null default 1,
  accepted_at  timestamptz,
  accepted_by  uuid references auth.users (id) on delete set null,
  revoked_at   timestamptz,
  revoked_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  constraint invitations_tenant_id_id_key unique (tenant_id, id),
  constraint invitations_token_hash_key unique (token_hash),
  constraint invitations_token_hash_format check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint invitations_email_format check (email::text ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  constraint invitations_status_check check (status in ('pending', 'accepted', 'revoked', 'expired')),
  constraint invitations_expires_after_created check (expires_at > created_at),
  constraint invitations_send_count_positive check (send_count >= 1),
  constraint invitations_accepted_fields check (
    status <> 'accepted' or (accepted_at is not null and accepted_by is not null)
  ),
  constraint invitations_revoked_fields check (status <> 'revoked' or revoked_at is not null)
);

-- One open invitation per email per tenant (citext: case-insensitive).
create unique index invitations_one_pending_per_email_idx
  on public.invitations (tenant_id, email) where status = 'pending';

comment on table public.invitations is
  'Invitations to join a tenant (FR-BA-06). Expire after 7 days by default; resend rotates the token.';

-- ── onboarding_progress (1:1) ──────────────────────────────────────────────
create table public.onboarding_progress (
  tenant_id    uuid primary key references public.tenants (id) on delete cascade,
  -- { "<step_key>": { "status": "done" | "skipped", "at": "<timestamptz>" }, … } (§8.A steps)
  steps        jsonb not null default '{}'::jsonb,
  completed_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  constraint onboarding_progress_steps_object check (jsonb_typeof(steps) = 'object')
);

comment on table public.onboarding_progress is
  'Onboarding wizard progress (§8.A) so the owner can resume later.';

-- ── updated_at triggers ────────────────────────────────────────────────────
create trigger set_updated_at before update on public.tenant_users
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.invitations
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.onboarding_progress
  for each row execute function app_private.set_updated_at();

-- ── Row Level Security (grants and policies in Task 2.8) ───────────────────
alter table public.tenant_users         enable row level security;
alter table public.tenant_user_branches enable row level security;
alter table public.invitations          enable row level security;
alter table public.onboarding_progress  enable row level security;
