-- Phase 2 · Task 2.8: RLS helpers, grants and policies for every table so far,
-- storage buckets and storage policies.
-- Requirements: §13.3–13.4 (RLS pattern and rules), §14, §15.2, §24 (RLS class per table).
--
-- Rules followed (§13.4):
--  * set-based helpers: `tenant_id in (select helper())`, never helper(tenant_id) per row
--  * `(select auth.uid())`, so it is evaluated once per statement
--  * reads by membership, or by permission where the matrix restricts the data
--  * direct writes only where they cannot escalate privileges; memberships,
--    roles, invitations, subscriptions and entitlements are written only by
--    security-definer functions (Phase 3), so these get SELECT only
--  * no DELETE policies: soft delete / status changes only
--  * platform admins do not bypass RLS; cross-tenant admin views are functions (Phase 4)
-- Policy by table: docs/database/rls-policies.md.

-- ── Helpers (security definer: they read memberships regardless of RLS) ────
create or replace function app_private.current_user_tenant_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select tu.tenant_id
  from public.tenant_users tu
  where tu.user_id = (select auth.uid()) and tu.status = 'active'
$$;

create or replace function app_private.current_user_membership_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select tu.id
  from public.tenant_users tu
  where tu.user_id = (select auth.uid()) and tu.status = 'active'
$$;

create or replace function app_private.current_user_role_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select ur.role_id
  from public.tenant_users tu
  join public.user_roles ur on ur.tenant_id = tu.tenant_id and ur.tenant_user_id = tu.id
  where tu.user_id = (select auth.uid()) and tu.status = 'active'
$$;

-- Tenants where the caller (active member) holds the permission through any role.
create or replace function app_private.tenant_ids_with_permission(p_permission text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct tu.tenant_id
  from public.tenant_users tu
  join public.user_roles ur on ur.tenant_id = tu.tenant_id and ur.tenant_user_id = tu.id
  join public.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
  where tu.user_id = (select auth.uid()) and tu.status = 'active' and rp.permission_key = p_permission
$$;

-- Active platform admin (optionally one of p_roles) who passed MFA when required (§13 rule 8).
create or replace function app_private.is_platform_admin(p_roles text[] default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from platform.platform_admins pa
    where pa.user_id = (select auth.uid())
      and pa.is_active
      and (p_roles is null or pa.role = any (p_roles))
      and (not pa.mfa_required or coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2')
  )
$$;

comment on function app_private.current_user_tenant_ids() is 'Tenants where the caller is an active member (RLS helper).';
comment on function app_private.current_user_membership_ids() is 'tenant_users ids of the caller''s active memberships (RLS helper).';
comment on function app_private.current_user_role_ids() is 'Roles the caller holds in tenants where it is active (RLS helper).';
comment on function app_private.tenant_ids_with_permission(text) is 'Tenants where the caller holds the permission (RLS helper, §13.3).';
comment on function app_private.is_platform_admin(text[]) is 'Caller is an active platform admin with aal2 when MFA is required (§13 rule 8).';

-- Policies run as the querying role: it needs EXECUTE, not USAGE on app_private.
grant execute on function
  app_private.current_user_tenant_ids(),
  app_private.current_user_membership_ids(),
  app_private.current_user_role_ids(),
  app_private.tenant_ids_with_permission(text),
  app_private.is_platform_admin(text[])
to authenticated;

-- ── Schema usage ───────────────────────────────────────────────────────────
-- platform and audit stay out of the Data API (config api.schemas); USAGE lets
-- policies, views and RPCs read the rows these policies allow.
grant usage on schema platform, audit to authenticated;

-- service_role (webhooks, cron, worker: §11.2 rule 5) bypasses RLS but still
-- needs table privileges. It always filters by tenant_id explicitly.
grant select, insert, update, delete on all tables in schema public to service_role;

-- ══ public: tenant data ════════════════════════════════════════════════════

-- tenants (T): members read their tenant; changes via functions.
grant select on public.tenants to authenticated;
create policy tenants_select_member on public.tenants
  for select to authenticated
  using (id in (select app_private.current_user_tenant_ids()));

-- tenant_settings (T+P): every member reads (timezone, currency, formats);
-- business_admin.settings.update changes them.
grant select on public.tenant_settings to authenticated;
grant update (timezone, currency, locale, date_format, first_day_of_week, fy_start_month,
              tax_mode, invoice_settings, booking_settings, updated_by)
  on public.tenant_settings to authenticated;
create policy tenant_settings_select_member on public.tenant_settings
  for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));
