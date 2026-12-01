-- Phase 5 · Task 5.2: onboarding wizard (§8.A) — the 10 setup steps, progress
-- tracking (resume later, dashboard checklist) and the writes the steps need.
--
--   list_trial_plans()             plans a new business can start a free trial on (step 5)
--   set_enabled_modules()          module selection; hard dependencies are added (step 4)
--   update_tenant_settings()       tax mode, invoice prefix, booking rules, time zone … (step 10)
--   update_tenant_branding()       app name and colours (step 8; logo upload is Task 5.9)
--   complete_onboarding_step()     marks a step done / skipped; completes the wizard
--
-- Settings, branding and module choices are now written only through these
-- functions (like branches, Task 3.6), so every change is checked and audited.
--
-- Error codes (mapped in src/modules/tenants/services/onboarding.ts):
--   28000 not signed in · 42501 not allowed · 22023 unknown field / step / module
--   23514 / 23502 invalid value · MZ005 business not active
--   MZ014 module not in the plan

-- ── The 10 steps, in order (§8.A) ──────────────────────────────────────────
create or replace function app_private.onboarding_step_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'business_registration', 'business_type', 'business_information', 'module_selection',
    'plan_trial', 'branch_setup', 'team_invitations', 'branding', 'domain', 'initial_settings'
  ]
$$;

revoke all on function app_private.onboarding_step_keys() from public;

-- Raises MZ005 unless the business is active.
create or replace function app_private.require_active_tenant(p_tenant_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.tenants where id = p_tenant_id and status = 'active') then
    raise exception 'this business is not active' using errcode = 'MZ005';
  end if;
end;
$$;

revoke all on function app_private.require_active_tenant(uuid) from public;

-- ── Settings values the wizard writes ──────────────────────────────────────
-- A JSON whole number in [min, max]; absent (NULL) passes. CASE fixes the order
-- of the checks, so the cast never sees a string or a fraction (AND does not).
create or replace function app_private.json_whole_number_between(p_value jsonb, p_min integer, p_max integer)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_value is null then true
    when jsonb_typeof(p_value) <> 'number' then false
    when p_value::text !~ '^[0-9]{1,6}$' then false
    else p_value::text::integer between p_min and p_max
  end
$$;

revoke all on function app_private.json_whole_number_between(jsonb, integer, integer) from public;
-- CHECK constraints run as the writing role.
grant execute on function app_private.json_whole_number_between(jsonb, integer, integer)
  to authenticated, service_role;

-- invoice_settings.prefix: GST invoice numbers are at most 16 characters, so the
-- prefix stays short. booking_settings: whole numbers in sensible ranges.
alter table public.tenant_settings
  add constraint tenant_settings_invoice_prefix_format check (
    not invoice_settings ? 'prefix'
    or (jsonb_typeof(invoice_settings -> 'prefix') = 'string'
        and invoice_settings ->> 'prefix' ~ '^[A-Z0-9][A-Z0-9/-]{0,7}$')
  ),
  add constraint tenant_settings_booking_rules_range check (
    app_private.json_whole_number_between(booking_settings -> 'slot_interval_minutes', 5, 60)
    and coalesce((booking_settings -> 'slot_interval_minutes')::text
                  in ('5', '10', '15', '20', '30', '45', '60'), true)
    and app_private.json_whole_number_between(booking_settings -> 'min_notice_minutes', 0, 10080)
    and app_private.json_whole_number_between(booking_settings -> 'max_advance_days', 1, 365)
    and app_private.json_whole_number_between(booking_settings -> 'cancellation_notice_hours', 0, 168)
  );

-- ── No direct writes: functions only ───────────────────────────────────────
drop policy tenant_settings_update_permitted on public.tenant_settings;
drop policy tenant_branding_update_permitted on public.tenant_branding;
drop policy tenant_modules_update_permitted on public.tenant_modules;
revoke update on public.tenant_settings, public.tenant_branding, public.tenant_modules from authenticated;

