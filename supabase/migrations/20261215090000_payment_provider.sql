-- Phase 9 · Task 9.1: the payment provider (Razorpay) for platform
-- subscriptions. Requirements §16.3.
--
-- A Razorpay subscription charges one Razorpay plan's amount every cycle. A
-- business pays its plan, its add-on modules and GST, so its charge is its
-- own. The provider's plans are therefore kept per charge (amount and cycle):
-- created the first time a charge is needed and reused after that. Razorpay
-- plans can't be changed, which suits this: a new amount is a new plan.
--
-- Incoming webhooks are stored in public.webhook_events (Task 2.7), written by
-- the service role only.

-- ── platform.provider_plans ────────────────────────────────────────────────
create table platform.provider_plans (
  id               uuid primary key default gen_random_uuid(),
  provider         text not null,
  billing_cycle    text not null,
  currency         char(3) not null default 'INR',
  -- What is charged every cycle, tax included, in the currency's smallest unit (paise).
  amount_minor     bigint not null,
  provider_plan_id text not null,
  created_at       timestamptz not null default now(),

  constraint provider_plans_charge_key unique (provider, billing_cycle, currency, amount_minor),
  constraint provider_plans_provider_plan_id_key unique (provider, provider_plan_id),
  constraint provider_plans_provider_check check (provider in ('razorpay', 'stripe')),
  constraint provider_plans_billing_cycle_check check (billing_cycle in ('monthly', 'yearly')),
  constraint provider_plans_currency_format check (currency ~ '^[A-Z]{3}$'),
  -- Razorpay charges at least ₹1.
  constraint provider_plans_amount_minimum check (amount_minor >= 100),
  constraint provider_plans_provider_plan_id_length check (char_length(provider_plan_id) between 1 and 100)
);

comment on table platform.provider_plans is
  'The payment provider''s recurring plans, one per charge (amount incl. tax, cycle). Service role only, through provider_plan() / save_provider_plan().';

-- Service only: RLS on, no policies, no grants.
alter table platform.provider_plans enable row level security;

-- ── provider_plan: the provider's plan for a charge, if there is one ───────
create or replace function public.provider_plan(
  p_provider text,
  p_billing_cycle text,
  p_currency text,
  p_amount_minor bigint
)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select pp.provider_plan_id
  from platform.provider_plans pp
  where pp.provider = p_provider
    and pp.billing_cycle = p_billing_cycle
    and pp.currency = p_currency
    and pp.amount_minor = p_amount_minor
$$;

comment on function public.provider_plan(text, text, text, bigint) is
  'The provider''s plan id for a charge (amount in minor units, tax included), or null. Service role only.';

-- ── save_provider_plan: remember a plan made at the provider ───────────────
-- Two requests may create a plan for the same charge at once: the first one
-- saved wins and both get its id (the other plan stays unused at the provider).
create or replace function public.save_provider_plan(
  p_provider text,
  p_billing_cycle text,
  p_currency text,
  p_amount_minor bigint,
  p_provider_plan_id text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id text;
begin
  insert into platform.provider_plans (provider, billing_cycle, currency, amount_minor, provider_plan_id)
  values (p_provider, p_billing_cycle, p_currency, p_amount_minor, p_provider_plan_id)
  on conflict (provider, billing_cycle, currency, amount_minor) do nothing
  returning provider_plan_id into v_id;

  if v_id is null then
    v_id := public.provider_plan(p_provider, p_billing_cycle, p_currency, p_amount_minor);
  end if;
  return v_id;
end;
$$;

comment on function public.save_provider_plan(text, text, text, bigint, text) is
  'Saves the provider''s plan for a charge; returns the plan id kept for it (the first saved). Service role only.';

revoke all on function public.provider_plan(text, text, text, bigint) from public, anon, authenticated;
revoke all on function public.save_provider_plan(text, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.provider_plan(text, text, text, bigint) to service_role;
grant execute on function public.save_provider_plan(text, text, text, bigint, text) to service_role;
