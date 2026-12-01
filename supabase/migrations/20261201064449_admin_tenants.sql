-- Phase 4 · Task 4.3: Super Admin business management (FR-SA-02).
--
--   admin_list_tenants   search + status filter, newest first, keyset (cursor) pages
--   admin_get_tenant     one business in detail; every view is audited (§13.4 rule 8)
--   admin_set_tenant_status  suspend / reactivate / close, with a reason, audited,
--                        the owner is emailed
--
-- Platform admins with MFA only (is_platform_admin requires aal2). Viewing:
-- any platform admin. Changing status: Super Admin only.
--
-- Error codes: 42501 not allowed · P0002 not found · MZ008 already in that
-- status · MZ011 invalid request (reason missing, unknown status, bad cursor)

-- ── admin_list_tenants ─────────────────────────────────────────────────────
-- p_cursor: the next_cursor of the previous page ("<created_at>|<id>").
create or replace function public.admin_list_tenants(
  p_search text default null,
  p_status text default null,
  p_limit  integer default 25,
  p_cursor text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit      integer := greatest(1, least(coalesce(p_limit, 25), 100));
  v_search     text := nullif(btrim(p_search), '');
  v_after_time timestamptz;
  v_after_id   uuid;
  v_rows       jsonb;
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('active', 'suspended', 'closed') then
    raise exception 'unknown status %', p_status using errcode = 'MZ011';
  end if;
  if p_cursor is not null then
    begin
      v_after_time := split_part(p_cursor, '|', 1)::timestamptz;
      v_after_id := split_part(p_cursor, '|', 2)::uuid;
    exception when others then
      raise exception 'invalid cursor' using errcode = 'MZ011';
    end;
  end if;

  select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.created_at desc, r.id desc), '[]'::jsonb)
    into v_rows
  from (
    select t.id, t.slug::text as slug, t.display_name, t.legal_name, t.business_type, t.status,
           t.created_at, u.email::text as owner_email,
           p.key as plan_key, s.status as subscription_status, s.trial_ends_at,
           (select count(*) from public.tenant_users tu
            where tu.tenant_id = t.id and tu.status = 'active') as member_count
    from public.tenants t
    left join auth.users u on u.id = t.owner_user_id
    left join lateral (
      select sub.plan_id, sub.status, sub.trial_ends_at from public.subscriptions sub
      where sub.tenant_id = t.id
      order by sub.status in ('expired', 'closed'), sub.created_at desc
      limit 1
    ) s on true
    left join platform.plans p on p.id = s.plan_id
    where (p_status is null or t.status = p_status)
      and (v_search is null
           or t.slug::text ilike '%' || v_search || '%'
           or t.display_name ilike '%' || v_search || '%'
           or t.legal_name ilike '%' || v_search || '%'
           or u.email::text ilike '%' || v_search || '%')
      and (p_cursor is null or (t.created_at, t.id) < (v_after_time, v_after_id))
    order by t.created_at desc, t.id desc
    limit v_limit + 1
  ) r;

  return jsonb_build_object(
    'data', (select coalesce(jsonb_agg(e order by o), '[]'::jsonb)
             from jsonb_array_elements(v_rows) with ordinality x (e, o) where o <= v_limit),
    'next_cursor', case when jsonb_array_length(v_rows) > v_limit
                        then (v_rows -> (v_limit - 1) ->> 'created_at') || '|' || (v_rows -> (v_limit - 1) ->> 'id')
                   end
  );
end;
$$;

