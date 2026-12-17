-- Phase 9 · Task 9.7: usage alerts (§8.B).
--
--   usage_alerts                 a business reached the warning level (soft limit) or
--                                the hard limit of a metric: when, at what usage, and
--                                whether its owners were told
--   check_usage_alerts()         the hourly job (service role): raises an alert for each
--                                level reached, resolves those no longer reached, and
--                                tells the owners, in the app and by email
--
-- The limits themselves were already enforced where things are added (6.13,
-- 7.12), and a downgrade below what the business uses is refused (9.4). The
-- workspace banner reads the same usage live from the access snapshot; these
-- rows only decide when to send a message, and keep the history.
--
--   Levels         warning: usage ≥ soft limit; at_limit: usage ≥ hard limit. The
--                  strictest limit across the entitlements, as the guard applies it.
--                  A limit of 0 (a feature the plan doesn't include) never alerts.
--   Not alerted    users, branches and active modules: the owner adds them one
--                  at a time, and the page that adds them says when the plan is
--                  full (same list as UNALERTED_METRICS in access.ts).
--   Periods        gauges: 'all'; monthly metrics: the business's month, so a
--                  new month resolves last month's alerts.
--   Who            active businesses whose subscription lets them add things
--                  (trialing, active, past due, grace).
--   Messages       one per alert, the highest level reached, and at most one a
--                  week per metric and level: usage going down and up again
--                  raises a new alert but no new message within 7 days.

-- ── public.usage_alerts ────────────────────────────────────────────────────
create table public.usage_alerts (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id) on delete restrict,
  metric_key   text not null references platform.usage_metrics (key) on delete restrict,
  level        text not null,
  -- 'all' for gauges; 'YYYY-MM' (the business's month) for monthly metrics.
  period       text not null,
  -- Usage when raised, and the limit it reached.
  used         bigint not null,
  threshold    bigint not null,
  triggered_at timestamptz not null default now(),
  -- The owners were sent a message about it.
  notified     boolean not null default false,
  -- No longer reached (usage went down, the limit went up, or a new month).
  resolved_at  timestamptz,

  constraint usage_alerts_tenant_id_id_key unique (tenant_id, id),
  constraint usage_alerts_level_check check (level in ('warning', 'at_limit')),
  constraint usage_alerts_period_format check (period = 'all' or period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  constraint usage_alerts_threshold_positive check (threshold > 0),
  constraint usage_alerts_used_reached check (used >= threshold),
  constraint usage_alerts_resolved_order check (resolved_at is null or resolved_at >= triggered_at)
);

-- One open alert per metric, level and period.
create unique index usage_alerts_open_key
  on public.usage_alerts (tenant_id, metric_key, level, period) where resolved_at is null;
create index usage_alerts_tenant_triggered_idx
  on public.usage_alerts (tenant_id, triggered_at desc);

comment on table public.usage_alerts is
  'A business reached the warning level or hard limit of a usage metric (§8.B). Raised and resolved by check_usage_alerts().';

alter table public.usage_alerts enable row level security;

grant select on public.usage_alerts to authenticated;
grant select, insert, update, delete on public.usage_alerts to service_role;

create policy usage_alerts_select_permitted on public.usage_alerts
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.subscription.view')));

-- ── Wording ────────────────────────────────────────────────────────────────
-- An amount in a metric's unit: "1,250", "820 MB", "₹4,000".
create or replace function app_private.format_usage(p_unit text, p_value bigint)
returns text
language sql
stable
set search_path = ''
as $$
  select case p_unit
    when 'bytes' then app_private.format_bytes(p_value)
    when 'inr' then app_private.format_inr(p_value)
    else to_char(p_value, 'FM99,99,99,99,99,99,990')
  end
$$;

-- A limit as people read it, like describeLimit in access.ts: "1,000
-- customers", "1 GB of file storage", "500 appointments per month".
create or replace function app_private.describe_limit(p_metric text, p_value bigint)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when um.unit in ('bytes', 'inr')
              then app_private.format_usage(um.unit, p_value) || ' of ' || lower(um.name)
              else app_private.format_usage(um.unit, p_value) || ' ' || lower(um.name) end
  from platform.usage_metrics um
  where um.key = p_metric
$$;

revoke all on function app_private.format_usage(text, bigint) from public;
revoke all on function app_private.describe_limit(text, bigint) from public;

-- ── What a business has reached now ────────────────────────────────────────
create or replace function app_private.usage_levels_reached(p_tenant_id uuid)
returns table (metric_key text, level text, period text, used bigint, threshold bigint, hard bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with usage as (
    select u.key as metric_key, u.value::bigint as used
    from jsonb_each_text(app_private.current_usage(p_tenant_id)) u
  ),
  limits as (
    select lim.key as metric_key,
           min((lim.value ->> 'soft')::bigint) as soft,
           min((lim.value ->> 'hard')::bigint) as hard
    from public.tenant_entitlements e
    cross join lateral jsonb_each(e.limits) lim
    where e.tenant_id = p_tenant_id
    group by lim.key
  )
  select l.metric_key, lv.level,
         case when um.type = 'period' then app_private.usage_period(p_tenant_id) else 'all' end,
         u.used, lv.threshold, l.hard
  from limits l
  join usage u on u.metric_key = l.metric_key
  join platform.usage_metrics um on um.key = l.metric_key
  cross join lateral (values ('warning', l.soft), ('at_limit', l.hard)) lv (level, threshold)
  where l.metric_key not in ('users', 'branches', 'active_modules')
    and lv.threshold > 0
    and u.used >= lv.threshold
$$;

revoke all on function app_private.usage_levels_reached(uuid) from public;

-- ── check_usage_alerts ─────────────────────────────────────────────────────
-- The hourly job. Returns { checked, raised, resolved, notified }.
create or replace function public.check_usage_alerts()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business record;
  v_alert    record;
  v_new      uuid[];
  v_raised   integer;
  v_resolved integer;
  v_tz       text;
  v_checked  integer := 0;
  v_raised_t   integer := 0;
  v_resolved_t integer := 0;
  v_notified   integer := 0;
begin
  for v_business in
    select t.id, p.name as plan_name
    from public.tenants t
    join public.subscriptions s on s.tenant_id = t.id
     and s.status in ('trialing', 'active', 'past_due', 'grace')
    join platform.plans p on p.id = s.plan_id
    where t.status = 'active'
      and exists (select 1 from public.tenant_entitlements e
                  where e.tenant_id = t.id and e.limits <> '{}'::jsonb)
    order by t.id
  loop
    v_checked := v_checked + 1;

    -- Resolve what is no longer reached, raise what newly is. Both see the
    -- same snapshot; the keys they touch never overlap.
    with reached as materialized (
      select * from app_private.usage_levels_reached(v_business.id)
    ),
    resolved as (
      update public.usage_alerts a set resolved_at = now()
      where a.tenant_id = v_business.id and a.resolved_at is null
        and not exists (select 1 from reached r
                        where r.metric_key = a.metric_key and r.level = a.level and r.period = a.period)
      returning a.id
    ),
    raised as (
      insert into public.usage_alerts (tenant_id, metric_key, level, period, used, threshold)
      select v_business.id, r.metric_key, r.level, r.period, r.used, r.threshold
      from reached r
      where not exists (select 1 from public.usage_alerts a
                        where a.tenant_id = v_business.id and a.resolved_at is null
                          and a.metric_key = r.metric_key and a.level = r.level and a.period = r.period)
      -- A run at the same time raised it first.
      on conflict do nothing
      returning id
    )
    select (select count(*) from resolved), (select count(*) from raised),
           (select coalesce(array_agg(id), '{}') from raised)
    into v_resolved, v_raised, v_new;

    v_resolved_t := v_resolved_t + v_resolved;
    v_raised_t := v_raised_t + v_raised;
    continue when v_raised = 0;

    v_tz := coalesce((select ts.timezone from public.tenant_settings ts where ts.tenant_id = v_business.id),
                     'Asia/Kolkata');
    for v_alert in
      select a.id, a.metric_key, a.level, a.used, a.threshold, um.type, um.unit,
             (select min((lim.value ->> 'hard')::bigint)
              from public.tenant_entitlements e
              cross join lateral jsonb_each(e.limits) lim
              where e.tenant_id = a.tenant_id and lim.key = a.metric_key) as hard
      from public.usage_alerts a
      join platform.usage_metrics um on um.key = a.metric_key
      where a.id = any (v_new)
        -- The highest level reached now.
        and not (a.level = 'warning' and exists (
          select 1 from public.usage_alerts b
          where b.id = any (v_new) and b.metric_key = a.metric_key and b.level = 'at_limit'))
        -- At most one message a week per metric and level.
        and not exists (
          select 1 from public.usage_alerts p
          where p.tenant_id = a.tenant_id and p.metric_key = a.metric_key and p.level = a.level
            and p.period = a.period and p.notified and p.triggered_at > now() - interval '7 days')
      order by a.metric_key
    loop
      perform app_private.notify_owners(v_business.id, 'usage.' || v_alert.level,
        jsonb_build_object(
          'plan_name', v_business.plan_name,
          'limit', app_private.describe_limit(v_alert.metric_key, coalesce(v_alert.hard, v_alert.threshold)),
          'used', app_private.format_usage(v_alert.unit, v_alert.used)
                  || case when v_alert.type = 'period' then ' this month' else '' end,
          'until', case when v_alert.type = 'period'
                        then 'until ' || to_char(date_trunc('month', now() at time zone v_tz) + interval '1 month',
                                                 'FMDD FMMonth')
                             || ', unless you upgrade your plan'
                        else 'until you upgrade your plan' end),
        'usage:' || v_alert.id);
      update public.usage_alerts set notified = true where id = v_alert.id;
      v_notified := v_notified + 1;
    end loop;
  end loop;

  return jsonb_build_object('checked', v_checked, 'raised', v_raised_t, 'resolved', v_resolved_t,
                            'notified', v_notified);
end;
$$;

revoke all on function public.check_usage_alerts() from public, anon, authenticated;
grant execute on function public.check_usage_alerts() to service_role;

-- ── Templates (in the app and by email) ────────────────────────────────────
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('usage.warning', 'in_app', 'en', 'Close to your plan''s limit of {{limit}}',
   '{{business_name}} has used {{used}}. Upgrade your plan to keep adding more.'),
  ('usage.warning', 'email', 'en', '{{business_name}} is close to its MakerZone plan limit',
   E'Hi,\n\nThe {{plan_name}} plan of {{business_name}} allows {{limit}}, and it has used {{used}}.\n\nOnce it reaches the limit, no more can be added until you upgrade. Compare plans and upgrade here: {{app_url}}/settings/subscription\n\nThe MakerZone team'),
  ('usage.at_limit', 'in_app', 'en', 'You''ve reached your plan''s limit of {{limit}}',
   'No more can be added {{until}}.'),
  ('usage.at_limit', 'email', 'en', '{{business_name}} has reached its MakerZone plan limit',
   E'Hi,\n\nThe {{plan_name}} plan of {{business_name}} allows {{limit}}, and it has used {{used}}. No more can be added {{until}}.\n\nCompare plans and upgrade here: {{app_url}}/settings/subscription\n\nThe MakerZone team');
