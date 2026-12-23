-- Phase 10 · Task 10.3: template management (§8.F templates, §24.9).
--
--   Businesses: change the text of the emails their customers get
--     (app_private.editable_notification_templates), for a locale the
--     platform has, or go back to the default by removing theirs. The
--     dispatcher already prefers a business's own active template.
--     Not SMS or WhatsApp: those must match the templates registered with DLT
--     and Meta on MakerZone's account, so their text is the platform's.
--   Super Admins: change the platform's texts, register SMS and WhatsApp
--     templates (provider_template_id) and turn templates off, with a reason;
--     audited. Until now this was done in SQL (Task 10.1).
--   Both: a text may use only the variables its event has, those its
--     platform templates use (any channel), plus business_name and app_url,
--     which every message gets. Checked here, not by a constraint, so rows
--     written by migrations and tests stay as they are.

-- ── Rules ──────────────────────────────────────────────────────────────────
-- The {{variables}} a text uses, each once, sorted.
create or replace function app_private.template_placeholders(p_text text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(distinct m[1] order by m[1]), '{}')
  from regexp_matches(coalesce(p_text, ''), '\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}', 'g') as m
$$;

-- The variables an event's texts may use.
create or replace function app_private.template_variables(p_event_key text)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct v.name order by v.name), '{}')
  from (
    select unnest(app_private.template_placeholders(t.subject) || app_private.template_placeholders(t.body)) as name
    from public.notification_templates t
    where t.tenant_id is null and t.event_key = p_event_key
    union all
    select unnest(array['app_url', 'business_name'])
  ) v
$$;

-- The texts a business may change. Keep in step with CUSTOMER_TEMPLATES.
create or replace function app_private.editable_notification_templates()
returns table (event_key text, channel text)
language sql
immutable
set search_path = ''
as $$
  select * from (values ('appointment.reminder', 'email'), ('booking.received', 'email')) as e (event_key, channel)
$$;

-- Raises 22023 ("field: what is wrong") when a text can't be used.
create or replace function app_private.check_template_text(
  p_event_key text, p_channel text, p_subject text, p_body text
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_allowed text[] := app_private.template_variables(p_event_key);
  v_field   text;
  v_text    text;
  v_unknown text;
begin
  if p_subject is null or char_length(p_subject) not between 1 and 200 then
    raise exception 'subject: write a subject of at most 200 characters' using errcode = '22023';
  end if;
  if p_subject ~ '[\r\n]' then
    raise exception 'subject: keep the subject on one line' using errcode = '22023';
  end if;
  if p_body is null or char_length(p_body) not between 1 and 10000 then
    raise exception 'body: write a message of at most 10000 characters' using errcode = '22023';
  end if;
  if p_channel = 'whatsapp' then
    -- Meta's limits for a template body.
    if char_length(p_body) > 1024 then
      raise exception 'body: a WhatsApp message is at most 1024 characters' using errcode = '22023';
    end if;
    if p_body ~ '^\s*\{\{' or p_body ~ '\}\}\s*$' then
      raise exception 'body: a WhatsApp message can''t start or end with a variable' using errcode = '22023';
    end if;
  end if;

  foreach v_field in array array['subject', 'body'] loop
    v_text := case v_field when 'subject' then p_subject else p_body end;
    select p into v_unknown
    from unnest(app_private.template_placeholders(v_text)) as p
    where not (p = any (v_allowed))
    order by p
    limit 1;
    if v_unknown is not null then
      raise exception '%: {{%}} isn''t available in this message; use %', v_field, v_unknown,
        (select string_agg('{{' || a || '}}', ', ' order by a) from unnest(v_allowed) as a)
        using errcode = '22023';
    end if;
  end loop;
end;
$$;

revoke all on function app_private.template_placeholders(text) from public;
revoke all on function app_private.template_variables(text) from public;
revoke all on function app_private.editable_notification_templates() from public;
revoke all on function app_private.check_template_text(text, text, text, text) from public;

-- ── A business's own texts ─────────────────────────────────────────────────
-- [{ event_key, channel, locale, variables, default: { subject, body },
--    custom: { subject, body, updated_at } | null }] for each text the
-- business may change, in each locale the platform has.
create or replace function public.list_notification_templates(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.require_permission(p_tenant_id, 'notifications.template.view');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'event_key', p.event_key,
      'channel', p.channel,
      'locale', p.locale,
      'variables', to_jsonb(app_private.template_variables(p.event_key)),
      'default', jsonb_build_object('subject', p.subject, 'body', p.body),
      'custom', case when c.id is null then null
                     else jsonb_build_object('subject', c.subject, 'body', c.body, 'updated_at', c.updated_at) end
    ) order by p.event_key, p.channel, p.locale)
    from app_private.editable_notification_templates() e
    join public.notification_templates p
      on p.tenant_id is null and p.event_key = e.event_key and p.channel = e.channel
    left join public.notification_templates c
      on c.tenant_id = p_tenant_id and c.event_key = p.event_key and c.channel = p.channel and c.locale = p.locale
  ), '[]'::jsonb);
