# Database schema (Phase 2)

What exists after Phase 2, by schema and area. The plan (§22–§24 of the requirements doc) lists everything, including later phases. This page describes only what is built.

Related pages:

- Relationships: [erd.md](erd.md).
- Who can read and write what: [rls-policies.md](rls-policies.md).
- How to change it: [migrations.md](migrations.md).

## Conventions in every table

- `id uuid` primary key (`gen_random_uuid()`); tenant tables carry `tenant_id` and `unique (tenant_id, id)`.
- Foreign keys between tenant tables are composite `(tenant_id, …)`, so the database itself rejects cross-tenant links (§13.1).
- `created_at` / `updated_at` (`app_private.set_updated_at()` trigger), plus `created_by` / `updated_by` where relevant.
- Enumerations are `text` + `check`. Money is `numeric(18,2)`. Times are `timestamptz`.
- RLS is on everywhere. Grants are explicit, and no API role gets default privileges.
- Tests `000_rls_everywhere` and `009_schema_review` enforce all of the above for every table.

## public: tenancy and identity

| Table                  | Holds                                                                  | Key rules                                                                                                       |
| ---------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `tenants`              | a business: slug, names, business type, status, owner, PAN, contact    | slug: lowercase DNS label, reserved words blocked, unique; status `active / suspended / closed`, never deleted  |
| `tenant_settings`      | timezone, currency, locale, formats, FY start, tax mode (1 : 1)        | India defaults; IANA timezones only                                                                             |
| `tenant_branding`      | app name, logo / favicon, colours, theme, email name, invoice footer   | colours `#rrggbb`; logo / favicon must be the tenant's own files                                                |
| `tenant_branches`      | branches: code, address, GSTIN, state, timezone, contact               | code unique per tenant; GSTIN format and state match; one default branch, always active                         |
| `profiles`             | per-user name, phone, avatar, locale, timezone (1 : 1 with auth.users) | created by a trigger on `auth.users`                                                                            |
| `tenant_users`         | membership: status, owner flag, branch scope                           | one per user and tenant; owners have all branches; an open tenant always keeps an active owner (deferred guard) |
| `tenant_user_branches` | branches a member may work in                                          | composite FKs to member and branch                                                                              |
| `invitations`          | email, roles, branches, token hash, expiry                             | SHA-256 token hash only; one pending per email per tenant                                                       |
| `onboarding_progress`  | wizard steps (§8.A)                                                    | `steps` is a JSON object                                                                                        |

## public: RBAC

| Table              | Holds                                                 | Key rules                                                                              |
| ------------------ | ----------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `roles`            | system roles (copied from templates) and custom roles | key unique per tenant; system roles cannot be deleted; only system roles can be locked |
| `role_permissions` | permission keys (+ scope `all / own`) per role        | permission must exist in the catalogue                                                 |
| `user_roles`       | roles held by a member                                | an assigned role cannot be deleted                                                     |

## public: subscriptions, entitlements, usage

| Table                    | Holds                                                                    | Key rules                                                                                         |
| ------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `subscriptions`          | plan, status, cycle, period, trial / grace / read-only ends, cancel flag | one live subscription per tenant; every status carries its end date                               |
| `subscription_items`     | base plan, add-on modules, quota packs                                   | `ref_key` validated by trigger                                                                    |
| `subscription_events`    | every status / plan / cancel change, Super Admin change and payment      | written by trigger and the subscription functions; append-only; shown by `subscription_history()` |
| `tenant_modules`         | activation by the tenant                                                 | auto-enabled on entitlement; tenant opt-outs kept                                                 |
| `tenant_entitlements`    | computed modules, features, limits, source, valid until                  | written only by `app_private.recompute_entitlements()`                                            |
| `tenant_limit_overrides` | Super Admin overrides per metric                                         | replace plan limits until `expires_at`                                                            |
| `usage_counters`         | usage per metric and period (`all` or `YYYY-MM`)                         | non-negative                                                                                      |
| `usage_alerts`           | a warning level or limit reached: when, usage, limit, owners told        | one open per metric, level and period; by `check_usage_alerts()`                                  |

## public: infrastructure