-- ── list_trial_plans ───────────────────────────────────────────────────────
-- What provision_tenant() accepts: public, active, non-custom plans with a trial.
-- Current GST-exclusive INR prices and the plan's modules. Anyone may read it.
-- [{ key, name, description, trial_days, monthly_price, yearly_price, modules }]
create or replace function public.list_trial_plans()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'key', p.key,
    'name', p.name,
    'description', p.description,
    'trial_days', p.trial_days,
    'monthly_price', (select pp.amount from platform.plan_prices pp
       where pp.plan_id = p.id and pp.billing_cycle = 'monthly' and pp.currency = 'INR'
         and pp.valid_from <= now() and (pp.valid_to is null or pp.valid_to > now())
       order by pp.valid_from desc limit 1),
    'yearly_price', (select pp.amount from platform.plan_prices pp
       where pp.plan_id = p.id and pp.billing_cycle = 'yearly' and pp.currency = 'INR'
         and pp.valid_from <= now() and (pp.valid_to is null or pp.valid_to > now())
       order by pp.valid_from desc limit 1),
    'modules', coalesce((select jsonb_agg(pm.module_key order by m.sort, pm.module_key)
       from platform.plan_modules pm
       join platform.modules m on m.key = pm.module_key
       where pm.plan_id = p.id and m.is_active), '[]'::jsonb)
  ) order by p.sort, p.key), '[]'::jsonb)
  from platform.plans p
  where p.is_active and p.is_public and not p.is_custom and p.trial_days > 0
$$;

revoke all on function public.list_trial_plans() from public;
grant execute on function public.list_trial_plans() to anon, authenticated;

-- ── set_enabled_modules ────────────────────────────────────────────────────
-- p_module_keys: the modules the business wants on. Core and platform modules
-- are always on; hard dependencies are added. Every resulting module must be in
-- the plan (MZ014). Entitled modules not in the set are turned off. Returns the
-- enabled set, sorted.
create or replace function public.set_enabled_modules(p_tenant_id uuid, p_module_keys text[])
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_key      text;
  v_wanted   text[];
  v_enabled  text[];
  v_disabled text[];
begin
  perform app_private.require_branch_permission(p_tenant_id, 'business_admin.module.manage');
  perform app_private.require_active_tenant(p_tenant_id);
  if p_module_keys is null then
    raise exception 'choose the modules to turn on' using errcode = '22023';
  end if;

  select k into v_key from unnest(p_module_keys) k
  where not exists (select 1 from platform.modules m where m.key = k and m.is_active)
  limit 1;
  if v_key is not null then
    raise exception 'unknown module: %', v_key using errcode = '22023';
  end if;

  with recursive wanted (key) as (
    select k from unnest(p_module_keys) k
    union
    select m.key from platform.modules m where m.is_core and m.is_active
    union
    select d.requires_module_key
    from platform.module_dependencies d
    join wanted w on w.key = d.module_key
    where d.type = 'hard'
  )
  select array_agg(distinct key order by key) into v_wanted from wanted;

  select w into v_key from unnest(v_wanted) w
  join platform.modules m on m.key = w
  where not m.is_core
    and not exists (
      select 1 from public.tenant_entitlements te
      where te.tenant_id = p_tenant_id and te.module_key = w
        and (te.valid_until is null or te.valid_until > now()))
  limit 1;
  if v_key is not null then
    raise exception 'module % is not in your plan', v_key
      using errcode = 'MZ014', detail = json_build_object('module', v_key)::text;
  end if;

  -- Serialise concurrent changes for this business.
  perform 1 from public.tenant_modules where tenant_id = p_tenant_id for update;

  with added as (
    insert into public.tenant_modules (tenant_id, module_key, is_enabled, enabled_at, updated_by)
    select p_tenant_id, w, true, now(), v_user from unnest(v_wanted) w
    on conflict (tenant_id, module_key) do nothing
    returning module_key
  ), changed as (
    update public.tenant_modules tm set
      is_enabled  = (tm.module_key = any (v_wanted)),
      enabled_at  = case when tm.module_key = any (v_wanted) then now() else tm.enabled_at end,
      disabled_at = case when tm.module_key = any (v_wanted) then tm.disabled_at else now() end,
      updated_by  = v_user
    where tm.tenant_id = p_tenant_id
      and tm.is_enabled is distinct from (tm.module_key = any (v_wanted))
    returning tm.module_key, tm.is_enabled
  )
  select
    coalesce((select array_agg(module_key order by module_key) from (
      select module_key from added
      union select module_key from changed where is_enabled) e), '{}'),
    coalesce((select array_agg(module_key order by module_key) from changed where not is_enabled), '{}')
  into v_enabled, v_disabled;

  if cardinality(v_enabled) > 0 or cardinality(v_disabled) > 0 then
    perform app_private.record_audit(p_tenant_id, 'user', v_user, 'modules.updated', 'tenant',
      p_tenant_id::text,
      jsonb_build_object('enabled', to_jsonb(v_enabled), 'disabled', to_jsonb(v_disabled),
                         'after', to_jsonb(v_wanted)));
  end if;
  return v_wanted;