end;
$$;

-- Saves the business's text for a message (used instead of the default from
-- now on, also by messages already queued). Returns the template's id.
create or replace function public.save_notification_template(
  p_tenant_id uuid, p_event_key text, p_channel text, p_locale text, p_subject text, p_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_locale  text := coalesce(p_locale, 'en');
  v_subject text := btrim(p_subject);
  v_body    text := btrim(p_body);
  v_before  public.notification_templates;
  v_id      uuid;
begin
  perform app_private.require_permission(p_tenant_id, 'notifications.template.update');
  perform app_private.require_active_tenant(p_tenant_id);
  if not exists (
    select 1 from app_private.editable_notification_templates() e
    where e.event_key = p_event_key and e.channel = p_channel
  ) then
    raise exception 'event_key: this message''s text can''t be changed' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.notification_templates t
    where t.tenant_id is null and t.event_key = p_event_key and t.channel = p_channel and t.locale = v_locale
  ) then
    raise exception 'locale: this message has no % version', v_locale using errcode = '22023';
  end if;
  perform app_private.check_template_text(p_event_key, p_channel, v_subject, v_body);

  -- One change at a time per message.
  perform pg_advisory_xact_lock(hashtextextended(
    'notification_template:' || p_tenant_id::text || ':' || p_event_key || ':' || p_channel || ':' || v_locale, 0));
  select * into v_before from public.notification_templates
  where tenant_id = p_tenant_id and event_key = p_event_key and channel = p_channel and locale = v_locale;

  if v_before.id is null then
    insert into public.notification_templates (tenant_id, event_key, channel, locale, subject, body, updated_by)
    values (p_tenant_id, p_event_key, p_channel, v_locale, v_subject, v_body, v_user)
    returning id into v_id;
  elsif v_before.subject = v_subject and v_before.body = v_body and v_before.is_active then
    return v_before.id; -- unchanged
  else
    update public.notification_templates
       set subject = v_subject, body = v_body, is_active = true, updated_by = v_user
     where id = v_before.id;
    v_id := v_before.id;
  end if;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'notification_template.saved',
    'notification_template', v_id::text, jsonb_build_object(
      'event_key', p_event_key, 'channel', p_channel, 'locale', v_locale,
      'before', case when v_before.id is null then null
                     else jsonb_build_object('subject', v_before.subject, 'body', v_before.body) end,
      'after', jsonb_build_object('subject', v_subject, 'body', v_body)));
  return v_id;
end;
$$;

-- Goes back to the default text. Returns whether the business had its own.
create or replace function public.reset_notification_template(
  p_tenant_id uuid, p_event_key text, p_channel text, p_locale text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.notification_templates;
begin
  perform app_private.require_permission(p_tenant_id, 'notifications.template.update');
  perform app_private.require_active_tenant(p_tenant_id);
  delete from public.notification_templates
  where tenant_id = p_tenant_id and event_key = p_event_key and channel = p_channel
    and locale = coalesce(p_locale, 'en')
  returning * into v_before;
  if v_before.id is null then
    return false;
  end if;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'notification_template.reset',
    'notification_template', v_before.id::text, jsonb_build_object(
      'event_key', v_before.event_key, 'channel', v_before.channel, 'locale', v_before.locale,
      'before', jsonb_build_object('subject', v_before.subject, 'body', v_before.body)));
  return true;
end;
$$;

