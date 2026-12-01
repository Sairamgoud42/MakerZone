-- Phase 4 · Task 4.11: audit log viewer across businesses (FR-SA-13), read-only.
--
--   admin_list_audit_logs(filters…, limit, cursor)   newest first, keyset pages
--
-- Platform admins with MFA (both roles). Filters: business (address), actor
-- email (contains), action (exact, or a prefix ending in "."), date range,
-- scope ('platform' = no business · 'business'), and whether to include
-- "*.viewed" rows (hidden by default: they would drown everything else).
-- Each search is itself audited as audit_log.viewed with its filters (§13.4
-- rule 8). audit.logs stays append-only; sensitive keys were redacted on write.
--
-- Error codes: 42501 not allowed · P0002 unknown business · MZ011 bad filter / cursor

-- Browsing across businesses: by time, by actor, by action.
create index if not exists logs_occurred_idx on audit.logs (occurred_at desc, id desc);
create index if not exists logs_actor_occurred_idx on audit.logs (actor_id, occurred_at desc) where actor_id is not null;
create index if not exists logs_action_idx on audit.logs (action text_pattern_ops);

create or replace function public.admin_list_audit_logs(
  p_business       text default null,
  p_actor_email    text default null,
  p_action         text default null,
  p_from           timestamptz default null,
  p_to             timestamptz default null,
  p_scope          text default null,
  p_include_views  boolean default false,
  p_limit          integer default 50,
  p_cursor         text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin      uuid := (select auth.uid());
  v_limit      integer := greatest(1, least(coalesce(p_limit, 50), 200));
  v_tenant     uuid;
  v_actor      text := nullif(lower(btrim(p_actor_email)), '');
  v_action     text := nullif(lower(btrim(p_action)), '');
  v_after_time timestamptz;
  v_after_id   uuid;
  v_rows       jsonb;
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  if p_scope is not null and p_scope not in ('platform', 'business') then
    raise exception 'scope must be platform or business' using errcode = 'MZ011';
  end if;
  if p_from is not null and p_to is not null and p_from > p_to then
    raise exception 'the start date is after the end date' using errcode = 'MZ011';
  end if;
  if nullif(btrim(p_business), '') is not null then
    select id into v_tenant from public.tenants where slug = lower(btrim(p_business));
    if v_tenant is null then
      raise exception 'no business with the address %', btrim(p_business) using errcode = 'P0002';
    end if;
  end if;
  if p_cursor is not null then
    begin
      v_after_time := split_part(p_cursor, '|', 1)::timestamptz;
      v_after_id := split_part(p_cursor, '|', 2)::uuid;
    exception when others then
      raise exception 'invalid cursor' using errcode = 'MZ011';
    end;
  end if;

  select coalesce(jsonb_agg(r order by r.occurred_at desc, r.id desc), '[]'::jsonb) into v_rows
  from (
    select l.id, l.occurred_at, l.tenant_id, t.slug::text as tenant_slug, t.display_name as tenant_name,
           l.actor_type, l.actor_id, u.email::text as actor_email,
           l.action, l.entity_type, l.entity_id, l.changes,
           host(l.ip) as ip, l.user_agent, l.request_id
    from audit.logs l
    left join public.tenants t on t.id = l.tenant_id
    left join auth.users u on u.id = l.actor_id
    where (v_tenant is null or l.tenant_id = v_tenant)
      and (p_scope is null
           or (p_scope = 'platform' and l.tenant_id is null)
           or (p_scope = 'business' and l.tenant_id is not null))
      and (v_actor is null or lower(u.email::text) like '%' || v_actor || '%')
      and (v_action is null
           or (right(v_action, 1) = '.' and l.action like v_action || '%')
           or (right(v_action, 1) <> '.' and l.action = v_action))
      and (p_from is null or l.occurred_at >= p_from)
      and (p_to is null or l.occurred_at < p_to)
      and (coalesce(p_include_views, false) or l.action not like '%.viewed')
      and (p_cursor is null or (l.occurred_at, l.id) < (v_after_time, v_after_id))
    order by l.occurred_at desc, l.id desc
    limit v_limit + 1
  ) r;

  -- Looking at the trail is recorded too (after the query, so it is not in this page).
  perform app_private.record_audit(v_tenant, 'platform_admin', v_admin, 'audit_log.viewed', 'audit_log', null,
    jsonb_strip_nulls(jsonb_build_object('business', p_business, 'actor_email', v_actor, 'action', v_action,
                                         'from', p_from, 'to', p_to, 'scope', p_scope,
                                         'include_views', p_include_views, 'cursor', p_cursor)));

  return jsonb_build_object(
    'data', (select coalesce(jsonb_agg(e order by o), '[]'::jsonb)
             from jsonb_array_elements(v_rows) with ordinality x (e, o) where o <= v_limit),
    'next_cursor', case when jsonb_array_length(v_rows) > v_limit
                        then (v_rows -> (v_limit - 1) ->> 'occurred_at') || '|' || (v_rows -> (v_limit - 1) ->> 'id')
                   end
  );
end;
$$;

revoke all on function public.admin_list_audit_logs(text, text, text, timestamptz, timestamptz, text, boolean, integer, text) from public, anon;
grant execute on function public.admin_list_audit_logs(text, text, text, timestamptz, timestamptz, text, boolean, integer, text) to authenticated;
