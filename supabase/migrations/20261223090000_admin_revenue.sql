-- Phase 9 · Task 9.9: Super Admin payments and revenue (FR-SA-01, FR-SA-08
-- payment history, FR-SA-09 revenue analytics).
--
--   app_private.subscription_amounts()   what each subscription is charged a month
--   admin_dashboard()                    MRR from those amounts; failed payments counted;
--                                        churn of paying businesses; revenue for Super Admins only
--   admin_revenue(months)                MRR, ARR, ARPU, churn, plan and cycle mix, and a
--                                        month-by-month series (Super Admins)
--   admin_list_payments(search, from, to, limit, cursor)
--                                        every subscription payment, newest first, with its
--                                        refunds and GST invoice, and totals (platform admins)
--
-- Definitions (INR, GST-exclusive unless said otherwise):
--   monthly amount   the subscription's items (plan and add-ons, as priced when the plan
--                    was assigned or paid for) × quantity; yearly cycles ÷ 12
--   paying           active, past due or in grace, with a monthly amount above 0
--                    (trials, complimentary and custom-priced plans at 0 are not)
--   MRR · ARR · ARPU the paying subscriptions' monthly amounts · MRR × 12 · MRR ÷ paying
--   churned          a subscription with a monthly amount above 0 that expired or closed
--   churn rate       churned in 30 days ÷ (paying now + churned in 30 days)
--   failed payments  renewals that failed or never came: moves to past due (Razorpay's
--                    subscription.pending, or the lifecycle job 2 days after the period)
--   months           India time. collected: payments (GST included) · refunded: refunds
--                    sent · revenue and GST: invoices less credit notes, by issue date ·
--                    new paying: a business's first payment · churned: as above
--
-- Support Admins see payments and refunds but not revenue (§15.3): admin_revenue
-- is for Super Admins, and admin_dashboard leaves its revenue out for the others.
--
-- Error codes: 42501 not allowed · MZ011 invalid request (dates, months, cursor)

-- ── app_private.subscription_amounts ───────────────────────────────────────
create or replace function app_private.subscription_amounts()
returns table (
  subscription_id   uuid,
  tenant_id         uuid,
  plan_id           uuid,
  billing_cycle     text,
  status            text,
  status_changed_at timestamptz,
  monthly           numeric
)
language sql
stable
set search_path = ''
as $$
  select s.id, s.tenant_id, s.plan_id, s.billing_cycle, s.status, s.status_changed_at,
         coalesce(sum(si.unit_amount * si.quantity), 0)
           / case s.billing_cycle when 'yearly' then 12 else 1 end
  from public.subscriptions s
  left join public.subscription_items si on si.subscription_id = s.id
  group by s.id
$$;

comment on function app_private.subscription_amounts() is
  'Every subscription with what it is charged a month, GST-exclusive (items × quantity; yearly ÷ 12).';
revoke all on function app_private.subscription_amounts() from public;

