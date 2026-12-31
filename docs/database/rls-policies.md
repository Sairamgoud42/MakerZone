# RLS policies

Who can read and write each table through the API (§13.4 rule 9). Source of truth: the migrations, mainly `supabase/migrations/*_rls_policies.sql`. Tests:

- `supabase/tests/database/000_rls_everywhere.test.sql` checks every table, including future ones.
- `008_rls.test.sql` checks tenant isolation as real users.
- `101_rls_performance.test.sql` checks the [performance rules](#performance) on every policy, including future ones.

## Helpers

All are in `app_private`, security definer, and set-based. Use them as `tenant_id in (select helper())`, so each runs once per statement.

| Helper                            | Returns                                                              |
| --------------------------------- | -------------------------------------------------------------------- |
| `current_user_tenant_ids()`       | tenants where the caller is an **active** member                     |
| `current_user_membership_ids()`   | the caller's active `tenant_users.id`s                               |
| `current_user_role_ids()`         | roles the caller holds in those tenants                              |
| `tenant_ids_with_permission(key)` | tenants where the caller holds `key` through any role                |
| `is_platform_admin(roles?)`       | active platform admin, with `aal2` when MFA is required (§13 rule 8) |

## Principles

- **Membership or permission.** Members read what every member needs; data the §15.2 matrix restricts needs the permission.
- **No privilege escalation by direct writes.** Memberships, roles, role grants, invitations, subscriptions, entitlements, domains and sequences change only through security-definer functions (Phase 3+). Those functions check permissions and the §15.1 guard rails, and write the audit row.
- **Column grants** stop identity columns (`tenant_id`, ids) from being changed. Invitation token hashes are not readable at all.
- **No DELETE** for API roles: soft delete or status changes only.
- **Branch scope** (`(B)` cells) is enforced by the Guard and services (§13.1). RLS isolates tenants.
- **Platform admins do not bypass RLS.** Cross-tenant admin views are functions that check `is_platform_admin()` and audit the access (Phase 4).
- **`service_role`** (webhooks, cron, worker) bypasses RLS and has table privileges on `public`. Code using it always filters by `tenant_id` (§11.2 rule 5).
- **`anon`** has no table access. Public pages use security-definer functions that return only public fields (§13.2).

## public

| Table                                                 | Read (authenticated)                                                                                                                              | Write (authenticated)                                                                  |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `tenants`                                             | members                                                                                                                                           | functions only                                                                         |
| `tenant_settings`                                     | members                                                                                                                                           | update: `business_admin.settings.update`                                               |
| `tenant_branding`                                     | members                                                                                                                                           | update: `business_admin.settings.update`                                               |
| `tenant_branches`                                     | members                                                                                                                                           | insert: `branch.create` · update: `branch.update` (not `is_default`)                   |
| `profiles`                                            | own row                                                                                                                                           | update own row (name, phone, avatar, locale, timezone)                                 |
| `tenant_users`, `tenant_user_branches`                | own memberships, or all with `business_admin.user.view`                                                                                           | functions only                                                                         |
| `invitations`                                         | `business_admin.user.view` (no `token_hash`)                                                                                                      | functions only                                                                         |
| `onboarding_progress`                                 | members                                                                                                                                           | functions only                                                                         |
| `roles`                                               | own roles, or all with `role.view` / `user.view`                                                                                                  | functions only                                                                         |
| `role_permissions`                                    | own roles, or all with `role.view`                                                                                                                | functions only                                                                         |
| `user_roles`                                          | own, or all with `user.view`                                                                                                                      | functions only                                                                         |
| `subscriptions`                                       | members (status drives access)                                                                                                                    | functions only                                                                         |
| `subscription_items`, `subscription_events`           | `business_admin.subscription.view`                                                                                                                | functions / triggers                                                                   |
| `tenant_modules`                                      | members                                                                                                                                           | update: `business_admin.module.manage`                                                 |
| `tenant_entitlements`                                 | members                                                                                                                                           | `recompute_entitlements()` only                                                        |
| `tenant_limit_overrides`, `usage_counters`            | `business_admin.subscription.view`                                                                                                                | functions only                                                                         |
| `tenant_domains`, `document_sequences`                | `business_admin.settings.view`                                                                                                                    | functions only                                                                         |
| `files`                                               | by record type (`app_private.readable_file_scopes()`): branding images every member; customer documents with `core.customer.view`; own user files | `register_file()` / `set_branding_file()` / `remove_file()` only (Task 6.11)           |
| `import_jobs`                                         | `core.import_export.view`                                                                                                                         | `create_import_job()` / `commit_import_job()` / `cancel_import_job()` only (Task 6.12) |
| `outbox_events`, `webhook_events`, `idempotency_keys` | — (service only)                                                                                                                                  | — (service only)                                                                       |

## platform

| Table                                                                                                                            | Read (authenticated)                                        |
| -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `modules`, `module_dependencies`, `permissions`, `role_templates`, `role_template_permissions`, `usage_metrics`, `feature_flags` | everyone signed in                                          |
| `plans` and `plan_prices`, `plan_modules`, `plan_features`, `plan_limits`                                                        | public active plans, the caller's own plan, platform admins |
| `feature_flag_rules`, `platform_settings`                                                                                        | platform admins (aal2)                                      |
| `platform_admins`                                                                                                                | own row, platform admins (aal2)                             |

All platform writes go through platform-admin functions (Phase 4) or the catalogue / seed migrations.

## audit

| Table               | Read                            | Write                                                           |
| ------------------- | ------------------------------- | --------------------------------------------------------------- |
| `audit.logs`        | `business_admin.audit_log.view` | `app_private.record_audit()` only; never updated                |
| `audit.auth_events` | own events                      | `public.record_auth_event()` (service_role only); never updated |

## storage

| Bucket         | Path                                         | Access                                                                                                                                                                                                                                 |
| -------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tenant-files` | `{tenant_id}/{module}/{entity}/{uuid}.{ext}` | with the session: members read, upload and overwrite only `{tenant_id}/branding/…`. Everything else: uploads through signed upload URLs for a path `prepare_file_upload()` chose, reads through server-made signed URLs (service role) |
| `user-files`   | `users/{user_id}/…` (avatars, images ≤ 5 MB) | the owner only                                                                                                                                                                                                                         |

Both buckets are private. Downloads use short-lived signed URLs (5 minutes) created by the server after it checked who may see the record.

## Adding a table

In the same migration:

1. Enable RLS.
2. Grant only the needed privileges to `authenticated` (column lists for updates) and to `service_role`.
3. Write policies with the helpers above.
4. Add a row to this file.

`000_rls_everywhere` fails the build if the table has no RLS or no policy, or if it is granted to `anon`. `101_rls_performance` fails it if a policy breaks a rule below.

## Performance

A policy is part of every query on its table, so it must cost about the same for 10 rows as for 10 million. `101_rls_performance` checks these rules on every policy, and lists the offenders:

1. **Helpers run once per statement.** Call `auth.*` and `app_private.*` inside a subquery: `user_id = (select auth.uid())`, `tenant_id in (select app_private.current_user_tenant_ids())`, `(select app_private.is_platform_admin())`. Postgres runs a subquery once (an InitPlan); a bare call runs once per row.
2. **Helpers can be cached.** Functions in policies are `stable` or `immutable`, never volatile. `app_private` helpers are `security definer` with `set search_path = ''`, so they read memberships without RLS recursion.
3. **The caller's column is indexed.** A column compared with `(select auth.uid())` leads an index (`tenant_users.user_id`, `profiles.user_id`, …).
4. **Columns matched against a set are indexed.** `branch_id in (select app_private.branch_ids_with_permission(…))` needs an index that starts with the column, or has it right after `tenant_id`. The app always filters by tenant too.
5. **One permissive policy per table, role and command.** Postgres ORs permissive policies and evaluates them all, so write one policy with `or`. Exception: `storage.objects` keeps one set per bucket, each limited to its bucket.

The helpers' own lookups use indexes: `tenant_users (user_id, tenant_id) where status = 'active'`, the `user_roles` and `role_permissions` primary keys, and `platform_admins (user_id)`.

**Review (Phase 12B).** Every policy was checked against these rules. Two fixes, in migration `20270121090000_rls_performance`:

- `is_platform_admin()` was called bare in four platform policies (`plans`, `feature_flag_rules`, `platform_settings`, `platform_admins`). It is now wrapped.
- `notification_preferences` had two SELECT policies (own rows, customers' rows). They are now one, `notification_preferences_select`. Who may read what is unchanged.

The k6 load test (README, "Load tests") measures the result end to end.
