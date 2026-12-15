-- Task 9.1: the payment provider's plans (migration 20261215090000_payment_provider).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(16);

-- ── Service role only ──────────────────────────────────────────────────────
select function_privs_are('public', 'provider_plan', array['text', 'text', 'text', 'bigint'],
  'service_role', array['EXECUTE'], 'the app looks plans up with the service role');
select function_privs_are('public', 'provider_plan', array['text', 'text', 'text', 'bigint'],
  'anon', array[]::text[], 'anon cannot');
select function_privs_are('public', 'provider_plan', array['text', 'text', 'text', 'bigint'],
  'authenticated', array[]::text[], 'nor can members');
select function_privs_are('public', 'save_provider_plan', array['text', 'text', 'text', 'bigint', 'text'],
  'service_role', array['EXECUTE'], 'the app saves plans with the service role');
select function_privs_are('public', 'save_provider_plan', array['text', 'text', 'text', 'bigint', 'text'],
  'anon', array[]::text[], 'anon cannot');
select function_privs_are('public', 'save_provider_plan', array['text', 'text', 'text', 'bigint', 'text'],
  'authenticated', array[]::text[], 'nor can members');
select table_privs_are('platform', 'provider_plans', 'authenticated', array[]::text[],
  'members cannot read the table');

-- ── One plan per charge ────────────────────────────────────────────────────
select is(public.provider_plan('razorpay', 'monthly', 'INR', 117882), null,
  'no plan for a charge not seen before');
select is(public.save_provider_plan('razorpay', 'monthly', 'INR', 117882, 'plan_A'), 'plan_A',
  'a new plan is saved');
select is(public.provider_plan('razorpay', 'monthly', 'INR', 117882), 'plan_A',
  'and found for that charge');
select is(public.save_provider_plan('razorpay', 'monthly', 'INR', 117882, 'plan_B'), 'plan_A',
  'a second plan for the same charge (made at the same time): the first one saved is kept');
select is((select count(*)::int from platform.provider_plans where amount_minor = 117882), 1,
  'and only one row');
select is(public.provider_plan('razorpay', 'yearly', 'INR', 117882), null,
  'the same amount yearly is another charge');
select is(public.save_provider_plan('razorpay', 'yearly', 'INR', 117882, 'plan_C'), 'plan_C',
  'with its own plan');

-- ── Checks ─────────────────────────────────────────────────────────────────
select throws_ok(
  $$ select public.save_provider_plan('razorpay', 'monthly', 'INR', 99, 'plan_D') $$,
  '23514', null, 'less than ₹1 is refused (Razorpay''s minimum)');
select throws_ok(
  $$ select public.save_provider_plan('razorpay', 'weekly', 'INR', 50000, 'plan_E') $$,
  '23514', null, 'only monthly and yearly cycles');

select * from finish();
rollback;
