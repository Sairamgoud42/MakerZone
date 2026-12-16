-- Task 9.4: changing plan and cancelling in the app (migration 20261218090000_subscription_plan_changes).
-- Each business is put on a plan 10 days into a 30-day period (pg_temp.set_sub).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(86);

-- O owns five businesses · X is not a member of any
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000006901', 'o@example.com', now()),
  ('00000000-0000-0000-0000-000000006902', 'x@example.com', now());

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

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006901', 'aal1'); end $$;
insert into ids values
  ('up', public.provision_tenant('change-up', 'Up', 'Up', 'salon')),
  ('down', public.provision_tenant('change-down', 'Down', 'Down', 'salon')),
  ('cancel', public.provision_tenant('change-cancel', 'Cancel', 'Cancel', 'salon')),
  ('manual', public.provision_tenant('change-manual', 'Manual', 'Manual', 'salon')),
  ('usage', public.provision_tenant('change-usage', 'Usage', 'Usage', 'salon'));
reset role;

create function pg_temp.t(p_name text) returns uuid language sql as $$ select id from ids where name = p_name $$;
create function pg_temp.r(p_name text) returns jsonb language sql as $$ select r from results where name = p_name $$;
-- The upgrade credit to refund (from the upgrade's payment).
create function pg_temp.refund_id() returns uuid language sql as $$
  select (r ->> 'refund_id')::uuid from results where name = 'up-paid'
$$;
grant execute on function pg_temp.t(text), pg_temp.r(text), pg_temp.refund_id() to authenticated, service_role;
create function pg_temp.sub(p_name text) returns public.subscriptions language sql as $$
  select * from public.subscriptions where tenant_id = pg_temp.t(p_name)
  order by status in ('expired', 'closed'), created_at desc limit 1
$$;
-- Puts the business on a monthly plan paid through p_provider, 10 days into a 30-day period.
create function pg_temp.set_sub(p_name text, p_plan text, p_provider text, p_provider_sub text)
returns void language plpgsql as $$
begin
  update public.subscriptions set
    plan_id = (select id from platform.plans where key = p_plan), billing_cycle = 'monthly', status = 'active',
    provider = p_provider, provider_subscription_id = p_provider_sub,
    current_period_start = now() - interval '10 days', current_period_end = now() + interval '20 days',
    cancel_at_period_end = false, grace_ends_at = null, read_only_ends_at = null
  where id = (pg_temp.sub(p_name)).id;
  perform app_private.recompute_entitlements(pg_temp.t(p_name));
end;
$$;
-- How many notifications of an event the business's owners were sent.
create function pg_temp.told(p_name text, p_event text) returns integer language sql as $$
  select count(*)::int from public.notifications where tenant_id = pg_temp.t(p_name) and event_key = p_event
$$;
-- The business's provider subscriptions the hourly job would stop.
create function pg_temp.to_stop(p_name text) returns integer language sql as $$
  select count(*)::int from jsonb_array_elements(public.subscriptions_to_stop()) e
  where e ->> 'tenant_id' = pg_temp.t(p_name)::text
$$;
-- The detail of the error a statement raises.
create function pg_temp.error_detail(p_sql text) returns text language plpgsql as $$
declare
  v_detail text;
begin
  execute p_sql;
  return null;
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  return v_detail;
end;
$$;
grant execute on function pg_temp.error_detail(text) to authenticated;
-- A payment by its provider id.
create function pg_temp.payment(p_id text) returns public.subscription_payments language sql as $$
  select * from public.subscription_payments where provider_payment_id = p_id
$$;

-- ── Access ─────────────────────────────────────────────────────────────────
select function_privs_are('public', 'confirm_scheduled_change', array['text', 'text'],
  'authenticated', array[]::text[], 'only the server confirms scheduled changes');
select function_privs_are('public', 'subscriptions_to_stop', array[]::text[],
  'authenticated', array[]::text[], 'only the server lists renewals to stop');
select function_privs_are('public', 'mark_provider_cancel_requested', array['uuid', 'text'],
  'authenticated', array[]::text[], 'only the server records them');
select function_privs_are('public', 'claim_subscription_refunds', array['uuid[]', 'integer'],
  'authenticated', array[]::text[], 'only the server claims refunds');
select function_privs_are('public', 'finish_subscription_refund', array['uuid', 'text', 'text'],
  'authenticated', array[]::text[], 'only the server finishes them');
select function_privs_are('public', 'cancel_subscription', array['uuid'],
  'anon', array[]::text[], 'anon cannot cancel a plan');
select function_privs_are('public', 'resume_subscription', array['uuid'],
  'anon', array[]::text[], 'or undo a cancellation');
select table_privs_are('public', 'subscription_refunds', 'authenticated', array['SELECT'],
  'refunds are read-only to signed-in users');

-- ── The setting ────────────────────────────────────────────────────────────
select is((select value from platform.platform_settings where key = 'billing.upgrade_credit_percent'), '100'::jsonb,
  'an upgrade credits the whole unused period unless set otherwise');
select throws_ok($$ select app_private.check_setting_value('billing.upgrade_credit_percent', '101') $$,
  'MZ011', null, 'a percentage');
select lives_ok($$ select app_private.check_setting_value('billing.upgrade_credit_percent', '0') $$,
  '0 turns the credit off');

-- ── Upgrade: Starter → Growth ──────────────────────────────────────────────
do $$ begin perform pg_temp.set_sub('up', 'starter', 'razorpay', 'sub_UP0'); end $$;
-- The period's payment: ₹600.00, of which 20 days of 30 are unused.
insert into results select 'up-period', public.apply_subscription_payment('razorpay', '{"id": "sub_UP0"}',
  '{"id": "pay_U0", "amount": 600.00, "currency": "INR"}');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006901'); end $$;
insert into results select 'up-quote', public.subscription_quote(pg_temp.t('up'), 'growth', 'monthly');
insert into results select 'up-1', public.start_subscription_checkout(pg_temp.t('up'), 'growth', 'monthly');
reset role;
select results_eq(
  $$ select r ->> 'kind', r ->> 'starts_at', (r ->> 'credit_estimate')::numeric from results where name = 'up-quote' $$,
  $$ values ('upgrade'::text, null::text, 400.00::numeric) $$,
  'a higher plan is an upgrade: it starts now, and two thirds of the ₹600 paid would come back');
select results_eq(
  $$ select r ->> 'kind', r ->> 'starts_at', (r ->> 'credit_estimate')::numeric from results where name = 'up-1' $$,
  $$ values ('upgrade'::text, null::text, 400.00::numeric) $$,
  'the checkout says the same');

do $$ begin
  perform public.attach_checkout_subscription((pg_temp.r('up-1') ->> 'change_id')::uuid, 'plan_G', 'sub_UP1');
end $$;
insert into results select 'up-paid', public.apply_subscription_payment('razorpay',
  jsonb_build_object('id', 'sub_UP1', 'current_start', now(), 'current_end', now() + interval '1 month'),
  '{"id": "pay_U1", "amount": 1178.82, "currency": "INR"}');
select results_eq(
  $$ select r ->> 'status', r ->> 'kind', r ->> 'change_kind', r ->> 'replaced_provider_subscription_id'
     from results where name = 'up-paid' $$,
  $$ values ('applied'::text, 'subscribed'::text, 'upgrade'::text, 'sub_UP0'::text) $$,
  'the upgrade is paid; the old Razorpay subscription is returned to be cancelled');
select results_eq(
  $$ select rf.amount, rf.status, p.provider_payment_id, rf.change_id = (pg_temp.r('up-1') ->> 'change_id')::uuid,
            rf.id = pg_temp.refund_id()
     from public.subscription_refunds rf join public.subscription_payments p on p.id = rf.payment_id
     where rf.tenant_id = pg_temp.t('up') $$,
  $$ values (400.00::numeric, 'pending'::text, 'pay_U0'::text, true, true) $$,
  'the unused part of the old payment is to be refunded from it');
select results_eq(
  $$ select p.key, s.provider_subscription_id, s.provider_cancel_requested_at
     from public.subscriptions s join platform.plans p on p.id = s.plan_id where s.id = (pg_temp.sub('up')).id $$,
  $$ values ('growth'::text, 'sub_UP1'::text, null::timestamptz) $$,
  'the business is on Growth at once');
select ok(exists (select 1 from audit.logs where tenant_id = pg_temp.t('up') and action = 'subscription.payment_received'
                  and changes ->> 'change_kind' = 'upgrade' and (changes ->> 'credit')::numeric = 400),
  'the payment is audited with its credit');
select is(public.apply_subscription_payment('razorpay', '{"id": "sub_UP1"}',
  '{"id": "pay_U1", "amount": 1178.82, "currency": "INR"}') ->> 'status', 'duplicate',
  'the same payment twice is recorded once');
select is((select count(*)::int from public.subscription_refunds where tenant_id = pg_temp.t('up')), 1,
  'and credited once');

-- ── Refunds ────────────────────────────────────────────────────────────────
set local role service_role;
insert into results select 'claim-1', public.claim_subscription_refunds();
insert into results select 'claim-2', public.claim_subscription_refunds();
reset role;
select results_eq(
  $$ select jsonb_array_length(r), r -> 0 ->> 'provider_payment_id', (r -> 0 ->> 'amount')::numeric,
            (r -> 0 ->> 'attempts')::int
     from results where name = 'claim-1' $$,
  $$ values (1, 'pay_U0'::text, 400.00::numeric, 1) $$,
  'the server claims the refund to send');
select is((select status from public.subscription_refunds where id = pg_temp.refund_id()), 'processing',
  'it is being sent');
select is(jsonb_array_length(pg_temp.r('claim-2')), 0, 'so it is not claimed twice');

set local role service_role;
select is(public.finish_subscription_refund(pg_temp.refund_id(), null, 'insufficient balance') ->> 'status',
  'pending', 'a refusal is tried again later');
reset role;
select results_eq(
  $$ select status, last_error, attempts from public.subscription_refunds where id = pg_temp.refund_id() $$,
  $$ values ('pending'::text, 'insufficient balance'::text, 1) $$,
  'with the reason kept');

set local role service_role;
insert into results select 'claim-3', public.claim_subscription_refunds(array[pg_temp.refund_id()]);
select is(public.finish_subscription_refund(pg_temp.refund_id(), 'rfnd_1') ->> 'status', 'processed',
  'the refund is sent');
reset role;
select results_eq(
  $$ select status, provider_refund_id, processed_at is not null, last_error, attempts
     from public.subscription_refunds where id = pg_temp.refund_id() $$,
  $$ values ('processed'::text, 'rfnd_1'::text, true, null::text, 2) $$,
  'recorded with Razorpay''s refund id, at the second attempt');
select is(pg_temp.told('up', 'subscription.credit_refunded'), 2, 'the owner is told (in the app and by email)');
select ok(exists (select 1 from audit.logs where tenant_id = pg_temp.t('up') and action = 'subscription.refund_issued'
                  and changes ->> 'provider_refund_id' = 'rfnd_1'), 'the refund is audited');
select is(public.finish_subscription_refund(pg_temp.refund_id(), 'rfnd_2') ->> 'status', 'processed',
  'told twice, it stays processed');
select is((select provider_refund_id from public.subscription_refunds where id = pg_temp.refund_id()), 'rfnd_1',
  'with the first refund id');
select is(app_private.upgrade_credit(pg_temp.payment('pay_U0'), now()), 0::numeric,
  'a payment is credited once');

update platform.platform_settings set value = '50' where key = 'billing.upgrade_credit_percent';
select is(app_private.upgrade_credit(pg_temp.payment('pay_U1'), now()), 589.41::numeric,
  'at 50%, half the unused period is credited');
select is(app_private.upgrade_credit(pg_temp.payment('pay_U1'), now() + interval '2 months'), 0::numeric,
  'nothing once the period has ended');
update platform.platform_settings set value = '100' where key = 'billing.upgrade_credit_percent';

with r as (
  insert into public.subscription_refunds (tenant_id, payment_id, amount, currency, provider, attempts)
  select pg_temp.t('up'), p.id, 10, 'INR', 'razorpay', 7 from public.subscription_payments p
  where p.provider_payment_id = 'pay_U1'
  returning id
)
insert into ids select 'refund-2', id from r;
set local role service_role;
insert into results select 'claim-4', public.claim_subscription_refunds(array[pg_temp.t('refund-2')]);
select is(public.finish_subscription_refund(pg_temp.t('refund-2'), null, 'card closed') ->> 'status', 'failed',
  'after eight attempts a refund is given up');
reset role;
select ok(exists (select 1 from audit.logs where tenant_id = pg_temp.t('up') and action = 'subscription.refund_failed'
                  and entity_id = pg_temp.t('refund-2')::text), 'for a person to look at (audited)');
select throws_ok($$ select public.finish_subscription_refund(gen_random_uuid(), 'rfnd_X') $$,
  'P0002', null, 'an unknown refund');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006901'); end $$;
select is((select count(*)::int from public.subscription_refunds), 2, 'the owner sees the business''s refunds');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006902'); end $$;
select is((select count(*)::int from public.subscription_refunds), 0, 'outsiders see none');
reset role;

-- ── Scheduled: Growth monthly → Starter, then Growth yearly ────────────────
do $$ begin perform pg_temp.set_sub('down', 'growth', 'razorpay', 'sub_D0'); end $$;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006901'); end $$;
insert into results
select 'down-' || q.plan || '-' || q.cycle, public.subscription_quote(pg_temp.t('down'), q.plan, q.cycle)
from (values ('starter', 'monthly'), ('growth', 'yearly'), ('growth', 'monthly'), ('professional', 'monthly'))
  as q (plan, cycle);
reset role;
select results_eq(
  $$ select name, r ->> 'kind' from results where name like 'down-%' order by name $$,
  $$ values ('down-growth-monthly'::text, 'current'::text), ('down-growth-yearly', 'scheduled'),
            ('down-professional-monthly', 'upgrade'), ('down-starter-monthly', 'scheduled') $$,
  'on Growth monthly: a lower plan or the other cycle waits for the period end; a higher one is an upgrade');
select results_eq(
  $$ select (r ->> 'starts_at')::timestamptz = (pg_temp.sub('down')).current_period_end,
            (r ->> 'credit_estimate')::numeric
     from results where name = 'down-starter-monthly' $$,
  $$ values (true, 0::numeric) $$,
  'it starts when the paid period ends, with nothing to credit');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006901'); end $$;
select throws_ok($$ select public.start_subscription_checkout(pg_temp.t('down'), 'growth', 'monthly') $$,
  'MZ008', 'you are on this plan already', 'the plan the business is on is not bought again');
insert into results select 'down-1', public.start_subscription_checkout(pg_temp.t('down'), 'starter', 'monthly');
reset role;
select results_eq(
  $$ select r ->> 'kind', (r ->> 'starts_at')::timestamptz = (pg_temp.sub('down')).current_period_end
     from results where name = 'down-1' $$,
  $$ values ('scheduled'::text, true) $$,
  'a scheduled checkout');
do $$ begin
  perform public.attach_checkout_subscription((pg_temp.r('down-1') ->> 'change_id')::uuid, 'plan_S', 'sub_D1');
end $$;
select is(pg_temp.to_stop('down'), 0, 'until it is authorised, the current subscription renews as usual');

set local role service_role;
insert into results select 'down-1-ok', public.confirm_scheduled_change('razorpay', 'sub_D1');
reset role;
select results_eq(
  $$ select r ->> 'status', (r ->> 'first')::boolean, r ->> 'stop_provider_subscription_id',
            (r ->> 'subscription_id')::uuid = (pg_temp.sub('down')).id
     from results where name = 'down-1-ok' $$,
  $$ values ('confirmed'::text, true, 'sub_D0'::text, true) $$,
  'authorised: the current Razorpay subscription is to stop at its cycle end');
select results_eq(
  $$ select authorized_at is not null, replaces_provider_subscription_id, status
     from public.subscription_changes where provider_subscription_id = 'sub_D1' $$,
  $$ values (true, 'sub_D0'::text, 'pending'::text) $$,
  'the change is authorised, and waits for its start');
select is(pg_temp.told('down', 'subscription.change_scheduled'), 2, 'the owner is told when it starts');
select ok(exists (select 1 from audit.logs
                  where tenant_id = pg_temp.t('down') and action = 'subscription.change_scheduled'),
  'it is audited');
select is(public.confirm_scheduled_change('razorpay', 'sub_D1') ->> 'first', 'false',
  'confirmed again (the webhook after the page), it changes nothing');
select is(public.apply_subscription_event('razorpay', 'sub_D0', 'completed', now()) ->> 'status', 'ignored',
  'Razorpay ending the old subscription is expected, not a cancellation');
select is((pg_temp.sub('down')).cancel_at_period_end, false, 'the plan is not cancelled');

select is(pg_temp.to_stop('down'), 1, 'the hourly job stops the old subscription if the confirmation could not');
do $$ begin perform public.mark_provider_cancel_requested((pg_temp.sub('down')).id, 'sub_D0'); end $$;
select ok((pg_temp.sub('down')).provider_cancel_requested_at is not null, 'once Razorpay is told, it is recorded');
select is(pg_temp.to_stop('down'), 0, 'and not asked again');
select ok((public.confirm_scheduled_change('razorpay', 'sub_D1') ->> 'stop_provider_subscription_id') is null,
  'not even by a later confirmation');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006901'); end $$;
insert into results select 'down-2', public.start_subscription_checkout(pg_temp.t('down'), 'growth', 'yearly');
reset role;
select results_eq(
  $$ select r ->> 'kind', r -> 'abandoned_provider_subscription_ids',
            (select status from public.subscription_changes where provider_subscription_id = 'sub_D1')
     from results where name = 'down-2' $$,
  $$ values ('scheduled'::text, '[]'::jsonb, 'pending'::text) $$,
  'another choice leaves the authorised change in place until it is authorised itself');
do $$ begin
  perform public.attach_checkout_subscription((pg_temp.r('down-2') ->> 'change_id')::uuid, 'plan_GY', 'sub_D2');
end $$;
insert into results select 'down-2-ok', public.confirm_scheduled_change('razorpay', 'sub_D2');
select results_eq(
  $$ select r -> 'cancel_provider_subscription_ids',
            (select status from public.subscription_changes where provider_subscription_id = 'sub_D1')
     from results where name = 'down-2-ok' $$,
  $$ values ('["sub_D1"]'::jsonb, 'cancelled'::text) $$,
  'then the earlier one is cancelled, with its Razorpay subscription');

insert into results select 'down-2-paid', public.apply_subscription_payment('razorpay',
  jsonb_build_object('id', 'sub_D2', 'current_start', (pg_temp.sub('down')).current_period_end,
                     'current_end', (pg_temp.sub('down')).current_period_end + interval '1 year'),
  '{"id": "pay_D2", "amount": 11788.20, "currency": "INR"}');
select results_eq(
  $$ select r ->> 'status', r ->> 'change_kind', r ->> 'replaced_provider_subscription_id', r ->> 'refund_id'
     from results where name = 'down-2-paid' $$,
  $$ values ('applied'::text, 'scheduled'::text, null::text, null::text) $$,
  'its first charge, when the period ends, applies it: the old subscription is ending already, nothing is credited');
select results_eq(
  $$ select p.key, s.billing_cycle, s.provider_subscription_id, s.provider_cancel_requested_at
     from public.subscriptions s join platform.plans p on p.id = s.plan_id where s.id = (pg_temp.sub('down')).id $$,
  $$ values ('growth'::text, 'yearly'::text, 'sub_D2'::text, null::timestamptz) $$,
  'the business is on Growth yearly');
select is(public.confirm_scheduled_change('razorpay', 'sub_D2') ->> 'status', 'ignored',
  'a change that has started is not confirmed again');
select is(public.confirm_scheduled_change('razorpay', 'sub_NOPE') ->> 'status', 'unknown',
  'a subscription we did not make is unknown');
select is(public.confirm_scheduled_change('razorpay', 'sub_UP1') ->> 'status', 'unknown',
  'so is one that is not a scheduled change');

-- ── Cancelling a plan paid online ──────────────────────────────────────────
do $$ begin perform pg_temp.set_sub('cancel', 'starter', 'razorpay', 'sub_C0'); end $$;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006901'); end $$;
insert into results select 'cancel-open', public.start_subscription_checkout(pg_temp.t('cancel'), 'professional', 'monthly');
reset role;
do $$ begin
  perform public.attach_checkout_subscription((pg_temp.r('cancel-open') ->> 'change_id')::uuid, 'plan_P', 'sub_C9');
end $$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006902'); end $$;
select throws_ok($$ select public.cancel_subscription(pg_temp.t('cancel')) $$,
  '42501', null, 'outsiders cannot cancel the plan');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006901'); end $$;
insert into results select 'cancel-1', public.cancel_subscription(pg_temp.t('cancel'));
insert into results select 'cancel-2', public.cancel_subscription(pg_temp.t('cancel'));
reset role;
select results_eq(
  $$ select r ->> 'status', (r ->> 'ends_at')::timestamptz = (pg_temp.sub('cancel')).current_period_end,
            r ->> 'provider', r ->> 'stop_provider_subscription_id', r -> 'cancel_provider_subscription_ids'
     from results where name = 'cancel-1' $$,
  $$ values ('cancelled'::text, true, 'razorpay'::text, 'sub_C0'::text, '["sub_C9"]'::jsonb) $$,
  'cancelled at the period end: Razorpay is to stop renewing, and the open checkout goes');
select results_eq(
  $$ select (pg_temp.sub('cancel')).cancel_at_period_end, (pg_temp.sub('cancel')).status,
            (select status from public.subscription_changes where provider_subscription_id = 'sub_C9') $$,
  $$ values (true, 'active'::text, 'abandoned'::text) $$,
  'everything works until then');
select ok(exists (select 1 from audit.logs
                  where tenant_id = pg_temp.t('cancel') and action = 'subscription.cancel_scheduled'
                    and changes ->> 'source' = 'in_app' and actor_id = '00000000-0000-0000-0000-000000006901'),
  'audited as the owner''s');
select is(pg_temp.told('cancel', 'subscription.cancel_scheduled'), 2, 'the owner is told when it ends');
select is(pg_temp.r('cancel-2') ->> 'status', 'already', 'cancelling again changes nothing');
select is(pg_temp.told('cancel', 'subscription.cancel_scheduled'), 2, 'and tells no one again');
select is(pg_temp.to_stop('cancel'), 1, 'the hourly job stops the renewal if the request could not');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006901'); end $$;
select throws_ok($$ select public.resume_subscription(pg_temp.t('cancel')) $$,
  'MZ008', 'a cancelled online payment can''t be restarted; choose a plan to keep it',
  'Razorpay cannot renew a subscription told to stop');
insert into results select 'cancel-same', public.subscription_quote(pg_temp.t('cancel'), 'starter', 'monthly');
reset role;
select is(pg_temp.r('cancel-same') ->> 'kind', 'scheduled', 'choosing the same plan again schedules it instead');

do $$ begin perform public.mark_provider_cancel_requested((pg_temp.sub('cancel')).id, 'sub_C0'); end $$;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006901'); end $$;
insert into results select 'cancel-keep', public.start_subscription_checkout(pg_temp.t('cancel'), 'starter', 'monthly');
reset role;
do $$ begin
  perform public.attach_checkout_subscription((pg_temp.r('cancel-keep') ->> 'change_id')::uuid, 'plan_S', 'sub_C1');
end $$;
insert into results select 'cancel-keep-ok', public.confirm_scheduled_change('razorpay', 'sub_C1');
select results_eq(
  $$ select r ->> 'status', r ->> 'stop_provider_subscription_id', (pg_temp.sub('cancel')).cancel_at_period_end
     from results where name = 'cancel-keep-ok' $$,
  $$ values ('confirmed'::text, null::text, false) $$,
  'once authorised, the plan is no longer cancelled: it continues on the new subscription');

-- ── Cancelling a plan paid by hand ─────────────────────────────────────────
do $$ begin perform pg_temp.set_sub('manual', 'starter', 'manual', null); end $$;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006901'); end $$;
insert into results select 'manual-quote', public.subscription_quote(pg_temp.t('manual'), 'growth', 'monthly');
insert into results select 'manual-cancel', public.cancel_subscription(pg_temp.t('manual'));
reset role;
select is(pg_temp.r('manual-quote') ->> 'kind', 'subscribe', 'a plan paid by hand is replaced by paying online now');
select results_eq(
  $$ select r ->> 'status', r ->> 'provider', r ->> 'stop_provider_subscription_id'
     from results where name = 'manual-cancel' $$,
  $$ values ('cancelled'::text, 'manual'::text, null::text) $$,
  'it is cancelled the same way');
select is(pg_temp.to_stop('manual'), 0, 'with no provider to tell');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006901'); end $$;
select lives_ok($$ select public.resume_subscription(pg_temp.t('manual')) $$, 'and the cancellation can be undone');
select throws_ok($$ select public.resume_subscription(pg_temp.t('manual')) $$,
  'MZ008', 'there is no cancellation to undo', 'once');
reset role;
select results_eq(
  $$ select (pg_temp.sub('manual')).cancel_at_period_end,
            exists (select 1 from audit.logs
                    where tenant_id = pg_temp.t('manual') and action = 'subscription.cancel_undone') $$,
  $$ values (false, true) $$,
  'it renews again (audited)');

-- ── Usage over the plan's limits ───────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006901'); end $$;
select throws_ok($$ select public.cancel_subscription(pg_temp.t('usage')) $$,
  'MZ008', 'there is no paid plan to cancel', 'a trial has nothing to cancel');
