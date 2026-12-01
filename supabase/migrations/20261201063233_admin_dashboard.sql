-- Phase 4 · Task 4.2: Super Admin dashboard (FR-SA-01, MVP basic).
--
-- One call returns every number on the dashboard. Platform admins with MFA
-- only (is_platform_admin requires aal2); everyone else gets 42501.
--
--   businesses     by status (closed excluded from the total)
--   subscriptions  live ones by status; trials ending in the next 7 days
--   revenue        MRR from paying subscriptions (active, past_due, grace) at the
--                  plan's current price (yearly / 12); ARR = MRR × 12; INR, GST-exclusive
--   growth         sign-ups in 7 / 30 days, a 30-day daily series; churn = subscriptions
--                  that expired or closed in 30 days
--   health         overdue and dead notifications, pending and dead outbox events
--   recent         the latest 8 businesses
-- Failed payments (Razorpay, Phase 10) and open tickets (support, CR) are not
-- tracked yet and come back as null.

create or replace function public.admin_dashboard()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'generated_at', v_now,

    'businesses', (
      select jsonb_build_object(
        'total', count(*) filter (where status <> 'closed'),
        'active', count(*) filter (where status = 'active'),
        'suspended', count(*) filter (where status = 'suspended'),
        'closed', count(*) filter (where status = 'closed'))
      from public.tenants
    ),

    'subscriptions', (
      select jsonb_build_object(
        'trialing', count(*) filter (where status = 'trialing'),
        'active', count(*) filter (where status = 'active'),
        'past_due', count(*) filter (where status = 'past_due'),
        'grace', count(*) filter (where status = 'grace'),
        'read_only', count(*) filter (where status = 'read_only'),
        'suspended', count(*) filter (where status = 'suspended'),
        'trials_ending_7d', count(*) filter (
          where status = 'trialing' and trial_ends_at between v_now and v_now + interval '7 days'))
      from public.subscriptions
      where status not in ('expired', 'closed')
    ),

    'revenue', (
      select jsonb_build_object(
        'currency', 'INR',
        'mrr', coalesce(round(sum(case p.billing_cycle when 'yearly' then p.amount / 12 else p.amount end), 2), 0),
        'arr', coalesce(round(sum(case p.billing_cycle when 'yearly' then p.amount else p.amount * 12 end), 2), 0),
        'paying', count(*))
      from public.subscriptions s
      join lateral (
        select pp.amount, pp.billing_cycle
        from platform.plan_prices pp
        where pp.plan_id = s.plan_id and pp.billing_cycle = s.billing_cycle and pp.currency = 'INR'
          and pp.valid_from <= v_now and (pp.valid_to is null or pp.valid_to > v_now)
        order by pp.valid_from desc
        limit 1
      ) p on true
      where s.status in ('active', 'past_due', 'grace')
    ),

    'growth', jsonb_build_object(
      'signups_7d', (select count(*) from public.tenants where created_at > v_now - interval '7 days'),
      'signups_30d', (select count(*) from public.tenants where created_at > v_now - interval '30 days'),
      'churned_30d', (select count(*) from public.subscriptions
                      where status in ('expired', 'closed') and status_changed_at > v_now - interval '30 days'),
      -- One point per day (UTC), oldest first, zeros included.
      'signups_daily', (
        select jsonb_agg(jsonb_build_object('date', d.day::date, 'count', coalesce(c.n, 0)) order by d.day)
        from generate_series(date_trunc('day', v_now) - interval '29 days', date_trunc('day', v_now), interval '1 day') d (day)
        left join (
          select date_trunc('day', created_at) as day, count(*) as n
          from public.tenants
          where created_at >= date_trunc('day', v_now) - interval '29 days'
          group by 1
        ) c on c.day = d.day
      )
    ),

    'billing', jsonb_build_object('failed_payments_30d', null, 'open_tickets', null),

    'health', jsonb_build_object(
      'notifications_overdue', (select count(*) from public.notifications
                                where status = 'queued' and send_at < v_now - interval '5 minutes'),
      'notifications_dead_24h', (select count(*) from public.notifications
                                 where status = 'dead' and updated_at > v_now - interval '24 hours'),
      'outbox_pending', (select count(*) from public.outbox_events where status in ('pending', 'processing')),
      'outbox_dead', (select count(*) from public.outbox_events where status = 'dead')
    ),

    'recent_businesses', coalesce((
      select jsonb_agg(r order by r.created_at desc)
      from (
        select t.id, t.slug::text as slug, t.display_name, t.business_type, t.status, t.created_at,
               p.key as plan_key, s.status as subscription_status
        from public.tenants t
        left join lateral (
          select sub.plan_id, sub.status from public.subscriptions sub
          where sub.tenant_id = t.id
          order by sub.status in ('expired', 'closed'), sub.created_at desc
          limit 1
        ) s on true
        left join platform.plans p on p.id = s.plan_id
        order by t.created_at desc
        limit 8
      ) r
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_dashboard() from public, anon;
grant execute on function public.admin_dashboard() to authenticated;