-- ── The platform's texts (Super Admin portal) ──────────────────────────────
-- [{ id, event_key, channel, locale, subject, body, provider_template_id,
--    is_active, variables, overrides, updated_at, updated_by_email }]; any
-- platform admin. overrides: how many businesses use their own text.
create or replace function public.admin_list_notification_templates()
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
      'id', t.id,
      'event_key', t.event_key,
      'channel', t.channel,
      'locale', t.locale,
      'subject', t.subject,
      'body', t.body,
      'provider_template_id', t.provider_template_id,
      'is_active', t.is_active,
      'variables', to_jsonb(app_private.template_variables(t.event_key)),
      'overrides', (select count(*) from public.notification_templates o
                    where o.tenant_id is not null and o.event_key = t.event_key and o.channel = t.channel
                      and o.locale = t.locale),
      'updated_at', t.updated_at,
      'updated_by_email', u.email::text
    ) order by t.event_key, t.channel, t.locale)
    from public.notification_templates t
    left join auth.users u on u.id = t.updated_by
    where t.tenant_id is null
  ), '[]'::jsonb);
end;
$$;

-- Changes a platform template: its text, its registration with the provider
-- (SMS, WhatsApp) and whether it is used. Super Admins, with a reason.
-- Reminders follow a registration or a template turned on or off
-- (reminders_follow_templates).
create or replace function public.admin_save_notification_template(
  p_template_id uuid, p_subject text, p_body text, p_provider_template_id text, p_is_active boolean,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin    uuid := app_private.require_super_admin();
  v_reason   text := app_private.require_reason(p_reason);
  v_subject  text := btrim(p_subject);
  v_body     text := btrim(p_body);
  v_provider text := nullif(btrim(p_provider_template_id), '');
  v_before   public.notification_templates;
begin
  select * into v_before from public.notification_templates
  where id = p_template_id and tenant_id is null
  for update;
  if not found then
    raise exception 'template not found' using errcode = 'P0002';
  end if;
  perform app_private.check_template_text(v_before.event_key, v_before.channel, v_subject, v_body);
  if v_provider is not null and v_before.channel not in ('sms', 'whatsapp') then
    raise exception 'provider_template_id: only SMS and WhatsApp templates are registered' using errcode = '22023';
  end if;
  if v_provider is not null
     and (char_length(v_provider) > 512 or v_provider !~ '^[A-Za-z0-9_.:-]+$') then
    raise exception 'provider_template_id: use letters, digits and _ . : - (at most 512)' using errcode = '22023';
  end if;
  if p_is_active is null then
    raise exception 'is_active: say true or false' using errcode = '22023';
  end if;
  if v_before.subject = v_subject and v_before.body = v_body
     and v_before.provider_template_id is not distinct from v_provider and v_before.is_active = p_is_active then
    return; -- unchanged
  end if;

  update public.notification_templates
     set subject = v_subject, body = v_body, provider_template_id = v_provider, is_active = p_is_active,
         updated_by = v_admin
   where id = p_template_id;

  perform app_private.record_audit(null, 'platform_admin', v_admin, 'notification_template.updated',
    'notification_template', p_template_id::text, jsonb_build_object(
      'event_key', v_before.event_key, 'channel', v_before.channel, 'locale', v_before.locale,
      'before', jsonb_build_object('subject', v_before.subject, 'body', v_before.body,
                                   'provider_template_id', v_before.provider_template_id,
                                   'is_active', v_before.is_active),
      'after', jsonb_build_object('subject', v_subject, 'body', v_body, 'provider_template_id', v_provider,
                                  'is_active', p_is_active),
      'reason', v_reason));
end;
$$;

revoke all on function public.list_notification_templates(uuid) from public, anon;
revoke all on function public.save_notification_template(uuid, text, text, text, text, text) from public, anon;
revoke all on function public.reset_notification_template(uuid, text, text, text) from public, anon;
revoke all on function public.admin_list_notification_templates() from public, anon;
revoke all on function public.admin_save_notification_template(uuid, text, text, text, boolean, text) from public, anon;
grant execute on function public.list_notification_templates(uuid) to authenticated;
grant execute on function public.save_notification_template(uuid, text, text, text, text, text) to authenticated;
grant execute on function public.reset_notification_template(uuid, text, text, text) to authenticated;
grant execute on function public.admin_list_notification_templates() to authenticated;
grant execute on function public.admin_save_notification_template(uuid, text, text, text, boolean, text) to authenticated;
