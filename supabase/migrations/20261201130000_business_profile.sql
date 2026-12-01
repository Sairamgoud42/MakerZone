-- Phase 5 · Task 5.3: business profile (FR-BA-02) and settings (FR-BA-11).
--
--   update_tenant_profile()    legal / display name, business type, PAN, contact, address
--   update_tenant_settings()   now also takes invoice_settings.reset_yearly
--
-- Both check business_admin.settings.update (all branches), need an active
-- business and audit every change. The slug (booking-page address) is not
-- editable here: it is part of every link already shared.
--
-- Error codes (mapped in src/modules/tenants/services/business-settings.ts):
--   28000 not signed in · 42501 not allowed · 22023 unknown field
--   23514 / 23502 invalid value · MZ005 business not active

-- ── Address shape ──────────────────────────────────────────────────────────
-- { line1?, line2?, city?, state?, pincode?, country? }: short strings only.
create or replace function app_private.address_problem(p_address jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(p_address) is distinct from 'object' then 'not an object'
    when exists (
      select 1 from jsonb_each(p_address) e
      where e.key <> all (array['line1', 'line2', 'city', 'state', 'pincode', 'country'])
    ) then 'unknown field'
    when exists (
      select 1 from jsonb_each(p_address) e
      where jsonb_typeof(e.value) <> 'string' or char_length(e.value #>> '{}') > 200
    ) then 'invalid value'
  end
$$;

revoke all on function app_private.address_problem(jsonb) from public;
-- CHECK constraints run as the writing role.
grant execute on function app_private.address_problem(jsonb) to authenticated, service_role;

alter table public.tenants
  add constraint tenants_address_shape check (app_private.address_problem(address) is null);

-- ── Yearly invoice numbering (GST: numbers are unique per financial year) ──
alter table public.tenant_settings
  add constraint tenant_settings_invoice_reset_yearly_boolean check (
    not invoice_settings ? 'reset_yearly'
    or jsonb_typeof(invoice_settings -> 'reset_yearly') = 'boolean'
  );

-- ── update_tenant_profile ──────────────────────────────────────────────────
-- p_changes: any of legal_name, display_name, business_type, pan, email,
-- phone, address. Absent keys are kept; null or blank clears an optional field.
create or replace function public.update_tenant_profile(p_tenant_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.tenants%rowtype;
  v_after  public.tenants%rowtype;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'business_admin.settings.update');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array[
    'legal_name', 'display_name', 'business_type', 'pan', 'email', 'phone', 'address']);

  select * into v_before from public.tenants where id = p_tenant_id for update;

  update public.tenants t set
    legal_name    = case when p_changes ? 'legal_name' then btrim(p_changes ->> 'legal_name') else t.legal_name end,
    display_name  = case when p_changes ? 'display_name' then btrim(p_changes ->> 'display_name') else t.display_name end,
    business_type = case when p_changes ? 'business_type' then p_changes ->> 'business_type' else t.business_type end,
    pan           = case when p_changes ? 'pan' then nullif(upper(btrim(p_changes ->> 'pan')), '') else t.pan end,
    email         = case when p_changes ? 'email'
                      then nullif(lower(btrim(p_changes ->> 'email')), '')::extensions.citext else t.email end,
    phone         = case when p_changes ? 'phone'
                      then nullif(regexp_replace(p_changes ->> 'phone', '[\s()-]', '', 'g'), '') else t.phone end,
    address       = case when p_changes ? 'address'
                      then coalesce(nullif(p_changes -> 'address', 'null'::jsonb), '{}'::jsonb) else t.address end,
    updated_by    = v_user
  where t.id = p_tenant_id
  returning * into v_after;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'tenant.updated', 'tenant',
    p_tenant_id::text, jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
end;
$$;

revoke all on function public.update_tenant_profile(uuid, jsonb) from public, anon;
grant execute on function public.update_tenant_profile(uuid, jsonb) to authenticated;

-- ── update_tenant_settings: + invoice_settings.reset_yearly ────────────────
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
    perform app_private.reject_unknown_keys(p_changes -> 'invoice_settings', array['prefix', 'reset_yearly']);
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
