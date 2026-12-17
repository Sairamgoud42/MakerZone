-- Task 9.6: which provider subscriptions the reconciliation asks Razorpay
-- about, and when again (migration 20261220090000_subscription_reconciliation).
-- Provider subscription ids are SUB_ + the name of the row that holds them.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(25);

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000007101', 'o@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007101'); end $$;
insert into ids values
  ('live', public.provision_tenant('recon-live', 'Live', 'Live', 'salon')),
  ('manual', public.provision_tenant('recon-manual', 'Manual', 'Manual', 'salon')),
  ('ended', public.provision_tenant('recon-ended', 'Ended', 'Ended', 'salon')),
  ('shop', public.provision_tenant('recon-shop', 'Shop', 'Shop', 'salon'));
reset role;

create function pg_temp.t(p_name text) returns uuid language sql as $$ select id from ids where name = p_name $$;
create function pg_temp.sub_id(p_name text) returns uuid language sql as $$
  select id from public.subscriptions where tenant_id = pg_temp.t(p_name)
$$;
-- A checkout of the shop, made p_age ago, for provider subscription SUB_<name>.
create function pg_temp.change(
  p_name text, p_status text, p_age interval, p_kind text default 'subscribe',
  p_starts_in interval default null, p_authorized boolean default false, p_provider text default 'razorpay'
) returns void language sql as $$
  insert into public.subscription_changes
    (tenant_id, kind, plan_id, billing_cycle, lines, subtotal, tax_rate, tax_amount, total, status,
     provider, provider_subscription_id, starts_at, authorized_at, created_at)
  values (pg_temp.t('shop'), p_kind, (select id from platform.plans where key = 'starter'), 'monthly',
          '[]', 100, 18, 18, 118, p_status, p_provider, 'SUB_' || upper(p_name), now() + p_starts_in,
          case when p_authorized then now() - p_age end, now() - p_age)
$$;
-- What is due now (with p_limit), among this test's businesses.
create function pg_temp.due(p_limit integer default 100) returns jsonb language sql as $$
  select jsonb_build_object(
    'candidates', coalesce((
      select jsonb_agg(c.e order by c.i) from jsonb_array_elements(r -> 'candidates') with ordinality c (e, i)
      where (c.e ->> 'tenant_id')::uuid in (select id from ids)), '[]'::jsonb),
    'more', r -> 'more')
  from (select public.provider_subscriptions_to_check('razorpay', p_limit) as r) x
$$;
create function pg_temp.due_ids() returns text[] language sql as $$
  select coalesce(array_agg(e ->> 'provider_subscription_id' order by e ->> 'provider_subscription_id'), '{}')
  from jsonb_array_elements(pg_temp.due() -> 'candidates') e
$$;
-- The same, in the order they would be checked.
create function pg_temp.due_order() returns text[] language sql as $$
  select coalesce(array_agg(c.e ->> 'provider_subscription_id' order by c.i), '{}')
  from jsonb_array_elements(pg_temp.due() -> 'candidates') with ordinality c (e, i)
$$;
create function pg_temp.candidate(p_id text) returns jsonb language sql as $$
  select e from jsonb_array_elements(pg_temp.due() -> 'candidates') e
  where e ->> 'provider_subscription_id' = p_id
$$;
create function pg_temp.check_row(p_id text) returns platform.provider_subscription_checks language sql as $$
  select * from platform.provider_subscription_checks
  where provider = 'razorpay' and provider_subscription_id = p_id
$$;
create function pg_temp.checked_ago(p_id text, p_ago interval) returns void language sql as $$
  update platform.provider_subscription_checks set checked_at = now() - p_ago
  where provider = 'razorpay' and provider_subscription_id = p_id
$$;

-- ── Access ─────────────────────────────────────────────────────────────────
select function_privs_are('public', 'provider_subscriptions_to_check', array['text', 'integer'],
  'authenticated', array[]::text[], 'only the server lists what to reconcile');
select function_privs_are('public', 'record_provider_subscription_check',
  array['text', 'text', 'text', 'integer', 'text'],
  'authenticated', array[]::text[], 'only the server records checks');
select is((select relrowsecurity from pg_class where oid = 'platform.provider_subscription_checks'::regclass),
  true, 'the checks table has RLS on');
select table_privs_are('platform', 'provider_subscription_checks', 'authenticated', array[]::text[],
  'and signed-in users have no access to it');

-- ── The businesses ─────────────────────────────────────────────────────────
-- live: paying through Razorpay, one payment recorded · manual: a plan set by
-- hand · ended: a Razorpay subscription that expired · shop: checkouts only.
update public.subscriptions set status = 'active', provider = 'razorpay', provider_subscription_id = 'SUB_LIVE',
  current_period_start = now() - interval '10 days', current_period_end = now() + interval '20 days'
where tenant_id = pg_temp.t('live');
insert into public.subscription_payments
  (tenant_id, subscription_id, provider, provider_payment_id, provider_subscription_id, amount, currency, paid_at)
values (pg_temp.t('live'), pg_temp.sub_id('live'), 'razorpay', 'pay_L1', 'SUB_LIVE', 118, 'INR',
        now() - interval '10 days');
update public.subscriptions set status = 'active', provider = 'manual',
  current_period_start = now() - interval '10 days', current_period_end = now() + interval '20 days'
where tenant_id = pg_temp.t('manual');
update public.subscriptions set status = 'expired', provider = 'razorpay', provider_subscription_id = 'SUB_ENDED'
where tenant_id = pg_temp.t('ended');

-- The live business's own checkout, paid: its subscription is the live one.
insert into public.subscription_changes
  (tenant_id, plan_id, billing_cycle, lines, subtotal, tax_rate, tax_amount, total, status, provider,
   provider_subscription_id, subscription_id, paid_at, created_at)