end;
$$;

-- ── update_tenant_settings ─────────────────────────────────────────────────
-- p_changes: any of timezone, currency, locale, date_format, first_day_of_week,
-- fy_start_month, tax_mode, invoice_settings, booking_settings. The two
-- settings objects are merged key by key; a null value removes that key.
create or replace function public.update_tenant_settings(p_tenant_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.tenant_settings%rowtype;
  v_after  public.tenant_settings%rowtype;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'business_admin.settings.update');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array[
    'timezone', 'currency', 'locale', 'date_format', 'first_day_of_week', 'fy_start_month',
    'tax_mode', 'invoice_settings', 'booking_settings']);
  if p_changes ? 'invoice_settings' then
    perform app_private.reject_unknown_keys(p_changes -> 'invoice_settings', array['prefix']);
  end if;
  if p_changes ? 'booking_settings' then
    perform app_private.reject_unknown_keys(p_changes -> 'booking_settings', array[
      'slot_interval_minutes', 'min_notice_minutes', 'max_advance_days', 'cancellation_notice_hours']);
  end if;
  if (p_changes ? 'first_day_of_week' and jsonb_typeof(p_changes -> 'first_day_of_week') is distinct from 'number')
     or (p_changes ? 'fy_start_month' and jsonb_typeof(p_changes -> 'fy_start_month') is distinct from 'number') then
    raise exception 'first_day_of_week and fy_start_month must be numbers' using errcode = '22023';
  end if;

  select * into v_before from public.tenant_settings where tenant_id = p_tenant_id for update;
  if not found then
    raise exception 'settings not found' using errcode = 'P0002';
  end if;

  update public.tenant_settings s set
    timezone          = case when p_changes ? 'timezone' then btrim(p_changes ->> 'timezone') else s.timezone end,
    currency          = case when p_changes ? 'currency' then upper(btrim(p_changes ->> 'currency')) else s.currency end,
    locale            = case when p_changes ? 'locale' then btrim(p_changes ->> 'locale') else s.locale end,
    date_format       = case when p_changes ? 'date_format' then p_changes ->> 'date_format' else s.date_format end,
    first_day_of_week = case when p_changes ? 'first_day_of_week'
                          then (p_changes ->> 'first_day_of_week')::smallint else s.first_day_of_week end,
    fy_start_month    = case when p_changes ? 'fy_start_month'
                          then (p_changes ->> 'fy_start_month')::smallint else s.fy_start_month end,
    tax_mode          = case when p_changes ? 'tax_mode' then p_changes ->> 'tax_mode' else s.tax_mode end,
    invoice_settings  = case when p_changes ? 'invoice_settings'
                          then jsonb_strip_nulls(s.invoice_settings || (p_changes -> 'invoice_settings'))
                          else s.invoice_settings end,
    booking_settings  = case when p_changes ? 'booking_settings'
                          then jsonb_strip_nulls(s.booking_settings || (p_changes -> 'booking_settings'))
                          else s.booking_settings end,
    updated_by        = v_user
  where s.tenant_id = p_tenant_id
  returning * into v_after;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'settings.updated', 'tenant',
    p_tenant_id::text, jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
end;
$$;