create policy tenant_settings_update_permitted on public.tenant_settings
  for update to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.settings.update')))
  with check (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.settings.update')));

-- tenant_branding (T+P): members read; settings.update changes it. Public subset via functions.
grant select on public.tenant_branding to authenticated;
grant update (app_name, logo_file_id, favicon_file_id, primary_colour, secondary_colour, theme,
              email_from_name, invoice_footer, updated_by)
  on public.tenant_branding to authenticated;
create policy tenant_branding_select_member on public.tenant_branding
  for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));
create policy tenant_branding_update_permitted on public.tenant_branding
  for update to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.settings.update')))
  with check (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.settings.update')));

-- tenant_branches (T): members read; branch.create / branch.update write.
-- Branch scope (assigned branches only, "(B)") is enforced by the Guard (§13.1).
-- is_default is changed only by functions.
grant select on public.tenant_branches to authenticated;
grant insert (tenant_id, name, code, address, gstin, state_code, timezone, phone, email, is_active,
              created_by, updated_by)
  on public.tenant_branches to authenticated;
grant update (name, code, address, gstin, state_code, timezone, phone, email, is_active, updated_by)
  on public.tenant_branches to authenticated;
create policy tenant_branches_select_member on public.tenant_branches
  for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));
create policy tenant_branches_insert_permitted on public.tenant_branches
  for insert to authenticated
  with check (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.branch.create')));
create policy tenant_branches_update_permitted on public.tenant_branches
  for update to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.branch.update')))
  with check (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.branch.update')));

-- profiles (SELF): a user reads and edits only their own profile. Co-member
-- names come from a directory function (Phase 3), so phones stay private.
grant select on public.profiles to authenticated;
grant update (full_name, phone, avatar_file_id, locale, timezone) on public.profiles to authenticated;
create policy profiles_select_self on public.profiles
  for select to authenticated
  using (user_id = (select auth.uid()));
create policy profiles_update_self on public.profiles
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- tenant_users (T + SELF): own memberships (any status), or all with user.view.
grant select on public.tenant_users to authenticated;
create policy tenant_users_select on public.tenant_users
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or tenant_id in (select app_private.tenant_ids_with_permission('business_admin.user.view'))
  );

grant select on public.tenant_user_branches to authenticated;
create policy tenant_user_branches_select on public.tenant_user_branches
  for select to authenticated
  using (
    tenant_user_id in (select app_private.current_user_membership_ids())
    or tenant_id in (select app_private.tenant_ids_with_permission('business_admin.user.view'))
  );

-- invitations (T+P): user.view reads; token_hash is never readable.
grant select (id, tenant_id, email, role_ids, branch_ids, all_branches, status, expires_at, invited_by,
              last_sent_at, send_count, accepted_at, accepted_by, revoked_at, revoked_by, created_at, updated_at)
  on public.invitations to authenticated;
create policy invitations_select_permitted on public.invitations
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.user.view')));

-- onboarding_progress (T)
grant select on public.onboarding_progress to authenticated;
create policy onboarding_progress_select_member on public.onboarding_progress
  for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));

-- roles, role_permissions, user_roles (T+P): own roles, or all with role.view / user.view.
grant select on public.roles to authenticated;
create policy roles_select on public.roles
  for select to authenticated
  using (
    id in (select app_private.current_user_role_ids())
    or tenant_id in (select app_private.tenant_ids_with_permission('business_admin.role.view'))
    or tenant_id in (select app_private.tenant_ids_with_permission('business_admin.user.view'))
  );

