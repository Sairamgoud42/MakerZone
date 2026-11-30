# Database migration conventions

Applies to every file in `supabase/migrations/`. Design rules (keys, money, time, deletes) are in §22 of the requirements doc; this page covers how migrations are written and shipped.

## Workflow

1. `pnpm db:new <verb>_<object>`, e.g. `create_tenants`, `add_branch_timezone`. This creates `supabase/migrations/<timestamp>_<name>.sql`.
2. Write the SQL and a pgTAP test in `supabase/tests/database/` (`NNN_<topic>.test.sql`).
3. Open a PR. CI starts a local Supabase database, applies **all** migrations from scratch (`supabase db reset`), runs `supabase test db`, and checks that `src/types/database.ts` matches the schema.
   If the migration changes `public`, the types check fails and the run uploads a `database-types` artifact. Commit it: `gh run download <run-id> -n database-types -D src/types`. No Docker needed, and the dev project is not touched before review.
4. After merge: `pnpm db:push:dry`, then `pnpm db:push` to the dev project.

## Platform catalogue (modules, permissions, usage metrics, role templates)

The `platform.modules`, `module_dependencies`, `permissions`, `usage_metrics`, `role_templates` and `role_template_permissions` rows come from code: `src/modules/registry.ts` and `src/modules/role-templates.ts`. Never write them by hand.

- After changing either file, run `pnpm db:catalog`. It writes a new `<timestamp>_sync_platform_catalog.sql` migration, but only if the catalogue changed.
- CI runs `pnpm db:catalog --check` and fails if the code and the latest sync migration disagree.
- What the sync does:
  - modules, permissions and templates are upserted
  - modules removed from code are deactivated
  - template grants are made to match the code exactly
  - dependencies are only inserted, never overwritten (Super Admin may change them)
  - permissions removed from code are deleted, which fails while a tenant role still holds one
  - usage metrics are upserted; removed ones are deleted, which fails while plan limits or counters use them
- It ships like any migration, so every environment gets the same catalogue through `db push`. Seed files are not used for it: `--include-seed` would also send dev fixtures to staging and production.

## Plan configuration (DB-only)

Plans, prices, modules per plan, features and limits (`platform.plans`, `plan_prices`, `plan_modules`, `plan_features`, `plan_limits`) are configuration owned by Super Admin, not code (§2.2).

- `*_seed_plans.sql` inserts the starting data once and skips existing rows.
- Never change plans in a new migration. Use Super Admin (Phase 4), so edits made there are not overwritten.
- After any change to a tenant's subscription, items or limit overrides, call `app_private.recompute_entitlements(tenant_id)` in the same transaction.

## Feature flags and platform admins

- **Feature flags** (`platform.feature_flags`, `feature_flag_rules`) are DB-only, managed in Super Admin. `app_private.feature_flag_enabled(flag, tenant)` decides in the §8.Q order:
  1. the tenant's own rule
  2. the rule for the plan of the tenant's live subscription
  3. the global rule (with `rollout_percent`: only tenants whose stable bucket is below it)
  4. the flag's default

  Unknown flags are off. Flags are a separate check from entitlements and permissions (§14), never merged.

- **The first Super Admin** is added once per environment, by hand, after that person has signed up:

  ```sql
  insert into platform.platform_admins (user_id, role)
  select id, 'super_admin' from auth.users where email = '<founder email>';
  ```

  After that, Super Admin (Phase 4) manages platform admins. The last active Super Admin cannot be deactivated or demoted.

## Rules

- **Forward-only.** Never edit a migration that has been applied anywhere (dev included). Fix with a new migration.
- **Expand → migrate → contract** for breaking changes: add the new column, backfill, switch the code, drop the old column in a later release. App rollbacks stay safe.
- **No dashboard changes.** Every schema change, policy, grant and function is in a migration.
- **One topic per migration.** It is easier to review and to bisect.
- **Idempotent where cheap** (`if not exists`, `create or replace`), but never at the cost of hiding a mistake.

## Every table

- `id uuid primary key default gen_random_uuid()`.
- Tenant tables: `tenant_id uuid not null`, `unique (tenant_id, id)`, and composite FKs `(tenant_id, x_id)` to tenant parents.
- `created_at timestamptz not null default now()`, `updated_at timestamptz not null default now()` and the trigger:

  ```sql
  create trigger set_updated_at before update on public.<table>
    for each row execute function app_private.set_updated_at();
  ```