-- ── update_tenant_branding ─────────────────────────────────────────────────
-- p_changes: any of app_name, primary_colour, secondary_colour, theme,
-- email_from_name, invoice_footer. null (or blank) clears an optional field.
-- Logo and favicon arrive with file uploads (Task 5.9).
create or replace function public.update_tenant_branding(p_tenant_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.tenant_branding%rowtype;
  v_after  public.tenant_branding%rowtype;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'business_admin.settings.update');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array[
    'app_name', 'primary_colour', 'secondary_colour', 'theme', 'email_from_name', 'invoice_footer']);

  select * into v_before from public.tenant_branding where tenant_id = p_tenant_id for update;
  if not found then
    raise exception 'branding not found' using errcode = 'P0002';
  end if;

  update public.tenant_branding b set
    app_name         = case when p_changes ? 'app_name'
                         then nullif(btrim(p_changes ->> 'app_name'), '') else b.app_name end,
    primary_colour   = case when p_changes ? 'primary_colour'
                         then nullif(lower(btrim(p_changes ->> 'primary_colour')), '') else b.primary_colour end,
    secondary_colour = case when p_changes ? 'secondary_colour'
                         then nullif(lower(btrim(p_changes ->> 'secondary_colour')), '') else b.secondary_colour end,
    theme            = case when p_changes ? 'theme' then p_changes ->> 'theme' else b.theme end,
    email_from_name  = case when p_changes ? 'email_from_name'
                         then nullif(btrim(p_changes ->> 'email_from_name'), '') else b.email_from_name end,
    invoice_footer   = case when p_changes ? 'invoice_footer'
                         then nullif(btrim(p_changes ->> 'invoice_footer'), '') else b.invoice_footer end,
    updated_by       = v_user
  where b.tenant_id = p_tenant_id
  returning * into v_after;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'branding.updated', 'tenant',
    p_tenant_id::text, jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
end;
$$;

-- ── complete_onboarding_step ───────────────────────────────────────────────
-- Marks one step done or skipped (a done step is never downgraded to skipped).
-- When all 10 steps have an entry the wizard is complete. Returns
-- { steps, completed_at }.
create or replace function public.complete_onboarding_step(
  p_tenant_id uuid, p_step text, p_status text default 'done'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row  public.onboarding_progress%rowtype;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'business_admin.settings.update');
  if p_step is null or p_step <> all (app_private.onboarding_step_keys()) then
    raise exception 'unknown onboarding step: %', p_step using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('done', 'skipped') then
    raise exception 'status must be done or skipped' using errcode = '22023';
  end if;

  update public.onboarding_progress o set
    steps = case
      when p_status = 'skipped' and o.steps -> p_step ->> 'status' = 'done' then o.steps
      else o.steps || jsonb_build_object(p_step, jsonb_build_object('status', p_status, 'at', now()))
    end,
    updated_at = now()
  where o.tenant_id = p_tenant_id
  returning * into v_row;
  if not found then
    raise exception 'onboarding not found' using errcode = 'P0002';
  end if;

  if v_row.completed_at is null
     and not exists (select 1 from unnest(app_private.onboarding_step_keys()) k where not v_row.steps ? k) then
    update public.onboarding_progress set completed_at = now()
    where tenant_id = p_tenant_id
    returning * into v_row;
    perform app_private.record_audit(p_tenant_id, 'user', v_user, 'onboarding.completed', 'tenant',
      p_tenant_id::text, jsonb_build_object('after', jsonb_build_object('steps', v_row.steps)));
  end if;

  return jsonb_build_object('steps', v_row.steps, 'completed_at', v_row.completed_at);
end;
$$;

revoke all on function public.set_enabled_modules(uuid, text[]) from public, anon;
revoke all on function public.update_tenant_settings(uuid, jsonb) from public, anon;
revoke all on function public.update_tenant_branding(uuid, jsonb) from public, anon;
revoke all on function public.complete_onboarding_step(uuid, text, text) from public, anon;
grant execute on function public.set_enabled_modules(uuid, text[]) to authenticated;
grant execute on function public.update_tenant_settings(uuid, jsonb) to authenticated;
grant execute on function public.update_tenant_branding(uuid, jsonb) to authenticated;
grant execute on function public.complete_onboarding_step(uuid, text, text) to authenticated;