grant select on public.role_permissions to authenticated;
create policy role_permissions_select on public.role_permissions
  for select to authenticated
  using (
    role_id in (select app_private.current_user_role_ids())
    or tenant_id in (select app_private.tenant_ids_with_permission('business_admin.role.view'))
  );

grant select on public.user_roles to authenticated;
create policy user_roles_select on public.user_roles
  for select to authenticated
  using (
    tenant_user_id in (select app_private.current_user_membership_ids())
    or tenant_id in (select app_private.tenant_ids_with_permission('business_admin.user.view'))
  );

-- subscriptions (T read): every member, because the subscription status drives
-- read-only / billing-only access and banners (§16.2). Details need subscription.view.
grant select on public.subscriptions to authenticated;
create policy subscriptions_select_member on public.subscriptions
  for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));

grant select on public.subscription_items to authenticated;
create policy subscription_items_select_permitted on public.subscription_items
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.subscription.view')));

grant select on public.subscription_events to authenticated;
create policy subscription_events_select_permitted on public.subscription_events
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.subscription.view')));

-- tenant_modules (T+P): members read (navigation); module.manage turns modules on / off.
grant select on public.tenant_modules to authenticated;
grant update (is_enabled, settings, enabled_at, disabled_at, updated_by) on public.tenant_modules to authenticated;
create policy tenant_modules_select_member on public.tenant_modules
  for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));
create policy tenant_modules_update_permitted on public.tenant_modules
  for update to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.module.manage')))
  with check (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.module.manage')));

-- tenant_entitlements (T read): every member (navigation, upgrade cards).
grant select on public.tenant_entitlements to authenticated;
create policy tenant_entitlements_select_member on public.tenant_entitlements
  for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));

-- tenant_limit_overrides, usage_counters (T read): subscription.view (usage page).
grant select on public.tenant_limit_overrides to authenticated;
create policy tenant_limit_overrides_select_permitted on public.tenant_limit_overrides
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.subscription.view')));

grant select on public.usage_counters to authenticated;
create policy usage_counters_select_permitted on public.usage_counters
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.subscription.view')));

-- tenant_domains, document_sequences (T+P): settings.view reads; changes via functions.
grant select on public.tenant_domains to authenticated;
create policy tenant_domains_select_permitted on public.tenant_domains
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.settings.view')));

grant select on public.document_sequences to authenticated;
create policy document_sequences_select_permitted on public.document_sequences
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.settings.view')));

-- files (T): members read their tenant's files, users their own user files.
-- Uploads only into the caller's tenant (or own user folder), as the uploader.
grant select on public.files to authenticated;
grant insert (tenant_id, bucket, path, original_name, mime, size_bytes, checksum, entity_type, entity_id, uploaded_by)
  on public.files to authenticated;
create policy files_select on public.files
  for select to authenticated
  using (
    tenant_id in (select app_private.current_user_tenant_ids())
    or (tenant_id is null and uploaded_by = (select auth.uid()))
  );
create policy files_insert on public.files
  for insert to authenticated
  with check (
    uploaded_by = (select auth.uid())
    and (
      tenant_id in (select app_private.current_user_tenant_ids())
      or (tenant_id is null and path like 'users/' || (select auth.uid())::text || '/%')
    )
  );

-- outbox_events, webhook_events, idempotency_keys: service only (service_role
-- above). RLS on with no policies: no other role can ever read them.

-- ══ platform: configuration ════════════════════════════════════════════════

-- PLAT-R (§13 rule 5): non-secret configuration, readable by every signed-in user.
grant select on platform.modules, platform.module_dependencies, platform.permissions,
                platform.role_templates, platform.role_template_permissions,
                platform.usage_metrics, platform.feature_flags
  to authenticated;