-- ── admin_get_tenant ───────────────────────────────────────────────────────
create or replace function public.admin_get_tenant(p_tenant_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := (select auth.uid());
  v_t     public.tenants%rowtype;
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  select * into v_t from public.tenants where id = p_tenant_id;
  if not found then
    raise exception 'business not found' using errcode = 'P0002';
  end if;

  perform app_private.record_audit(p_tenant_id, 'platform_admin', v_admin, 'tenant.viewed', 'tenant',
    p_tenant_id::text);

  return jsonb_build_object(
    'tenant', jsonb_build_object(
      'id', v_t.id, 'slug', v_t.slug::text, 'display_name', v_t.display_name, 'legal_name', v_t.legal_name,
      'business_type', v_t.business_type, 'status', v_t.status, 'status_changed_at', v_t.status_changed_at,
      'pan', v_t.pan, 'email', v_t.email::text, 'phone', v_t.phone, 'address', v_t.address,
      'created_at', v_t.created_at),
    'owner', (select jsonb_build_object('id', u.id, 'email', u.email::text, 'last_sign_in_at', u.last_sign_in_at)
              from auth.users u where u.id = v_t.owner_user_id),
    'settings', (select jsonb_build_object('timezone', s.timezone, 'currency', s.currency, 'locale', s.locale)
                 from public.tenant_settings s where s.tenant_id = p_tenant_id),
    'subscriptions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'plan_key', p.key, 'plan_name', p.name, 'status', s.status, 'billing_cycle', s.billing_cycle,
        'trial_ends_at', s.trial_ends_at, 'current_period_end', s.current_period_end,
        'cancel_at_period_end', s.cancel_at_period_end, 'created_at', s.created_at)
        order by s.created_at desc)
      from public.subscriptions s join platform.plans p on p.id = s.plan_id
      where s.tenant_id = p_tenant_id), '[]'::jsonb),
    'modules', coalesce((
      select jsonb_agg(jsonb_build_object(
        'module_key', e.module_key, 'source', e.source,
        'enabled', coalesce(m.is_enabled, false), 'valid_until', e.valid_until)
        order by e.module_key)
      from public.tenant_entitlements e
      left join public.tenant_modules m on m.tenant_id = e.tenant_id and m.module_key = e.module_key
      where e.tenant_id = p_tenant_id), '[]'::jsonb),
    'members', (select jsonb_build_object(
                  'active', count(*) filter (where status = 'active'),
                  'suspended', count(*) filter (where status = 'suspended'),
                  'pending_invitations', (select count(*) from public.invitations i
                                          where i.tenant_id = p_tenant_id and i.status = 'pending'))
                from public.tenant_users where tenant_id = p_tenant_id),
    'branches', (select jsonb_build_object('active', count(*) filter (where is_active), 'total', count(*))
                 from public.tenant_branches where tenant_id = p_tenant_id),
    'domains', coalesce((
      select jsonb_agg(jsonb_build_object('hostname', d.hostname::text, 'type', d.type, 'status', d.status,
                                          'is_primary', d.is_primary) order by d.is_primary desc, d.hostname)
      from public.tenant_domains d where d.tenant_id = p_tenant_id and d.status <> 'removed'), '[]'::jsonb),
    'usage', app_private.current_usage(p_tenant_id),
    -- What happened lately, the view just recorded excluded.
    'recent_activity', coalesce((
      select jsonb_agg(jsonb_build_object('action', l.action, 'actor_type', l.actor_type,
                                          'actor_email', u.email::text, 'occurred_at', l.occurred_at)
                       order by l.occurred_at desc)
      from (select * from audit.logs
            where tenant_id = p_tenant_id and action <> 'tenant.viewed'
            order by occurred_at desc limit 15) l
      left join auth.users u on u.id = l.actor_id), '[]'::jsonb)
  );
end;
$$;

-- ── admin_set_tenant_status ────────────────────────────────────────────────
create or replace function public.admin_set_tenant_status(p_tenant_id uuid, p_status text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_t      public.tenants%rowtype;
  v_event  text;
begin
  if not app_private.is_platform_admin(array['super_admin']) then
    raise exception 'Super Admins only' using errcode = '42501';
  end if;
  if p_status not in ('active', 'suspended', 'closed') then
    raise exception 'unknown status %', p_status using errcode = 'MZ011';
  end if;
  if char_length(v_reason) not between 3 and 500 then
    raise exception 'give a reason (3–500 characters)' using errcode = 'MZ011';
  end if;

  select * into v_t from public.tenants where id = p_tenant_id for update;
  if not found then
    raise exception 'business not found' using errcode = 'P0002';
  end if;
  if v_t.status = p_status then
    raise exception 'the business is already %', p_status using errcode = 'MZ008';
  end if;

  update public.tenants
     set status = p_status, status_changed_at = now(), updated_by = v_admin
   where id = p_tenant_id;

  v_event := case p_status when 'active' then 'tenant.reactivated'
                           when 'suspended' then 'tenant.suspended'
                           else 'tenant.closed' end;
  perform app_private.record_audit(p_tenant_id, 'platform_admin', v_admin, v_event, 'tenant', p_tenant_id::text,
    jsonb_build_object('before', jsonb_build_object('status', v_t.status),
                       'after', jsonb_build_object('status', p_status),
                       'reason', v_reason));

  -- Tell the owner (suspension and reactivation; closing has its own workflow later).
  if p_status in ('active', 'suspended') then
    perform app_private.enqueue_notification(p_tenant_id, v_event, 'email', v_t.owner_user_id,
      p_payload => jsonb_build_object('business_name', v_t.display_name, 'reason', v_reason));
  end if;
end;
$$;

revoke all on function public.admin_list_tenants(text, text, integer, text) from public, anon;
revoke all on function public.admin_get_tenant(uuid) from public, anon;
revoke all on function public.admin_set_tenant_status(uuid, text, text) from public, anon;
grant execute on function public.admin_list_tenants(text, text, integer, text) to authenticated;
grant execute on function public.admin_get_tenant(uuid) to authenticated;
grant execute on function public.admin_set_tenant_status(uuid, text, text) to authenticated;

-- ── Owner emails ───────────────────────────────────────────────────────────
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('tenant.suspended', 'email', 'en',
   '{{business_name}} has been suspended on MakerZone',
   E'Hi,\n\nYour business {{business_name}} has been suspended on MakerZone. You and your team cannot use the workspace until it is reactivated. Your data is kept safe.\n\nReason: {{reason}}\n\nIf you think this is a mistake, reply to this email.\n\nThe MakerZone team'),
  ('tenant.reactivated', 'email', 'en',
   '{{business_name}} is active again',
   E'Hi,\n\nGood news: your business {{business_name}} is active again on MakerZone. You and your team can sign in as usual.\n\nOpen your workspace: {{app_url}}\n\nThe MakerZone team');