-- ── admin_dashboard ────────────────────────────────────────────────────────
-- As in Task 4.2, except: MRR from what subscriptions are charged (add-ons
-- included) rather than the plan's list price; churn counts paying
-- subscriptions only (not trials that ended); failed payments are counted;
-- revenue is null for Support Admins.
create or replace function public.admin_dashboard()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now     timestamptz := now();
  v_revenue boolean;
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  v_revenue := app_private.is_platform_admin(array['super_admin']);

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

    'revenue', case when v_revenue then (
      select jsonb_build_object(
        'currency', 'INR',
        'mrr', round(coalesce(sum(a.monthly), 0), 2),
        'arr', round(coalesce(sum(a.monthly), 0) * 12, 2),
        'paying', count(*))
      from app_private.subscription_amounts() a
      where a.status in ('active', 'past_due', 'grace') and a.monthly > 0
    ) end,

    'growth', jsonb_build_object(
      'signups_7d', (select count(*) from public.tenants where created_at > v_now - interval '7 days'),
      'signups_30d', (select count(*) from public.tenants where created_at > v_now - interval '30 days'),
      'churned_30d', (select count(*) from app_private.subscription_amounts() a
                      where a.status in ('expired', 'closed') and a.monthly > 0
                        and a.status_changed_at > v_now - interval '30 days'),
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

    'billing', jsonb_build_object(
      'failed_payments_30d', (select count(*) from public.subscription_events e
                              where e.event_type = 'status_changed' and e.to_status = 'past_due'
                                and e.created_at > v_now - interval '30 days'),
      'open_tickets', null),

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

-- ── admin_revenue ──────────────────────────────────────────────────────────
create or replace function public.admin_revenue(p_months integer default 12)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now    timestamptz := now();
  v_tz     constant text := 'Asia/Kolkata';
  v_months integer := coalesce(p_months, 12);
  v_this   date;
  v_first  date;
begin
  if not app_private.is_platform_admin(array['super_admin']) then
    raise exception 'Super Admins only' using errcode = '42501';
  end if;
  if v_months < 1 or v_months > 36 then
    raise exception 'months must be between 1 and 36' using errcode = 'MZ011';
  end if;
  v_this := date_trunc('month', v_now at time zone v_tz)::date;
  v_first := (v_this - make_interval(months => v_months - 1))::date;

  return (
    with amounts as (select * from app_private.subscription_amounts()),
    paying as (
      select * from amounts where status in ('active', 'past_due', 'grace') and monthly > 0
    ),
    churned as (
      select * from amounts where status in ('expired', 'closed') and monthly > 0
    ),
    totals as (
      select coalesce(sum(p.monthly), 0) as mrr, count(*) as paying,
             (select count(*) from churned c where c.status_changed_at > v_now - interval '30 days') as churned,
             (select coalesce(sum(c.monthly), 0) from churned c
              where c.status_changed_at > v_now - interval '30 days') as lost
      from paying p
    )
    select jsonb_build_object(
      'generated_at', v_now,
      'currency', 'INR',
      'mrr', round(t.mrr, 2),
      'arr', round(t.mrr * 12, 2),
      'paying', t.paying,
      'arpu', case when t.paying > 0 then round(t.mrr / t.paying, 2) end,
      'churn', jsonb_build_object(
        'churned_30d', t.churned,
        'lost_mrr_30d', round(t.lost, 2),
        'rate_30d', case when t.paying + t.churned > 0
                         then round(t.churned::numeric / (t.paying + t.churned), 4) end),
      'failed_payments_30d', (select count(*) from public.subscription_events e
                              where e.event_type = 'status_changed' and e.to_status = 'past_due'
                                and e.created_at > v_now - interval '30 days'),
      -- What each plan brings in, the biggest first.
      'plans', coalesce((
        select jsonb_agg(jsonb_build_object('key', pl.key, 'name', pl.name, 'paying', x.n,
                                            'mrr', round(x.mrr, 2))
                         order by x.mrr desc, pl.sort, pl.key)
        from (select p.plan_id, count(*) as n, sum(p.monthly) as mrr from paying p group by p.plan_id) x
        join platform.plans pl on pl.id = x.plan_id), '[]'::jsonb),
      'cycles', (
        select jsonb_build_object(
          'monthly', jsonb_build_object(
            'paying', count(*) filter (where p.billing_cycle = 'monthly'),
            'mrr', round(coalesce(sum(p.monthly) filter (where p.billing_cycle = 'monthly'), 0), 2)),
          'yearly', jsonb_build_object(
            'paying', count(*) filter (where p.billing_cycle = 'yearly'),
            'mrr', round(coalesce(sum(p.monthly) filter (where p.billing_cycle = 'yearly'), 0), 2)))
        from paying p),
      -- Oldest first, every month included.
      'months', (
        select jsonb_agg(jsonb_build_object(
                 'month', to_char(m.month, 'YYYY-MM'),
                 'payments', coalesce(pay.n, 0),
                 'collected', coalesce(pay.amount, 0),
                 'refunded', coalesce(ref.amount, 0),
                 'revenue', coalesce(inv.revenue, 0),
                 'gst', coalesce(inv.gst, 0),
                 'new_paying', coalesce(nw.n, 0),
                 'churned', coalesce(ch.n, 0))
               order by m.month)
        from (select g::date as month
              from generate_series(v_first::timestamp, v_this::timestamp, interval '1 month') g) m
        left join (
          select date_trunc('month', sp.paid_at at time zone v_tz)::date as month,
                 count(*) as n, sum(sp.amount) as amount
          from public.subscription_payments sp
          where sp.paid_at >= v_first::timestamp at time zone v_tz
          group by 1
        ) pay on pay.month = m.month
        left join (
          select date_trunc('month', sr.processed_at at time zone v_tz)::date as month, sum(sr.amount) as amount
          from public.subscription_refunds sr
          where sr.status = 'processed' and sr.processed_at >= v_first::timestamp at time zone v_tz
          group by 1
        ) ref on ref.month = m.month
        left join (
          select date_trunc('month', si.issue_date::timestamp)::date as month,
                 sum(case si.kind when 'invoice' then si.subtotal else -si.subtotal end) as revenue,
                 sum(case si.kind when 'invoice' then si.tax_total else -si.tax_total end) as gst
          from public.subscription_invoices si
          where si.issue_date >= v_first
          group by 1
        ) inv on inv.month = m.month
        left join (
          select date_trunc('month', f.first_paid at time zone v_tz)::date as month, count(*) as n
          from (select sp.tenant_id, min(sp.paid_at) as first_paid
                from public.subscription_payments sp where sp.amount > 0
                group by sp.tenant_id) f
          group by 1
        ) nw on nw.month = m.month
        left join (
          select date_trunc('month', c.status_changed_at at time zone v_tz)::date as month, count(*) as n
          from churned c
          group by 1
        ) ch on ch.month = m.month)
    )
    from totals t
  );
end;
$$;

-- ── admin_list_payments ────────────────────────────────────────────────────
-- p_from / p_to: India dates, both included. p_search: the business's slug,
-- name or legal name (part of it), or a provider payment id (all of it).
-- p_cursor: the next_cursor of the previous page ("<paid_at>|<id>").
-- summary: every payment the filters match, not just this page.
create or replace function public.admin_list_payments(
  p_search text default null,
  p_from   date default null,
  p_to     date default null,
  p_limit  integer default 50,
  p_cursor text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz         constant text := 'Asia/Kolkata';
  v_limit      integer := greatest(1, least(coalesce(p_limit, 50), 100));
  v_search     text := nullif(btrim(p_search), '');
  v_start      timestamptz;
  v_end        timestamptz;
  v_after_time timestamptz;
  v_after_id   uuid;
  v_rows       jsonb;
  v_summary    jsonb;
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  if p_from is not null and p_to is not null and p_from > p_to then
    raise exception 'the start date is after the end date' using errcode = 'MZ011';
  end if;
  if p_cursor is not null then
    begin
      v_after_time := split_part(p_cursor, '|', 1)::timestamptz;
      v_after_id := split_part(p_cursor, '|', 2)::uuid;
    exception when others then
      raise exception 'invalid cursor' using errcode = 'MZ011';
    end;
  end if;
  v_start := p_from::timestamp at time zone v_tz;
  v_end := (p_to + 1)::timestamp at time zone v_tz;

  with matched as (
    select sp.id, sp.amount
    from public.subscription_payments sp
    join public.tenants t on t.id = sp.tenant_id
    where (v_start is null or sp.paid_at >= v_start)
      and (v_end is null or sp.paid_at < v_end)
      and (v_search is null
           or t.slug::text ilike '%' || v_search || '%'
           or t.display_name ilike '%' || v_search || '%'
           or t.legal_name ilike '%' || v_search || '%'
           or sp.provider_payment_id = v_search)
  )
  select jsonb_build_object(
    'payments', (select count(*) from matched),
    'collected', (select coalesce(sum(m.amount), 0) from matched m),
    'refunded', (select coalesce(sum(r.amount), 0) from public.subscription_refunds r
                 where r.status = 'processed' and r.payment_id in (select m.id from matched m)))
  into v_summary;

  select coalesce(jsonb_agg(to_jsonb(r) order by r.paid_at desc, r.id desc), '[]'::jsonb)
    into v_rows
  from (
    select sp.id, sp.paid_at, sp.amount, sp.currency, sp.method, sp.provider, sp.provider_payment_id,
           sp.period_start, sp.period_end,
           jsonb_build_object('id', t.id, 'slug', t.slug::text, 'name', t.display_name) as business,
           -- The checkout it paid for (subscribe, upgrade, scheduled), else a renewal.
           case when sp.change_id is null then 'renewal' else ch.kind end as kind,
           -- The plan: of that checkout, or of the one that set up the provider subscription renewed.
           pl.name as plan_name,
           coalesce(ch.billing_cycle, pch.billing_cycle) as billing_cycle,
           (select jsonb_build_object('id', si.id, 'number', si.number)
            from public.subscription_invoices si
            where si.tenant_id = sp.tenant_id and si.payment_id = sp.id and si.kind = 'invoice') as invoice,
           coalesce((
             select jsonb_agg(jsonb_build_object(
                      'id', rf.id, 'amount', rf.amount, 'status', rf.status,
                      'credit_note', (select cn.number from public.subscription_invoices cn
                                      where cn.tenant_id = rf.tenant_id and cn.refund_id = rf.id
                                        and cn.kind = 'credit_note'))
                    order by rf.created_at)
             from public.subscription_refunds rf
             where rf.tenant_id = sp.tenant_id and rf.payment_id = sp.id), '[]'::jsonb) as refunds
    from public.subscription_payments sp
    join public.tenants t on t.id = sp.tenant_id
    left join public.subscription_changes ch on ch.tenant_id = sp.tenant_id and ch.id = sp.change_id
    left join public.subscription_changes pch
      on sp.change_id is null and pch.provider = sp.provider
     and pch.provider_subscription_id = sp.provider_subscription_id
    left join platform.plans pl on pl.id = coalesce(ch.plan_id, pch.plan_id)
    where (v_start is null or sp.paid_at >= v_start)
      and (v_end is null or sp.paid_at < v_end)
      and (v_search is null
           or t.slug::text ilike '%' || v_search || '%'
           or t.display_name ilike '%' || v_search || '%'
           or t.legal_name ilike '%' || v_search || '%'
           or sp.provider_payment_id = v_search)
      and (p_cursor is null or (sp.paid_at, sp.id) < (v_after_time, v_after_id))
    order by sp.paid_at desc, sp.id desc
    limit v_limit + 1
  ) r;

  return jsonb_build_object(
    'data', (select coalesce(jsonb_agg(e order by o), '[]'::jsonb)
             from jsonb_array_elements(v_rows) with ordinality x (e, o) where o <= v_limit),
    'next_cursor', case when jsonb_array_length(v_rows) > v_limit
                        then (v_rows -> (v_limit - 1) ->> 'paid_at') || '|' || (v_rows -> (v_limit - 1) ->> 'id')
                   end,
    'summary', v_summary
  );
end;
$$;

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.admin_revenue(integer) from public, anon;
revoke all on function public.admin_list_payments(text, date, date, integer, text) from public, anon;
grant execute on function public.admin_revenue(integer) to authenticated;
grant execute on function public.admin_list_payments(text, date, date, integer, text) to authenticated;