create policy modules_select_all on platform.modules for select to authenticated using (true);
create policy module_dependencies_select_all on platform.module_dependencies for select to authenticated using (true);
create policy permissions_select_all on platform.permissions for select to authenticated using (true);
create policy role_templates_select_all on platform.role_templates for select to authenticated using (true);
create policy role_template_permissions_select_all on platform.role_template_permissions for select to authenticated using (true);
create policy usage_metrics_select_all on platform.usage_metrics for select to authenticated using (true);
create policy feature_flags_select_all on platform.feature_flags for select to authenticated using (true);

-- Plans: public active plans, plus the plan of the caller's own subscription
-- (e.g. a custom Enterprise plan). Prices, modules, features and limits follow
-- the visibility of their plan.
grant select on platform.plans, platform.plan_prices, platform.plan_modules,
                platform.plan_features, platform.plan_limits
  to authenticated;
create policy plans_select_visible on platform.plans
  for select to authenticated
  using (
    (is_public and is_active)
    or id in (select s.plan_id from public.subscriptions s)
    or app_private.is_platform_admin()
  );
create policy plan_prices_select_visible on platform.plan_prices
  for select to authenticated using (plan_id in (select p.id from platform.plans p));
create policy plan_modules_select_visible on platform.plan_modules
  for select to authenticated using (plan_id in (select p.id from platform.plans p));
create policy plan_features_select_visible on platform.plan_features
  for select to authenticated using (plan_id in (select p.id from platform.plans p));
create policy plan_limits_select_visible on platform.plan_limits
  for select to authenticated using (plan_id in (select p.id from platform.plans p));

-- PLAT: platform admins only. Flag rules name tenants, so tenants never see them.
grant select on platform.feature_flag_rules, platform.platform_admins, platform.platform_settings
  to authenticated;
create policy feature_flag_rules_select_admin on platform.feature_flag_rules
  for select to authenticated using (app_private.is_platform_admin());
create policy platform_settings_select_admin on platform.platform_settings
  for select to authenticated using (app_private.is_platform_admin());
-- Own row too, so the app can tell an admin to complete MFA.
create policy platform_admins_select on platform.platform_admins
  for select to authenticated
  using (user_id = (select auth.uid()) or app_private.is_platform_admin());

-- ══ audit ══════════════════════════════════════════════════════════════════
-- Insert only through app_private.record_audit(); no update/delete for anyone (§13 rule 6).
grant select on audit.logs, audit.auth_events to authenticated;
create policy logs_select_permitted on audit.logs
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.audit_log.view')));
create policy auth_events_select_self on audit.auth_events
  for select to authenticated
  using (user_id = (select auth.uid()));

-- ══ storage (§13 rule 7) ═══════════════════════════════════════════════════
-- Private buckets; downloads through short-lived signed URLs made by the server.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('tenant-files', 'tenant-files', false, 52428800, null),
  ('user-files', 'user-files', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- tenant-files: {tenant_id}/{module}/{entity}/{uuid}.{ext}; the first folder must be a caller's tenant.
create policy tenant_files_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'tenant-files'
    and (storage.foldername(name))[1] in (select t::text from app_private.current_user_tenant_ids() t)
  );
create policy tenant_files_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'tenant-files'
    and (storage.foldername(name))[1] in (select t::text from app_private.current_user_tenant_ids() t)
  );
create policy tenant_files_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'tenant-files'
    and (storage.foldername(name))[1] in (select t::text from app_private.current_user_tenant_ids() t)
  )
  with check (
    bucket_id = 'tenant-files'
    and (storage.foldername(name))[1] in (select t::text from app_private.current_user_tenant_ids() t)
  );

-- user-files: users/{user_id}/…; only the owner.
create policy user_files_owner on storage.objects
  for all to authenticated
  using (
    bucket_id = 'user-files'
    and (storage.foldername(name))[1] = 'users'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'user-files'
    and (storage.foldername(name))[1] = 'users'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