reset role;

insert into public.usage_counters (tenant_id, metric_key, period, used)
values (pg_temp.t('usage'), 'customers', 'all', 1200)
on conflict (tenant_id, metric_key, period) do update set used = excluded.used;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006901'); end $$;
insert into results select 'over-starter', public.subscription_quote(pg_temp.t('usage'), 'starter', 'monthly');
insert into results select 'over-growth', public.subscription_quote(pg_temp.t('usage'), 'growth', 'monthly');
select throws_ok($$ select public.start_subscription_checkout(pg_temp.t('usage'), 'starter', 'monthly') $$,
  'MZ026', 'your business uses more than the Starter plan allows', 'a plan the business has outgrown is refused');
insert into results select 'over-detail', to_jsonb(pg_temp.error_detail(
  $$ select public.start_subscription_checkout(pg_temp.t('usage'), 'starter', 'monthly') $$));
reset role;
select results_eq(
  $$ select r -> 'over_limits', r ->> 'kind' from results where name = 'over-starter' $$,
  $$ values ('[{"metric": "customers", "name": "Customers", "used": 1200, "limit": 1000}]'::jsonb, 'subscribe'::text) $$,
  'the quote says which counts are over the plan''s limits');
select is(pg_temp.r('over-growth') -> 'over_limits', '[]'::jsonb, 'a bigger plan has room');
select is((pg_temp.r('over-detail') #>> '{}')::jsonb, pg_temp.r('over-starter') -> 'over_limits',
  'the refusal carries the same list');

insert into public.subscription_items (tenant_id, subscription_id, item_type, ref_key, quantity)
values (pg_temp.t('usage'), (pg_temp.sub('usage')).id, 'quota_pack', 'customers', 500);
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006901'); end $$;
select lives_ok($$ select public.start_subscription_checkout(pg_temp.t('usage'), 'starter', 'monthly') $$,
  'quota packs count towards the limit');
reset role;

-- ── Ended at Razorpay ──────────────────────────────────────────────────────
insert into results select 'up-ended', public.apply_subscription_event('razorpay', 'sub_UP1', 'cancelled', now());
select results_eq(
  $$ select r ->> 'status', (pg_temp.sub('up')).cancel_at_period_end,
            (pg_temp.sub('up')).provider_cancel_requested_at is not null
     from results where name = 'up-ended' $$,
  $$ values ('applied'::text, true, true) $$,
  'a subscription Razorpay ended on its own ends with its period');
select is(pg_temp.to_stop('up'), 0, 'and Razorpay is not asked to stop it again');

select * from finish();
rollback;