values (pg_temp.t('live'), (select id from platform.plans where key = 'starter'), 'monthly', '[]', 100, 18, 18, 118,
        'paid', 'razorpay', 'SUB_PAIDCHG', pg_temp.sub_id('live'), now() - interval '10 days',
        now() - interval '10 days');

do $$
begin
  perform pg_temp.change('new', 'pending', interval '1 minute');          -- the webhook's turn first
  perform pg_temp.change('recent', 'pending', interval '1 hour');
  perform pg_temp.change('week', 'pending', interval '7 days');
  perform pg_temp.change('old', 'pending', interval '40 days');           -- long abandoned by the owner
  perform pg_temp.change('abandoned', 'abandoned', interval '3 days');    -- its link may have been paid
  perform pg_temp.change('cancelled', 'cancelled', interval '3 days', 'scheduled', interval '1 day', true);
  perform pg_temp.change('sched_due', 'pending', interval '40 days', 'scheduled', interval '-1 day', true);
  perform pg_temp.change('sched_later', 'pending', interval '40 days', 'scheduled', interval '5 days', true);
  perform pg_temp.change('stripe', 'pending', interval '1 hour', 'subscribe', null, false, 'stripe');
end $$;

-- ── What is due ────────────────────────────────────────────────────────────
select is(pg_temp.due_ids(), array['SUB_ABANDONED', 'SUB_LIVE', 'SUB_RECENT', 'SUB_SCHED_DUE', 'SUB_WEEK'],
  'live online subscriptions, unpaid checkouts of the last 30 days and scheduled changes now due');
select is(pg_temp.candidate('SUB_LIVE'),
  jsonb_build_object('provider_subscription_id', 'SUB_LIVE', 'tenant_id', pg_temp.t('live'),
                     'subscription_id', pg_temp.sub_id('live'), 'change_id', null, 'change_kind', null,
                     'authorized', false, 'recorded', 1),
  'a live subscription comes with the payments recorded for it');
select is(pg_temp.candidate('SUB_SCHED_DUE') - 'change_id' - 'tenant_id',
  '{"provider_subscription_id": "SUB_SCHED_DUE", "subscription_id": null, "change_kind": "scheduled",
    "authorized": true, "recorded": 0}'::jsonb,
  'a checkout comes with its kind and whether the owner authorised it');
select ok(pg_temp.candidate('SUB_SCHED_DUE') ->> 'change_id' is not null, 'and its id');
select is(pg_temp.due() -> 'candidates' -> 0 ->> 'provider_subscription_id', 'SUB_RECENT',
  'a recent checkout comes first');
select is(jsonb_array_length(public.provider_subscriptions_to_check('razorpay', 2) -> 'candidates'), 2,
  'at most the limit');
select is(public.provider_subscriptions_to_check('razorpay', 2) -> 'more', 'true'::jsonb,
  'saying more are due');
select is(public.provider_subscriptions_to_check('stripe') -> 'candidates' -> 0 ->> 'provider_subscription_id',
  'SUB_STRIPE', 'per provider');

-- ── Checked ────────────────────────────────────────────────────────────────
select lives_ok($$ select public.record_provider_subscription_check('razorpay', 'SUB_LIVE', 'active', 1) $$,
  'a check is recorded');
select lives_ok($$ select public.record_provider_subscription_check('razorpay', 'SUB_RECENT', 'created', 0) $$,
  'another');
select is(pg_temp.due_ids(), array['SUB_ABANDONED', 'SUB_SCHED_DUE', 'SUB_WEEK'],
  'checked ones are not due again at once');
select is((pg_temp.check_row('SUB_LIVE')).provider_status, 'active', 'with what the provider said');
select is((pg_temp.check_row('SUB_LIVE')).checked_at, now(), 'and when');

do $$ begin perform pg_temp.checked_ago('SUB_RECENT', interval '55 minutes');
            perform pg_temp.checked_ago('SUB_LIVE', interval '55 minutes'); end $$;
select is(pg_temp.due_ids(), array['SUB_ABANDONED', 'SUB_RECENT', 'SUB_SCHED_DUE', 'SUB_WEEK'],
  'a recent checkout is checked again at the next hourly run');
do $$ begin perform pg_temp.checked_ago('SUB_LIVE', interval '19 hours'); end $$;
select ok(not ('SUB_LIVE' = any (pg_temp.due_ids())), 'the rest wait 20 hours');
do $$ begin perform pg_temp.checked_ago('SUB_LIVE', interval '21 hours'); end $$;
select ok('SUB_LIVE' = any (pg_temp.due_ids()), 'then are due again');
select is(pg_temp.due_order(), array['SUB_RECENT', 'SUB_SCHED_DUE', 'SUB_WEEK', 'SUB_ABANDONED', 'SUB_LIVE'],
  'recent checkouts, then the never checked (oldest first), then the longest unchecked');

-- ── A failed check ─────────────────────────────────────────────────────────
select lives_ok($$ select public.record_provider_subscription_check('razorpay', 'SUB_LIVE', null, null,
                     repeat('x', 1500)) $$, 'a failed check is recorded');
select is((pg_temp.check_row('SUB_LIVE')).checked_at, now() - interval '18 hours',
  'as done 18 hours ago, to be tried again in about 2');
select is((select format('%s/%s/%s', c.provider_status, c.paid_count, char_length(c.last_error))
           from pg_temp.check_row('SUB_LIVE') c),
  'active/1/1000',
  'keeping what the provider said before, and the error, cut to 1000 characters');
select throws_ok($$ select public.record_provider_subscription_check('paypal', 'SUB_X') $$,
  '23514', null, 'only known providers');

select * from finish();
rollback;