- `alter table … enable row level security;` in the **same** migration, with its policies. The `000_rls_everywhere` test fails the build otherwise.
- **Explicit grants** in the same migration. No role can reach a new table by default:

  ```sql
  grant select on public.<table> to authenticated;                           -- RLS decides rows
  grant update (col_a, col_b) on public.<table> to authenticated;            -- column list: never tenant_id / id
  grant select, insert, update, delete on public.<table> to service_role;    -- webhooks, cron, worker
  ```

  Grant only the actions the API needs (e.g. no `delete` on ledger tables). Never grant tables to `anon`. Policies use the helpers in [rls-policies.md](rls-policies.md) (`tenant_id in (select app_private.current_user_tenant_ids())`). Add the table to that file.

- **Indexes and keys.** The `009_schema_review` test enforces these:
  - every foreign key has an index starting with one of its columns. Exceptions: actor columns that point at `auth.users` with `on delete set null`, and references to `platform.modules` / `platform.usage_metrics`.
  - every tenant table has an index whose first column is `tenant_id`
  - every tenant table with an `id` has `unique (tenant_id, id)`
  - foreign keys between tenant tables are composite (`tenant_id, …`)
  - every table has a primary key
  - Index the columns your RLS policies filter on, too.
- Enumerations: `text` + `check (status in (…))`.
- `comment on table` / `comment on column` for anything not obvious.

## Schemas and privileges

| Schema        | Holds                                          | Exposed via Data API | Default access                                                         |
| ------------- | ---------------------------------------------- | -------------------- | ---------------------------------------------------------------------- |
| `public`      | tenant business tables, RPC functions          | yes                  | **nobody** (tables, sequences and functions are granted per migration) |
| `platform`    | plans, modules, feature flags, platform admins | no                   | nobody                                                                 |
| `audit`       | append-only audit trail                        | no                   | nobody                                                                 |
| `app_private` | security-definer helpers, trigger functions    | no                   | nobody                                                                 |

The Task 2.1 migrations set these defaults for objects created by `postgres`, the migration role. They are the same on the cloud projects and on the CLI local stack used by CI, whose built-in defaults differ. So:

- **Every function callable from the API needs an explicit grant**, e.g. `grant execute on function public.create_appointment(…) to authenticated;`. This applies in every schema: Postgres's built-in "EXECUTE to PUBLIC" for new functions is revoked database-wide for `postgres`.
- **Public (anonymous) access** goes only through security-definer functions granted to `anon`, never through tables.
- `platform`, `audit` and `app_private` stay closed until a migration grants exactly what is needed (e.g. usage on `app_private` for RLS helpers in Task 2.8).

## Functions

- `set search_path = ''` on every function, and schema-qualify everything inside (`public.tenants`, `auth.uid()`).
- `security definer` only in `app_private` (or for the few public RPCs that need it). Keep them small and validate inputs.
- Multi-row workflows (booking, invoice, payment, provisioning) are one `plpgsql` function = one transaction (§11.2 rule 4).
- **Functions used in CHECK constraints** (e.g. `app_private.is_valid_timezone`) run with the privileges of the role writing the row. Grant them `execute` to `authenticated` and `service_role`, and keep them pure (no table access).
- Reusable validators so far: `app_private.is_valid_timezone(text)` (IANA names only).

## Shared helpers (Phase 2)

| Function / trigger                                           | Use it for                                                                            |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `app_private.set_updated_at()`                               | `BEFORE UPDATE` trigger on every table with `updated_at`                              |
| `app_private.prevent_mutation()`                             | append-only tables: `BEFORE UPDATE OR DELETE` (row) and `BEFORE TRUNCATE` (statement) |
| `app_private.record_audit(tenant, actor_type, actor, …)`     | every audited action (§8.C); sensitive keys in `changes` are redacted at any depth    |
| `app_private.next_document_number(tenant, branch, type, fy)` | gap-free invoice / receipt numbers inside the same transaction (max 16 characters)    |
| `app_private.recompute_entitlements(tenant)`                 | after any change to a tenant's subscription, items or limit overrides                 |
| `app_private.feature_flag_enabled(flag, tenant)`             | Guard check 6 (§14)                                                                   |

- **Files** go under `{tenant_id}/{module}/{entity}/…` (user avatars under `users/{user_id}/…`); the `files` row is checked against that.
- **Outbox, webhook and idempotency tables** are service-only: never grant them to `anon` or `authenticated`.

## Extensions

Installed in the `extensions` schema: `pgcrypto`, `citext`, `btree_gist`, `pg_trgm`. Use them schema-qualified (`extensions.citext`) or rely on the API search path (`public, extensions`).
