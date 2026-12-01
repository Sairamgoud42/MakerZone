-- Phase 4 · Task 4.10: system settings (FR-SA-11).
--
--   admin_list_settings()                  every platform setting, with who changed it last
--   admin_set_setting(key, value, reason)  change one (Super Admin, audited)
--   platform_notice()                      the maintenance banner, for everyone (anon too)
--
-- Settings are known keys with a checked shape; new keys arrive by migration
-- (seeded below), never through the API:
--   billing.gst_rate_percent      number 0–100 (§2.2; added to platform invoices)
--   tenants.max_owned_per_user    integer 1–100 (provision_tenant)
--   email.sender_name             text 1–60 (default "From" name of platform emails)
--   support.email / support.phone null, or an email / phone number
--   ops.maintenance_banner        { enabled, message (≤ 300), level: info | warning | critical }
--
-- Error codes: 42501 not allowed · P0002 unknown setting · MZ011 invalid value

insert into platform.platform_settings (key, value, description) values
  ('email.sender_name', '"MakerZone"'::jsonb, 'The "From" name of platform emails (welcome, invitations, billing).'),
  ('support.email', 'null'::jsonb, 'Where businesses can write for help; shown in emails and the app.'),
  ('support.phone', 'null'::jsonb, 'Support phone number, if any.'),
  ('ops.maintenance_banner', '{"enabled": false, "message": "", "level": "info"}'::jsonb,
   'A banner on every page, for planned maintenance or incidents.')
on conflict (key) do nothing;

-- Checks a value for a known setting; raises MZ011 when it does not fit.
create or replace function app_private.check_setting_value(p_key text, p_value jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_ok boolean;
begin
  -- Nested CASE, not AND: SQL does not promise to check the type before the cast.
  v_ok := case p_key
    when 'billing.gst_rate_percent' then
      case when jsonb_typeof(p_value) = 'number'
           then (p_value #>> '{}')::numeric between 0 and 100 else false end
    when 'tenants.max_owned_per_user' then
      case when jsonb_typeof(p_value) = 'number'
           then (p_value #>> '{}')::numeric = trunc((p_value #>> '{}')::numeric)
                and (p_value #>> '{}')::numeric between 1 and 100
           else false end
    when 'email.sender_name' then
      jsonb_typeof(p_value) = 'string' and char_length(btrim(p_value #>> '{}')) between 1 and 60
      and (p_value #>> '{}') !~ '[<>"\r\n]'
    when 'support.email' then
      jsonb_typeof(p_value) = 'null'
      or (jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
    when 'support.phone' then
      jsonb_typeof(p_value) = 'null'
      or (jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~ '^\+?[0-9 ]{7,20}$')
    when 'ops.maintenance_banner' then
      case when jsonb_typeof(p_value) = 'object'
                and jsonb_typeof(p_value -> 'enabled') = 'boolean'
                and jsonb_typeof(p_value -> 'message') = 'string'
           then (select count(*) from jsonb_object_keys(p_value) k where k not in ('enabled', 'message', 'level')) = 0
                and char_length(p_value ->> 'message') <= 300
                and coalesce(p_value ->> 'level', '') in ('info', 'warning', 'critical')
                and (not (p_value ->> 'enabled')::boolean or char_length(btrim(p_value ->> 'message')) > 0)
           else false end
    else null
  end;
  if v_ok is null then
    raise exception 'unknown setting %', p_key using errcode = 'P0002';
  end if;
  if not v_ok then
    raise exception 'that is not a valid value for %', p_key using errcode = 'MZ011';
  end if;
end;
$$;

revoke all on function app_private.check_setting_value(text, jsonb) from public;

create or replace function public.admin_list_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'key', s.key, 'value', s.value, 'description', s.description,
      'updated_at', s.updated_at, 'updated_by_email', u.email::text) order by s.key)
    from platform.platform_settings s
    left join auth.users u on u.id = s.updated_by
  ), '[]'::jsonb);
end;
$$;

create or replace function public.admin_set_setting(p_key text, p_value jsonb, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_super_admin();
  v_reason text := app_private.require_reason(p_reason);
  v_before jsonb;
begin
  select value into v_before from platform.platform_settings where key = p_key for update;
  if not found then
    raise exception 'unknown setting %', p_key using errcode = 'P0002';
  end if;
  perform app_private.check_setting_value(p_key, coalesce(p_value, 'null'::jsonb));
  if v_before = coalesce(p_value, 'null'::jsonb) then
    return; -- unchanged
  end if;

  update platform.platform_settings
     set value = coalesce(p_value, 'null'::jsonb), updated_by = v_admin
   where key = p_key;

  perform app_private.record_audit(null, 'platform_admin', v_admin, 'platform_setting.updated', 'platform_setting',
    p_key, jsonb_build_object('before', v_before, 'after', p_value, 'reason', v_reason));
end;
$$;

-- The maintenance banner, for every visitor (also signed out): null when off.
create or replace function public.platform_notice()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('message', value ->> 'message', 'level', value ->> 'level')
  from platform.platform_settings
  where key = 'ops.maintenance_banner'
    and (value ->> 'enabled')::boolean
    and char_length(btrim(value ->> 'message')) > 0
$$;

revoke all on function public.admin_list_settings() from public, anon;
revoke all on function public.admin_set_setting(text, jsonb, text) from public, anon;
revoke all on function public.platform_notice() from public;
grant execute on function public.admin_list_settings() to authenticated;
grant execute on function public.admin_set_setting(text, jsonb, text) to authenticated;
grant execute on function public.platform_notice() to anon, authenticated;
