-- Task 9.3: renewals, failed payments and the lifecycle (migration 20261217090000_subscription_lifecycle).
-- Every subscription not under test is parked as suspended, which the job leaves
-- alone, so each run below moves only the one being tested.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(51);

-- O owns five businesses, P two (provision_tenant allows five per owner).
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000006801', 'o@example.com', now()),
  ('00000000-0000-0000-0000-000000006802', 'p@example.com', now());

create function pg_temp.login(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated, service_role;
-- What the functions returned, by name.
create temp table results (name text primary key, r jsonb);
grant select, insert on results to authenticated, service_role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006801', 'aal1'); end $$;
insert into ids values
  ('trial', public.provision_tenant('life-trial', 'Trial', 'Trial', 'salon')),
  ('manual', public.provision_tenant('life-manual', 'Manual', 'Manual', 'salon')),
  ('overdue', public.provision_tenant('life-overdue', 'Overdue', 'Overdue', 'salon')),
  ('renew', public.provision_tenant('life-renew', 'Renew', 'Renew', 'salon')),
  ('cancelled', public.provision_tenant('life-cancelled', 'Cancelled', 'Cancelled', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006802', 'aal1'); end $$;
insert into ids values
  ('failing', public.provision_tenant('life-failing', 'Failing', 'Failing', 'salon')),
  ('ending', public.provision_tenant('life-ending', 'Ending', 'Ending', 'salon'));
reset role;

create function pg_temp.t(p_name text) returns uuid language sql as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.t(text) to authenticated, service_role;
create function pg_temp.sub(p_name text) returns public.subscriptions language sql as $$
  select * from public.subscriptions where tenant_id = pg_temp.t(p_name)
  order by status in ('expired', 'closed'), created_at desc limit 1
$$;
create function pg_temp.r(p_name text) returns jsonb language sql as $$ select r from results where name = p_name $$;
-- Until when the plan's modules are available.
create function pg_temp.valid_until(p_name text) returns timestamptz language sql as $$
  select max(valid_until) from public.tenant_entitlements where tenant_id = pg_temp.t(p_name) and source = 'plan'
$$;
-- How many notifications of an event the business's owners were sent.
create function pg_temp.told(p_name text, p_event text) returns integer language sql as $$
  select count(*)::int from public.notifications where tenant_id = pg_temp.t(p_name) and event_key = p_event
$$;
-- A subscription as a test needs it, entitlements recomputed.
create function pg_temp.set_sub(p_name text, p_status text, p_provider text, p_period_end timestamptz,
                                p_cancel boolean default false, p_provider_sub text default null)
returns void language plpgsql as $$
begin
  update public.subscriptions set status = p_status, provider = p_provider, provider_subscription_id = p_provider_sub,
    current_period_start = p_period_end - interval '1 month', current_period_end = p_period_end,
    cancel_at_period_end = p_cancel, grace_ends_at = null, read_only_ends_at = null
  where id = (pg_temp.sub(p_name)).id;
  perform app_private.recompute_entitlements(pg_temp.t(p_name));
end;
$$;
-- Out of the job's way.
create function pg_temp.park(p_name text) returns void language sql as $$
  update public.subscriptions set status = 'suspended' where id = (pg_temp.sub(p_name)).id
$$;
-- One run of the job at p_now, kept as p_name.
create function pg_temp.run(p_name text, p_now timestamptz) returns jsonb language sql as $$
  insert into results values (p_name, public.run_subscription_lifecycle(p_now)) returning r
$$;

do $$ begin perform pg_temp.park(name) from ids; end $$;

-- ── Access ─────────────────────────────────────────────────────────────────
select function_privs_are('public', 'run_subscription_lifecycle', array['timestamp with time zone'],
  'authenticated', array[]::text[], 'only the server runs the lifecycle');
select function_privs_are('public', 'apply_subscription_event',
  array['text', 'text', 'text', 'timestamp with time zone'],
  'authenticated', array[]::text[], 'only the server applies subscription events');
select function_privs_are('public', 'apply_subscription_event',
  array['text', 'text', 'text', 'timestamp with time zone'], 'anon', array[]::text[], 'anon cannot either');
select function_privs_are('public', 'run_subscription_lifecycle', array['timestamp with time zone'],
  'service_role', array['EXECUTE'], 'the server can');

-- ── Trials ─────────────────────────────────────────────────────────────────
update public.subscriptions
   set status = 'trialing', trial_ends_at = now() + interval '2 days', current_period_end = now() + interval '2 days'
 where id = (pg_temp.sub('trial')).id;

set local role service_role;
insert into results values ('trial-1', public.run_subscription_lifecycle(now()));
reset role;
select is(pg_temp.r('trial-1'), '{"moved": 0, "reminded": 2}'::jsonb,
  'a trial ending within 3 days: the owner is reminded, in the app and by email');
select results_eq(
  $$ select channel, recipient_user_id, payload ->> 'link',
            payload ->> 'ends_on' = app_private.tenant_date(pg_temp.t('trial'), now() + interval '2 days')
     from public.notifications where tenant_id = pg_temp.t('trial') and event_key = 'subscription.trial_ending'
     order by channel $$,
  $$ values ('email'::text, '00000000-0000-0000-0000-000000006801'::uuid, '/settings/subscription'::text, true),
            ('in_app', '00000000-0000-0000-0000-000000006801', '/settings/subscription', true) $$,
  'with the day it ends, in the business''s time zone, and where to pay');
select is(pg_temp.run('trial-2', now() + interval '1 hour'), '{"moved": 0, "reminded": 0}'::jsonb, 'once');
select is(pg_temp.run('trial-3', now() + interval '3 days'), '{"moved": 1, "reminded": 0}'::jsonb,
  'a trial that ended unpaid moves on');
select results_eq(
  $$ select status, status_changed_at from public.subscriptions where id = (pg_temp.sub('trial')).id $$,
  $$ values ('expired'::text, now() + interval '3 days') $$,
  'it expires, at the time of the run');
select ok(not exists (select 1 from public.tenant_entitlements
                      where tenant_id = pg_temp.t('trial') and source <> 'core'),
  'only the core modules stay');
select is(pg_temp.told('trial', 'subscription.trial_ended'), 2, 'the owner is told the trial ended');
select ok(exists (select 1 from audit.logs
                  where tenant_id = pg_temp.t('trial') and action = 'subscription.status_changed'
                    and actor_type = 'system' and changes ->> 'from' = 'trialing'
                    and changes ->> 'to' = 'expired' and changes ->> 'source' = 'lifecycle'),
  'the change is audited');
select ok(exists (select 1 from public.subscription_events
                  where subscription_id = (pg_temp.sub('trial')).id and event_type = 'status_changed'
                    and from_status = 'trialing' and to_status = 'expired'),
  'and in the subscription history');

-- ── Paid by hand: reminder, grace, read-only, suspended ────────────────────
do $$ begin perform pg_temp.set_sub('manual', 'active', 'manual', now() + interval '5 days'); end $$;
select is(pg_temp.valid_until('manual'), now() + interval '12 days',
  'paid by hand: modules last through the period and its 7 days of grace');
select is(pg_temp.run('manual-1', now()), '{"moved": 0, "reminded": 2}'::jsonb,
  'a plan paid by hand ending within 7 days: the owner is reminded');
select is(pg_temp.told('manual', 'subscription.renewal_due'), 2, 'to renew it');
select is(pg_temp.run('manual-2', now() + interval '6 days'), '{"moved": 1, "reminded": 0}'::jsonb,
  'after the period nothing renews it');
select results_eq(
  $$ select status, grace_ends_at, pg_temp.valid_until('manual')
     from public.subscriptions where id = (pg_temp.sub('manual')).id $$,
  $$ values ('grace'::text, now() + interval '12 days', now() + interval '12 days') $$,
  'grace for 7 days from the end of the period, modules with it');
select is((select count(*)::int from public.notifications
           where tenant_id = pg_temp.t('manual') and event_key = 'subscription.grace'
             and payload ->> 'ends_on' = app_private.tenant_date(pg_temp.t('manual'), now() + interval '12 days')),
  2, 'the owner is told to pay by then');
select is(pg_temp.run('manual-3', now() + interval '13 days'), '{"moved": 1, "reminded": 0}'::jsonb,
  'grace over');
select results_eq(
  $$ select status, read_only_ends_at from public.subscriptions where id = (pg_temp.sub('manual')).id $$,
  $$ values ('read_only'::text, now() + interval '42 days') $$,
  'read-only for 30 days');
select is(pg_temp.run('manual-4', now() + interval '43 days'), '{"moved": 1, "reminded": 0}'::jsonb,
  'read-only over');
select results_eq(
  $$ select (pg_temp.sub('manual')).status, pg_temp.told('manual', 'subscription.suspended') $$,
  $$ values ('suspended'::text, 2) $$,
  'suspended, and the owner is told');
select is(pg_temp.run('manual-5', now() + interval '43 days'), '{"moved": 0, "reminded": 0}'::jsonb,
  'running again changes nothing');

-- A job that didn't run for a long time catches up in one run.
do $$ begin perform pg_temp.set_sub('overdue', 'active', 'manual', now() - interval '50 days'); end $$;
select is(pg_temp.run('overdue-1', now()), '{"moved": 3, "reminded": 0}'::jsonb,
  'long overdue: grace, read-only and suspended in one run');
select results_eq(
  $$ select status, grace_ends_at, read_only_ends_at from public.subscriptions where id = (pg_temp.sub('overdue')).id $$,
  $$ values ('suspended'::text, now() - interval '43 days', now() - interval '13 days') $$,
  'each step dated from the end of the one before');

-- ── Paid through Razorpay: no renewal ──────────────────────────────────────
do $$ begin perform pg_temp.set_sub('renew', 'active', 'razorpay', now() - interval '1 day', false, 'sub_R'); end $$;
select is(pg_temp.valid_until('renew'), now() + interval '1 day',
  'paid through Razorpay: modules last 2 days past the period while it charges the renewal');
select is(pg_temp.run('renew-1', now()), '{"moved": 0, "reminded": 0}'::jsonb,
  'a renewal a day late is still awaited, without a reminder');
select is(pg_temp.run('renew-2', now() + interval '1 day'), '{"moved": 1, "reminded": 0}'::jsonb,
  'two days late');
select results_eq(
  $$ select (pg_temp.sub('renew')).status, pg_temp.valid_until('renew'), pg_temp.told('renew', 'subscription.past_due') $$,
  $$ values ('past_due'::text, now() + interval '9 days', 2) $$,
  'it is past due, modules last 10 days past the period, and the owner is told');
select is(pg_temp.run('renew-3', now() + interval '9 days'), '{"moved": 1, "reminded": 0}'::jsonb,
  'ten days late');
select results_eq(
  $$ select status, grace_ends_at from public.subscriptions where id = (pg_temp.sub('renew')).id $$,
  $$ values ('grace'::text, now() + interval '16 days') $$,
  'grace for 7 days from then');

-- ── Cancelled: over at the end of the period ───────────────────────────────
do $$ begin
  perform pg_temp.park('renew');
  perform pg_temp.set_sub('cancelled', 'active', 'razorpay', now() + interval '3 days', true, 'sub_C');
end $$;
select is(pg_temp.valid_until('cancelled'), now() + interval '3 days',
  'cancelled: modules last to the end of the period, no longer');
select is(pg_temp.run('cancelled-1', now() + interval '2 days'), '{"moved": 0, "reminded": 0}'::jsonb,
  'while the period runs, nothing happens');
select is(pg_temp.run('cancelled-2', now() + interval '3 days'), '{"moved": 1, "reminded": 0}'::jsonb,
  'at its end');
select results_eq(
  $$ select (pg_temp.sub('cancelled')).status, pg_temp.told('cancelled', 'subscription.ended') $$,
  $$ values ('expired'::text, 2) $$,
  'it ends, and the owner is told');

-- ── Webhooks: a failed renewal, then the retries used up ───────────────────
do $$ begin perform pg_temp.set_sub('failing', 'active', 'razorpay', now() + interval '1 hour', false, 'sub_F'); end $$;
insert into public.subscription_payments
  (tenant_id, subscription_id, provider, provider_payment_id, amount, currency, paid_at)
values (pg_temp.t('failing'), (pg_temp.sub('failing')).id, 'razorpay', 'pay_F1', 588.82, 'INR',
        now() - interval '1 hour');

set local role service_role;
insert into results values
  ('failing-stale', public.apply_subscription_event('razorpay', 'sub_F', 'pending', now() - interval '2 hours'));
insert into results values ('failing-1', public.apply_subscription_event('razorpay', 'sub_F', 'pending', now()));
reset role;
select is(pg_temp.r('failing-stale') ->> 'status', 'stale', 'a failure from before the last payment is out of date');
select results_eq(
  $$ select r ->> 'status', r ->> 'from', r ->> 'to', (pg_temp.sub('failing')).status
     from results where name = 'failing-1' $$,
  $$ values ('applied'::text, 'active'::text, 'past_due'::text, 'past_due'::text) $$,
  'a failed renewal makes it past due');
select ok(exists (select 1 from audit.logs
                  where tenant_id = pg_temp.t('failing') and action = 'subscription.status_changed'
                    and changes ->> 'to' = 'past_due' and changes ->> 'source' = 'webhook'),
  'audited as coming from the webhook');
select is(pg_temp.told('failing', 'subscription.past_due'), 2, 'the owner is told');
select is(public.apply_subscription_event('razorpay', 'sub_F', 'pending', now()) ->> 'status', 'ignored',
  'the same failure again changes nothing');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006802'); end $$;
select lives_ok($$ select public.start_subscription_checkout(pg_temp.t('failing'), 'growth', 'monthly') $$,
  'past due, the owner may pay again (another card or UPI)');
reset role;

insert into results values ('failing-2', public.apply_subscription_event('razorpay', 'sub_F', 'halted', now()));
select results_eq(
  $$ select r ->> 'to', (pg_temp.sub('failing')).status, (pg_temp.sub('failing')).grace_ends_at
     from results where name = 'failing-2' $$,
  $$ values ('grace'::text, 'grace'::text, now() + interval '7 days') $$,
  'retries used up: 7 days of grace');
select is(public.apply_subscription_event('razorpay', 'sub_NOPE', 'halted', now()) ->> 'status', 'unknown',
  'a subscription we did not make is unknown');
select throws_ok($$ select public.apply_subscription_event('razorpay', 'sub_F', 'paused', now()) $$,
  'MZ011', null, 'other events are refused');

-- ── Webhooks: cancelled at Razorpay ────────────────────────────────────────
do $$ begin perform pg_temp.set_sub('ending', 'active', 'razorpay', now() + interval '10 days', false, 'sub_E'); end $$;

insert into results
select 'ending-plan', jsonb_build_object('key', p.key, 'cycle', s.billing_cycle)
from public.subscriptions s join platform.plans p on p.id = s.plan_id
where s.id = (pg_temp.sub('ending')).id;
grant execute on function pg_temp.r(text) to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006802'); end $$;
select throws_ok($$ select public.start_subscription_checkout(pg_temp.t('ending'),
                    pg_temp.r('ending-plan') ->> 'key', pg_temp.r('ending-plan') ->> 'cycle') $$,
  'MZ008', null, 'a business renewing online does not check out for the same plan again');
reset role;

insert into results values ('ending-1', public.apply_subscription_event('razorpay', 'sub_E', 'cancelled', now()));
select results_eq(
  $$ select r ->> 'status', (pg_temp.sub('ending')).status, (pg_temp.sub('ending')).cancel_at_period_end,
            pg_temp.valid_until('ending')
     from results where name = 'ending-1' $$,
  $$ values ('applied'::text, 'active'::text, true, now() + interval '10 days') $$,
  'cancelled at Razorpay: it stays active, with its modules, until the period ends');
select is((select count(*)::int from public.notifications
           where tenant_id = pg_temp.t('ending') and event_key = 'subscription.cancelled'
             and payload ->> 'ends_on' = app_private.tenant_date(pg_temp.t('ending'), now() + interval '10 days')),
  2, 'the owner is told when it ends');
select ok(exists (select 1 from audit.logs
                  where tenant_id = pg_temp.t('ending') and action = 'subscription.cancel_scheduled')
          and exists (select 1 from public.subscription_events
                      where tenant_id = pg_temp.t('ending') and event_type = 'cancel_scheduled'),
  'audited and in the subscription history');
select is(public.apply_subscription_event('razorpay', 'sub_E', 'completed', now()) ->> 'status', 'ignored',
  'told twice, it changes once');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006802'); end $$;
select lives_ok($$ select public.start_subscription_checkout(pg_temp.t('ending'), 'growth', 'monthly') $$,
  'cancelled, the owner may pay again');
reset role;

select * from finish();
rollback;
