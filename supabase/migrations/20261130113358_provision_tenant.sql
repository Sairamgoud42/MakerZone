-- Phase 3 · Task 3.3: provision_tenant() — a new business in one transaction (§8.A).
--
-- Error codes the API maps (src/lib/supabase/errors.ts):
--   28000  not signed in                       → UNAUTHENTICATED
--   23505  slug taken (tenants_slug_key)        → CONFLICT on slug
--   23514  a check failed (slug, names, …)      → VALIDATION_FAILED on the field
--   MZ001  too many businesses for this user    → FORBIDDEN
--   MZ002  plan not available for self-service  → VALIDATION_FAILED on planKey

-- ── Slug rules in one place ────────────────────────────────────────────────
-- Used by the tenants constraint, slug_availability() and the provisioning API.
create or replace function app_private.slug_problem(p_slug text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_slug is null or p_slug = '' then 'required'
    when p_slug !~ '^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])$' or p_slug ~ '--' then 'format'
    when p_slug = any (array[
      'www', 'app', 'admin', 'api', 'auth', 'login', 'logout', 'signup', 'register',
      'help', 'support', 'docs', 'blog', 'status', 'mail', 'email', 'smtp',
      'static', 'assets', 'cdn', 'media', 'files', 'img',
      'book', 'store', 'shop', 'billing', 'pay', 'payments', 'dashboard', 'account',
      'staging', 'stage', 'dev', 'test', 'demo', 'preview', 'sandbox',
      'makerzone', 'platform', 'system', 'root', 'null', 'undefined'
    ]) then 'reserved'
  end
$$;

comment on function app_private.slug_problem(text) is
  'NULL for a valid tenant slug, else required | format | reserved (§18.1).';

revoke all on function app_private.slug_problem(text) from public;
-- CHECK constraints run as the writing role.
grant execute on function app_private.slug_problem(text) to authenticated, service_role;

alter table public.tenants
  drop constraint tenants_slug_format,
  drop constraint tenants_slug_not_reserved,
  add constraint tenants_slug_valid check (app_private.slug_problem(slug::text) is null);

-- available | required | format | reserved | taken. Security definer: checks every tenant.
create or replace function public.slug_availability(p_slug text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    app_private.slug_problem(lower(btrim(p_slug))),
    case when exists (select 1 from public.tenants t where t.slug = lower(btrim(p_slug))::extensions.citext)
         then 'taken' else 'available' end
  )
$$;

revoke all on function public.slug_availability(text) from public, anon;
grant execute on function public.slug_availability(text) to authenticated;

-- ── Platform setting: how many open businesses one user may own ────────────
insert into platform.platform_settings (key, value, description) values
  ('tenants.max_owned_per_user', '5'::jsonb,
   'Open (not closed) businesses one user may create through self-service provisioning.')
on conflict (key) do nothing;

-- ── provision_tenant ───────────────────────────────────────────────────────
-- Creates, for the calling user, in one transaction:
--   tenant + settings + branding + onboarding progress · default branch ·
--   owner membership (all branches) · the system roles (copied from the
--   templates) with Owner assigned · a trial subscription on a public plan ·
--   entitlements · a tenant.provisioned outbox event · an audit row.
-- Security definer (it writes tables the caller cannot), so it trusts only
-- auth.uid() and validates everything else.
create or replace function public.provision_tenant(
  p_slug          text,
  p_legal_name    text,
  p_display_name  text,
  p_business_type text,
  p_plan_key      text default 'starter',
  p_branch_name   text default 'Main',
  p_timezone      text default null,
  p_currency      text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user        uuid := (select auth.uid());
  v_tenant      uuid := gen_random_uuid();
  v_branch      uuid := gen_random_uuid();
  v_member      uuid := gen_random_uuid();
  v_sub         uuid := gen_random_uuid();
  v_owner_role  uuid;
  v_plan        platform.plans%rowtype;
  v_limit       integer;
  v_owned       integer;
  v_slug        text := lower(btrim(p_slug));
  v_now         timestamptz := now();
begin
  if v_user is null then
    raise exception 'sign in to create a business' using errcode = '28000';
  end if;

  -- One provisioning per user at a time, so the limit below cannot be raced.
  perform pg_advisory_xact_lock(hashtextextended('provision_tenant:' || v_user::text, 0));

  select (value #>> '{}')::integer into v_limit
  from platform.platform_settings where key = 'tenants.max_owned_per_user';
  v_limit := coalesce(v_limit, 5);

  select count(*) into v_owned
  from public.tenants where owner_user_id = v_user and status <> 'closed';
  if v_owned >= v_limit then
    raise exception 'you can own at most % businesses', v_limit using errcode = 'MZ001';
  end if;

  -- Self-service trials only on public, active, non-custom plans with a trial.
  select * into v_plan
  from platform.plans
  where key = coalesce(p_plan_key, 'starter') and is_active and is_public and not is_custom and trial_days > 0;
  if not found then
    raise exception 'plan % is not available', coalesce(p_plan_key, 'starter') using errcode = 'MZ002';
  end if;

  insert into public.tenants
    (id, slug, legal_name, display_name, business_type, owner_user_id, created_by, updated_by)
  values
    (v_tenant, v_slug, btrim(p_legal_name), btrim(p_display_name), p_business_type, v_user, v_user, v_user);

  insert into public.tenant_settings (tenant_id, timezone, currency, updated_by)
  values (v_tenant, coalesce(nullif(btrim(p_timezone), ''), 'Asia/Kolkata'),
          coalesce(upper(nullif(btrim(p_currency), '')), 'INR'), v_user);

  insert into public.tenant_branding (tenant_id, updated_by) values (v_tenant, v_user);

  -- §8.A steps already completed by sign-up and this request.
  insert into public.onboarding_progress (tenant_id, steps)
  values (v_tenant, jsonb_build_object(
    'business_registration', jsonb_build_object('status', 'done', 'at', v_now),
    'business_type',         jsonb_build_object('status', 'done', 'at', v_now),
    'business_information',  jsonb_build_object('status', 'done', 'at', v_now),
    'plan_trial',            jsonb_build_object('status', 'done', 'at', v_now)
  ));

  insert into public.tenant_branches (id, tenant_id, name, code, is_default, created_by, updated_by)
  values (v_branch, v_tenant, coalesce(nullif(btrim(p_branch_name), ''), 'Main'), 'MAIN', true, v_user, v_user);

  insert into public.tenant_users
    (id, tenant_id, user_id, status, is_owner, all_branches, joined_at, created_by, updated_by)
  values (v_member, v_tenant, v_user, 'active', true, true, v_now, v_user, v_user);

  -- System roles copied from the templates (§15.1); Owner stays locked.
  insert into public.roles (tenant_id, key, name, description, is_system, is_locked, template_key, created_by, updated_by)
  select v_tenant, rt.key, rt.name, rt.description, true, rt.is_locked, rt.key, v_user, v_user
  from platform.role_templates rt;

  insert into public.role_permissions (tenant_id, role_id, permission_key, scope, created_by)
  select v_tenant, r.id, rtp.permission_key, rtp.scope, v_user
  from public.roles r
  join platform.role_template_permissions rtp on rtp.role_template_key = r.template_key
  where r.tenant_id = v_tenant;

  select id into v_owner_role from public.roles where tenant_id = v_tenant and key = 'owner';
  if v_owner_role is null then
    raise exception 'the owner role template is missing' using errcode = 'P0001';
  end if;
  insert into public.user_roles (tenant_id, tenant_user_id, role_id, created_by)
  values (v_tenant, v_member, v_owner_role, v_user);

  -- Trial (§16.2): no card at MVP; activation comes from payment webhooks later.
  insert into public.subscriptions
    (id, tenant_id, plan_id, status, billing_cycle, trial_ends_at, current_period_start,
     current_period_end, provider, created_by, updated_by)
  values
    (v_sub, v_tenant, v_plan.id, 'trialing', 'monthly', v_now + make_interval(days => v_plan.trial_days),
     v_now, v_now + make_interval(days => v_plan.trial_days), 'manual', v_user, v_user);
  insert into public.subscription_items (tenant_id, subscription_id, item_type, ref_key)
  values (v_tenant, v_sub, 'plan', v_plan.key);

  perform app_private.recompute_entitlements(v_tenant);

  -- Welcome email and other reactions are sent by the notification worker (3.9).
  insert into public.outbox_events (tenant_id, event_type, payload)
  values (v_tenant, 'tenant.provisioned',
          jsonb_build_object('tenant_id', v_tenant, 'owner_user_id', v_user, 'plan_key', v_plan.key));

  perform app_private.record_audit(
    v_tenant, 'user', v_user, 'tenant.provisioned', 'tenant', v_tenant::text,
    jsonb_build_object('after', jsonb_build_object(
      'slug', v_slug, 'display_name', btrim(p_display_name),
      'business_type', p_business_type, 'plan_key', v_plan.key))
  );

  return v_tenant;
end;
$$;

comment on function public.provision_tenant(text, text, text, text, text, text, text, text) is
  'Creates a business for the calling user in one transaction (§8.A). Returns the tenant id.';

revoke all on function public.provision_tenant(text, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.provision_tenant(text, text, text, text, text, text, text, text) to authenticated;
