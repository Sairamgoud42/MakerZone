-- Phase 2 · Task 2.9: index, composite FK and unique-constraint review.
-- Rules (§13.4 rule 3, §22), enforced from now on by 009_schema_review.test.sql:
--   1. every foreign key has an index starting with one of its columns
--      (except actor columns → auth.users ON DELETE SET NULL, and references to
--      the platform catalogues that are deactivated, never deleted)
--   2. every tenant table has an index whose first column is tenant_id
--   3. every tenant table with an id has unique (tenant_id, id) for composite FKs
--   4. FKs between tenant tables include tenant_id
-- Composite FKs (rule 4) were already correct; the gaps were indexes and three
-- missing unique (tenant_id, id) constraints.

-- ── Foreign keys without a supporting index ────────────────────────────────
-- The catalogue sync deletes removed templates; that looks up roles by template.
create index roles_template_key_idx on public.roles (template_key) where template_key is not null;

-- Deleting a plan cascades to its flag rules.
create index feature_flag_rules_plan_idx on platform.feature_flag_rules (plan_id) where plan_id is not null;

-- Deleting a file sets profiles.avatar_file_id to NULL.
create index profiles_avatar_file_idx on public.profiles (avatar_file_id) where avatar_file_id is not null;

create index outbox_events_tenant_idx on public.outbox_events (tenant_id) where tenant_id is not null;

-- ── Lookups used by RLS policies ───────────────────────────────────────────
-- tenant_users_select: "own memberships in any status" (the partial index covers only active ones).
create index tenant_users_user_id_idx on public.tenant_users (user_id);

-- files_select: own user-level files (avatars).
create index files_user_uploads_idx on public.files (uploaded_by) where tenant_id is null;

-- ── History queries ────────────────────────────────────────────────────────
create index subscription_events_subscription_idx
  on public.subscription_events (tenant_id, subscription_id, created_at desc);

-- ── unique (tenant_id, id) on every tenant table (§22) ─────────────────────
alter table public.subscription_items
  add constraint subscription_items_tenant_id_id_key unique (tenant_id, id);
alter table public.subscription_events
  add constraint subscription_events_tenant_id_id_key unique (tenant_id, id);
alter table public.tenant_domains
  add constraint tenant_domains_tenant_id_id_key unique (tenant_id, id);
