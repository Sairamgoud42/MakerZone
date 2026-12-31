-- Phase 12B RLS performance review (docs/database/rls-policies.md,
-- "Performance"; pgTAP 101 keeps the rules for later tables).
--
-- A helper called bare in a policy runs once per row it filters. Inside a
-- subquery it is an InitPlan, run once per statement. is_platform_admin() was
-- bare in four platform policies; now it is wrapped. The tables are small, but
-- the rule holds everywhere.
--
-- notification_preferences had two permissive SELECT policies (own rows,
-- customers' rows). Postgres ORs them anyway; one policy keeps "one permissive
-- policy per table, role and command". Who may read what doesn't change.

alter policy plans_select_visible on platform.plans
  using (
    (is_public and is_active)
    or id in (select s.plan_id from public.subscriptions s)
    or (select app_private.is_platform_admin())
  );

alter policy feature_flag_rules_select_admin on platform.feature_flag_rules
  using ((select app_private.is_platform_admin()));

alter policy platform_settings_select_admin on platform.platform_settings
  using ((select app_private.is_platform_admin()));

alter policy platform_admins_select on platform.platform_admins
  using (user_id = (select auth.uid()) or (select app_private.is_platform_admin()));

drop policy notification_preferences_select_own on public.notification_preferences;
drop policy notification_preferences_select_customers on public.notification_preferences;
-- Your own preferences; customers' (opt-outs) with core.customer.view.
create policy notification_preferences_select on public.notification_preferences
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (customer_id is not null
        and tenant_id in (select app_private.tenant_ids_with_permission('core.customer.view')))
  );
