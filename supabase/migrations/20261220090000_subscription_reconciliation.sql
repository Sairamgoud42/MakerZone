-- Phase 9 · Task 9.6: reconciliation with the payment provider (§16.3).
--
--   provider_subscriptions_to_check(provider, limit)   the provider subscriptions due a check
--   record_provider_subscription_check(provider, sub, status, paid_count, error)
--
-- Webhooks can be missed: an outage longer than Razorpay's 24 hours of
-- retries, or a webhook URL or secret set wrong. So the hourly job also asks
-- the provider about every subscription that matters and applies what the
-- missed webhooks would have, through the same idempotent functions
-- (apply_subscription_payment, confirm_scheduled_change,
-- apply_subscription_event). The provider subscriptions that matter:
--   - the one of each live subscription paid online;
--   - checkouts not paid: pending or abandoned ones made in the last 30 days
--     (a payment link can be paid just as another checkout replaces it), and
--     scheduled changes whose start (their first charge) was in the last 30 days.
-- Each is checked about once a day (20 hours apart). Checkouts made in the
-- last 2 days are checked every hour, from 15 minutes after they were made
-- (the webhook's turn first), so a missed payment doesn't keep a business
-- waiting long. A check that failed is tried again about 2 hours later.
--
-- When each was last checked, and what the provider said, is kept in
-- platform.provider_subscription_checks (service role only).

-- ── platform.provider_subscription_checks ──────────────────────────────────
create table platform.provider_subscription_checks (
  provider                 text not null,
  provider_subscription_id text not null,
  checked_at               timestamptz not null default now(),
  -- What the provider said at the last check that reached it.
  provider_status          text,
  paid_count               integer,
  -- Why the last check failed (null when it worked).
  last_error               text,

  primary key (provider, provider_subscription_id),
  constraint provider_subscription_checks_provider_check check (provider in ('razorpay', 'stripe')),
  constraint provider_subscription_checks_paid_count_non_negative check (paid_count is null or paid_count >= 0),
  constraint provider_subscription_checks_error_length check (char_length(last_error) <= 1000)
);

comment on table platform.provider_subscription_checks is
  'When the reconciliation last asked the payment provider about each provider subscription, and what it said. Service role only, through provider_subscriptions_to_check() / record_provider_subscription_check().';

-- Service only: RLS on, no policies, no grants.
alter table platform.provider_subscription_checks enable row level security;

-- ── provider_subscriptions_to_check ────────────────────────────────────────
-- The provider subscriptions due a check, at most p_limit, recent checkouts
-- first, then the longest unchecked. Returns { candidates: [{
-- provider_subscription_id, tenant_id, subscription_id (a live subscription)
-- or change_id + change_kind (a checkout), authorized (a scheduled change the
-- owner authorised), recorded (payments recorded for it) }], more (others are
-- due too) }.
create or replace function public.provider_subscriptions_to_check(p_provider text, p_limit integer default 25)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with candidates as (
    select s.provider_subscription_id, s.tenant_id, s.id as subscription_id, null::uuid as change_id,
           null::text as change_kind, false as authorized, false as recent, s.created_at
    from public.subscriptions s
    where s.provider = p_provider and s.provider_subscription_id is not null
      and s.status not in ('expired', 'closed')
    union all
    select c.provider_subscription_id, c.tenant_id, null, c.id, c.kind, c.authorized_at is not null,
           c.created_at > now() - interval '2 days', c.created_at
    from public.subscription_changes c
    where c.provider = p_provider and c.provider_subscription_id is not null
      and c.created_at <= now() - interval '15 minutes'
      and ((c.status in ('pending', 'abandoned') and c.created_at > now() - interval '30 days')
           or (c.status = 'pending' and c.starts_at <= now() and c.starts_at > now() - interval '30 days'))
  ),
  due as (
    select c.*, ck.checked_at
    from candidates c
    left join platform.provider_subscription_checks ck
      on ck.provider = p_provider and ck.provider_subscription_id = c.provider_subscription_id
    -- 50 minutes, not 60: an hourly job must find it due again at the next run.
    where ck.checked_at is null
       or ck.checked_at <= now() - case when c.recent then interval '50 minutes' else interval '20 hours' end
  ),
  picked as (
    select d.*, row_number() over (order by d.recent desc, d.checked_at nulls first, d.created_at) as n
    from due d
    order by n
    limit greatest(coalesce(p_limit, 25), 1)
  )
  select jsonb_build_object(
    'candidates', coalesce((
      select jsonb_agg(jsonb_build_object(
               'provider_subscription_id', p.provider_subscription_id,
               'tenant_id', p.tenant_id,
               'subscription_id', p.subscription_id,
               'change_id', p.change_id,
               'change_kind', p.change_kind,
               'authorized', p.authorized,
               'recorded', (select count(*) from public.subscription_payments sp
                            where sp.tenant_id = p.tenant_id and sp.provider = p_provider
                              and sp.provider_subscription_id = p.provider_subscription_id))
             order by p.n)
      from picked p), '[]'::jsonb),
    'more', (select count(*) from due) > greatest(coalesce(p_limit, 25), 1))
$$;

-- ── record_provider_subscription_check ─────────────────────────────────────
-- A check done: what the provider said, or why it couldn't be asked. A failed
-- check counts as done 18 hours ago, so it is tried again in about 2 hours
-- (at once, for a recent checkout); what the provider said before is kept.
create or replace function public.record_provider_subscription_check(
  p_provider text,
  p_provider_subscription_id text,
  p_status text default null,
  p_paid_count integer default null,
  p_error text default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into platform.provider_subscription_checks as ck
    (provider, provider_subscription_id, checked_at, provider_status, paid_count, last_error)
  values (p_provider, p_provider_subscription_id,
          case when p_error is null then now() else now() - interval '18 hours' end,
          p_status, p_paid_count, left(p_error, 1000))
  on conflict (provider, provider_subscription_id) do update
    set checked_at = excluded.checked_at,
        provider_status = coalesce(excluded.provider_status, ck.provider_status),
        paid_count = coalesce(excluded.paid_count, ck.paid_count),
        last_error = excluded.last_error
$$;

-- ── Access ─────────────────────────────────────────────────────────────────
revoke all on function public.provider_subscriptions_to_check(text, integer) from public, anon, authenticated;
revoke all on function public.record_provider_subscription_check(text, text, text, integer, text)
  from public, anon, authenticated;
grant execute on function public.provider_subscriptions_to_check(text, integer) to service_role;
grant execute on function public.record_provider_subscription_check(text, text, text, integer, text)
  to service_role;