| Table                | Holds                                                   | Key rules                                                                                                                                                               |
| -------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tenant_domains`     | subdomains and custom domains (§18)                     | normalised hostname, unique among non-removed; one active primary per tenant                                                                                            |
| `files`              | metadata of stored objects                              | path starts with the tenant id (or `users/<id>/`); no traversal; soft delete; `purpose` (e.g. `customer_document`) and `entity_type`/`entity_id` say what it belongs to |
| `import_jobs`        | customers / services imports: preview, result, problems | ready rows kept until run or dropped; at most 1000; counts add up                                                                                                       |
| `document_sequences` | gap-free numbers per branch / type / FY                 | `app_private.next_document_number()`; max 16 characters                                                                                                                 |
| `outbox_events`      | domain events for the worker (§20)                      | service only                                                                                                                                                            |
| `webhook_events`     | verified incoming webhooks                              | unique (provider, event_id); service only                                                                                                                               |
| `idempotency_keys`   | stored responses for `Idempotency-Key`                  | SHA-256 request hash; 24 h expiry; service only                                                                                                                         |

## platform: configuration

| Table                                                                                   | Holds                                                                  | Source                                       |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------- |
| `modules`, `module_dependencies`                                                        | 14 modules, hard / soft dependencies                                   | code (`registry.ts`) via `pnpm db:catalog`   |
| `permissions`                                                                           | 108 permission keys                                                    | code (`registry.ts`)                         |
| `role_templates`, `role_template_permissions`                                           | 7 system roles, 372 grants                                             | code (`role-templates.ts`)                   |
| `usage_metrics`                                                                         | 13 metrics (gauge / period)                                            | code (`registry.ts`)                         |
| `plans`, `plan_prices`, `plan_modules`, `plan_features`, `plan_limits`, `module_prices` | plans, their configuration and add-on module prices (prices versioned) | DB only (Super Admin, `/plans`); seeded once |
| `feature_flags`, `feature_flag_rules`                                                   | flags and their targeting                                              | DB only (Super Admin)                        |
| `platform_admins`                                                                       | Super / Support Admins                                                 | DB only; MFA required for Super Admins       |
| `platform_settings`                                                                     | platform-wide settings (GST rate)                                      | DB only                                      |

## audit

| Table               | Holds                                             | Key rules                                                                                         |
| ------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `audit.logs`        | who did what to which entity, with before / after | append-only (no update, delete, truncate); written by `app_private.record_audit()` with redaction |
| `audit.auth_events` | logins, logouts, failures, MFA, password events   | append-only; written only by `public.record_auth_event()` (service_role)                          |

## app_private: functions

| Function                                                                                                                                                                                                   | Purpose                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `set_updated_at()`, `prevent_mutation()`                                                                                                                                                                   | triggers: timestamps; append-only tables                                                                                                                                               |
| `is_valid_timezone(text)`                                                                                                                                                                                  | CHECK helper (IANA names)                                                                                                                                                              |
| `handle_new_user()`                                                                                                                                                                                        | creates `profiles` rows from `auth.users`                                                                                                                                              |
| `ensure_tenant_keeps_owner()`, `ensure_active_super_admin()`                                                                                                                                               | deferred guards                                                                                                                                                                        |
| `prevent_system_role_delete()`, `validate_subscription_item()`, `log_subscription_event()`                                                                                                                 | table triggers                                                                                                                                                                         |
| `recompute_entitlements(tenant)`                                                                                                                                                                           | entitlements from subscription, items, overrides, dependencies                                                                                                                         |
| `feature_flag_enabled(flag, tenant)`, `rollout_bucket(flag, tenant)`                                                                                                                                       | flag evaluation (§8.Q)                                                                                                                                                                 |
| `record_audit(…)`, `redact_sensitive(jsonb)`                                                                                                                                                               | audit trail with redaction                                                                                                                                                             |
| `next_document_number(…)`                                                                                                                                                                                  | gap-free document numbers                                                                                                                                                              |
| `public.provision_tenant(…)`, `public.slug_availability(slug)`, `slug_problem(slug)`                                                                                                                       | provisioning in one transaction (§8.A); slug rules and availability                                                                                                                    |
| `public.create_invitation`, `resend_invitation`, `revoke_invitation`, `invitation_preview`, `accept_invitation`; `user_permission_keys(user, tenant)`                                                      | invitations (FR-BA-06) with §15.1 guard rails                                                                                                                                          |
| `public.my_workspaces()`                                                                                                                                                                                   | the caller's active memberships with usable branches and roles (switchers, §13.2)                                                                                                      |
| `public.create_branch(tenant, jsonb)`, `public.update_branch(branch, jsonb)`; `require_branch_permission(…)`, `check_branch_limit(tenant)`, `reject_unknown_keys(…)`                                       | branch writes (FR-BA-04): branch scope, plan limit, one active default, audit                                                                                                          |
| `public.public_site_by_slug(slug)`, `public.public_site_by_hostname(host)`; `public_site(tenant)`                                                                                                          | hostname resolver (§18.1): public fields of an active business / verified active domain; anon                                                                                          |
| `public.access_context(tenant)`, `current_usage(tenant)`; `public.write_audit_log(…)`                                                                                                                      | the access guard's snapshot (§14) in one call; AuditService writes (actor = caller)                                                                                                    |
| `enqueue_notification(…)` (app_private + service-role wrapper), `public.claim_notifications`, `complete_notification`, `fail_notification`; triggers `notify_tenant_welcome`, `notify_invitation_accepted` | notification queue (§8.F, §20): email, in-app, SMS and WhatsApp (to `recipient_phone`, with the template's `provider_template_id`); claim with row locks, backoff retries, dead letter |
| `public.admin_dashboard()`                                                                                                                                                                                 | Super Admin dashboard numbers (FR-SA-01); platform admins with MFA only                                                                                                                |
| `public.admin_revenue(months)`, `public.admin_list_payments(search, from, to, limit, cursor)`; `app_private.subscription_amounts()`                                                                        | revenue analytics (FR-SA-09, Super Admins) and payment history (FR-SA-08, platform admins); what each subscription is charged a month                                                  |
| `public.my_platform_admin()`, `public.grant_platform_admin(email, role)` (service role)                                                                                                                    | platform admin access (§26.1): role + whether this session passed MFA; bootstrap the first Super Admin                                                                                 |
| `current_user_tenant_ids()`, `current_user_membership_ids()`, `current_user_role_ids()`, `tenant_ids_with_permission(key)`, `is_platform_admin(roles)`                                                     | RLS helpers                                                                                                                                                                            |

## Not built yet (later phases)

`platform_role_permissions`, `support_sessions` (Phase 4 / CR) · business tables (customers, staff, services, invoices, appointments …) from Phase 6.
