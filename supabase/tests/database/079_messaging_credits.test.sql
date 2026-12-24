-- Task 10.5: messaging credits and quotas (migration 20261229090000_messaging_credits).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(52);

-- P Super Admin · S Support Admin · A owns T1 (Starter: no SMS included) · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000007901', 'p@example.com', now()),
  ('00000000-0000-0000-0000-000000007902', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000007903', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000007904', 'b@example.com', now());
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000007901', 'super_admin'),
  ('00000000-0000-0000-0000-000000007902', 'support_admin');

create function pg_temp.login(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007903', 'aal1'); end $$;
insert into ids values ('t1', public.provision_tenant('credits-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007904', 'aal1'); end $$;
insert into ids values ('t2', public.provision_tenant('credits-two', 'Two', 'Two', 'clinic'));
reset role;

-- A message to a customer, queued: what the dispatcher is about to send.
create function pg_temp.msg(p_name text, p_tenant text, p_channel text default 'sms')
returns void language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into ids values (p_name, v_id);
  insert into public.notifications (id, tenant_id, event_key, channel, recipient_email, recipient_phone, status)
  values (v_id, pg_temp.id(p_tenant), 'booking.received', p_channel,
          case when p_channel = 'email' then 'priya@example.com' end,
          case when p_channel <> 'email' then '+919876500001' end, 'queued');
end;
$$;

-- What the dispatcher does right before sending it.
create function pg_temp.charge(p_name text) returns jsonb language sql as $$
  select public.charge_message(pg_temp.id(p_name))
$$;

-- This month's count, the credits left, and the "paused" notices queued.
create function pg_temp.used(p_tenant text, p_channel text default 'sms') returns bigint language sql stable as $$
  select coalesce((select uc.used from public.usage_counters uc
                   where uc.tenant_id = pg_temp.id(p_tenant) and uc.metric_key = p_channel || '_per_month'
                     and uc.period = app_private.usage_period(pg_temp.id(p_tenant))), 0)
$$;
create function pg_temp.credits(p_tenant text, p_channel text default 'sms') returns bigint language sql stable as $$
  select coalesce((select balance from public.messaging_credits
                   where tenant_id = pg_temp.id(p_tenant) and channel = p_channel), 0)
$$;
create function pg_temp.paused(p_tenant text) returns bigint language sql stable as $$
  select count(*) from public.notifications
  where tenant_id = pg_temp.id(p_tenant) and event_key = 'messaging.paused'
$$;

-- ── Who may call ───────────────────────────────────────────────────────────
select function_privs_are('public', 'charge_message', array['uuid'],
  'authenticated', array[]::text[], 'members cannot charge messages');
select function_privs_are('public', 'charge_message', array['uuid'],
  'service_role', array['EXECUTE'], 'the dispatcher does');
select function_privs_are('public', 'admin_grant_messaging_credits', array['uuid', 'text', 'integer', 'text'],
  'anon', array[]::text[], 'nobody signed out adds credits');
select table_privs_are('public', 'messaging_credits', 'authenticated', array['SELECT'],
  'members only read credits');
select table_privs_are('public', 'messaging_credit_entries', 'authenticated', array['SELECT'],
  'and their history');

-- ── The month's allowance ──────────────────────────────────────────────────
select is(app_private.message_allowance(pg_temp.id('t1'), 'sms'), 0::bigint,
  'Starter includes no SMS (none, not unlimited)');

do $$ begin
  perform pg_temp.login('00000000-0000-0000-0000-000000007901');
  perform public.admin_set_limit_override(pg_temp.id('t1'), 'sms_per_month', 1, 2, 'SMS pilot');
end $$;
reset role;
select is(app_private.message_allowance(pg_temp.id('t1'), 'sms'), 2::bigint,
  'a Super Admin override raises it');

do $$ begin
  perform pg_temp.msg('m' || n, 't1') from generate_series(1, 5) n;
  perform pg_temp.msg('w1', 't1', 'whatsapp');
  perform pg_temp.msg('e1', 't1', 'email');
end $$;

select is(pg_temp.charge('m1'), '{"charged": true, "to": "allowance"}'::jsonb,
  'a message is paid from the month''s allowance');
select is(pg_temp.charge('m1'), '{"charged": true, "to": "allowance"}'::jsonb,
  'charging it again (a retry) returns the same charge');
select is(pg_temp.used('t1'), 1::bigint, 'and counts it once');
select is(pg_temp.charge('m2') ->> 'to', 'allowance', 'the second message uses the rest');
select is(pg_temp.charge('m3'), '{"charged": false, "reason": "allowance"}'::jsonb,
  'with the allowance used and no credits, the third is not sent');
select is((select charged_to from public.notifications where id = pg_temp.id('m3')), null::text,
  'nor charged');
select results_eq(
  $$ select channel, payload ->> 'channel', payload ->> 'allowance', payload ->> 'until' is not null,
            payload ->> 'link', recipient_user_id
     from public.notifications
     where tenant_id = pg_temp.id('t1') and event_key = 'messaging.paused' order by channel $$,
  $$ values ('email', 'SMS', '2', true, '/settings/subscription', '00000000-0000-0000-0000-000000007903'::uuid),
            ('in_app', 'SMS', '2', true, '/settings/subscription', '00000000-0000-0000-0000-000000007903'::uuid) $$,
  'the owner is told, in the app and by email');
select is(pg_temp.charge('m4') ->> 'reason', 'allowance', 'the next is not sent either');
select is(pg_temp.paused('t1'), 2::bigint, 'but the owner is told once a month');
select is(pg_temp.charge('w1') ->> 'reason', 'allowance',
  'WhatsApp has its own allowance: none on Starter');
select is(pg_temp.paused('t1'), 4::bigint, 'and its own notice');

-- ── Credits ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007901'); end $$;
select is(public.admin_grant_messaging_credits(pg_temp.id('t1'), 'sms', 2, '  Paid by bank transfer  '),
  2::bigint, 'a Super Admin adds credits');
reset role;
select is(pg_temp.charge('m3'), '{"charged": true, "to": "credit"}'::jsonb,
  'with the allowance used, a message uses a credit');
select results_eq(
  $$ select kind, amount, balance_after, notification_id = pg_temp.id('m3'), reason
     from public.messaging_credit_entries where tenant_id = pg_temp.id('t1') order by kind $$,
  $$ values ('granted', 2, 2::bigint, null::boolean, 'Paid by bank transfer'),
            ('used', -1, 1::bigint, true, null) $$,
  'every change to the balance is recorded');
select is(pg_temp.used('t1'), 2::bigint, 'credits are not counted in the allowance');

-- ── Given back ─────────────────────────────────────────────────────────────
update public.notifications set status = 'dead' where id = pg_temp.id('m3');
select is(pg_temp.credits('t1'), 2::bigint, 'a message that is never sent gets its credit back');
select results_eq(
  $$ select charged_to, charged_period from public.notifications where id = pg_temp.id('m3') $$,
  $$ values (null::text, null::text) $$,
  'and is no longer charged');
select is(
  (select array_agg(kind order by kind) from public.messaging_credit_entries where tenant_id = pg_temp.id('t1')),
  array['granted', 'refunded', 'used'], 'giving it back is recorded too');

update public.notifications set status = 'cancelled' where id = pg_temp.id('m1');
select is(pg_temp.used('t1'), 1::bigint, 'a cancelled message gives its allowance back');
select is(pg_temp.charge('m4') ->> 'to', 'allowance', 'for the next message');
select is(pg_temp.charge('m5') ->> 'to', 'credit', 'then credits again');

update public.notifications set status = 'sent', sent_at = now() where id = pg_temp.id('m2');
update public.notifications set status = 'bounced' where id = pg_temp.id('m2');
select ok(
  (select charged_to = 'allowance' from public.notifications where id = pg_temp.id('m2'))
    and pg_temp.used('t1') = 2,
  'a bounced message stays charged: the provider charges for it');

-- ── Other messages ─────────────────────────────────────────────────────────
select is(pg_temp.charge('e1'), '{"charged": true, "to": null}'::jsonb, 'emails are not charged');
select throws_ok($$ select public.charge_message(gen_random_uuid()) $$,
  'P0002', 'notification not found', 'nor messages that aren''t there');

-- ── No limit · no live subscription ────────────────────────────────────────
-- T2 with no SMS limit, as on Enterprise.
update public.tenant_entitlements set limits = limits - 'sms_per_month' where tenant_id = pg_temp.id('t2');
select is(app_private.message_allowance(pg_temp.id('t2'), 'sms'), null::bigint, 'with no limit');
do $$ begin perform pg_temp.msg('n1', 't2'); perform pg_temp.msg('n2', 't2'); end $$;
select is(pg_temp.charge('n1') ->> 'to', 'allowance', 'every message is in the allowance');
select is(pg_temp.used('t2'), 1::bigint, 'and still counted');

update public.subscriptions set status = 'expired' where tenant_id = pg_temp.id('t2');
select is(pg_temp.charge('n2'), '{"charged": false, "reason": "subscription"}'::jsonb,
  'nothing is sent once the subscription has expired');
select is(pg_temp.paused('t2'), 0::bigint, 'and that is not about the allowance');
update public.subscriptions set status = 'trialing' where tenant_id = pg_temp.id('t2');
update public.tenants set status = 'suspended' where id = pg_temp.id('t2');
select is(pg_temp.charge('n2') ->> 'reason', 'subscription', 'nor while the business is suspended');

-- ── What the business sees ─────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007903', 'aal1'); end $$;
select results_eq(
  $$ select e ->> 'channel', (e ->> 'used')::int, (e ->> 'allowance')::int, (e ->> 'credits')::int
     from jsonb_array_elements(public.notification_settings(pg_temp.id('t1'))) e $$,
  $$ values ('email', null::int, null::int, null::int), ('sms', 2, 2, 1), ('whatsapp', 0, 0, 0) $$,
  'the business sees what it used this month, its allowance and its credits');
select ok(
  (select count(*) from public.messaging_credits) = 1
    and (select count(*) from public.messaging_credit_entries) = 4,
  'the owner reads the credits and their history');
select throws_ok($$ update public.messaging_credits set balance = 1000 $$,
  '42501', null, 'but cannot change them');
select throws_ok($$ select public.admin_messaging_credits(pg_temp.id('t1')) $$,
  '42501', null, 'owners are not platform admins');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007904', 'aal1'); end $$;
select ok(
  (select count(*) from public.messaging_credits) = 0
    and (select count(*) from public.messaging_credit_entries) = 0,
  'another business sees none of it');
reset role;

-- ── Super Admin ────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007902'); end $$;
select results_eq(
  $$ select b ->> 'channel', (b ->> 'balance')::int, (b ->> 'used_this_month')::int
     from jsonb_array_elements(public.admin_messaging_credits(pg_temp.id('t1')) -> 'balances') b $$,
  $$ values ('sms', 1, 1), ('whatsapp', 0, 0) $$,
  'a Support Admin sees the balances and the credits used this month');
select results_eq(
  $$ select g ->> 'channel', (g ->> 'amount')::int, g ->> 'reason', g ->> 'by'
     from jsonb_array_elements(public.admin_messaging_credits(pg_temp.id('t1')) -> 'grants') g $$,
  $$ values ('sms', 2, 'Paid by bank transfer', 'p@example.com') $$,
  'and what was added, why and by whom');
select throws_ok(
  $$ select public.admin_grant_messaging_credits(pg_temp.id('t1'), 'sms', 5, 'More please') $$,
  '42501', null, 'but cannot add credits');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007901'); end $$;
select throws_ok($$ select public.admin_grant_messaging_credits(pg_temp.id('t1'), 'sms', 5, ' ') $$,
  'MZ011', 'give a reason (3–500 characters)', 'a reason is required');
select throws_ok($$ select public.admin_grant_messaging_credits(pg_temp.id('t1'), 'push', 5, 'Top-up') $$,
  '22023', 'channel: use sms or whatsapp', 'credits are for SMS or WhatsApp');
select throws_ok($$ select public.admin_grant_messaging_credits(pg_temp.id('t1'), 'sms', 0, 'Top-up') $$,
  '22023', 'amount: add or take away 1 to 1,000,000 credits', 'not 0');
select throws_ok($$ select public.admin_grant_messaging_credits(pg_temp.id('t1'), 'sms', -2, 'Correction') $$,
  'MZ011', 'that would take the SMS credits below 0', 'never below 0');
select is(public.admin_grant_messaging_credits(pg_temp.id('t1'), 'sms', -1, 'Correction'), 0::bigint,
  'credits can be taken away');
select throws_ok($$ select public.admin_grant_messaging_credits(gen_random_uuid(), 'sms', 1, 'Top-up') $$,
  'P0002', 'business not found', 'of a business that exists');
reset role;

select results_eq(
  $$ select actor_id, entity_type, entity_id, changes ->> 'amount', changes ->> 'balance', changes ->> 'reason'
     from audit.logs
     where tenant_id = pg_temp.id('t1') and action = 'messaging_credits.granted'
     order by (changes ->> 'amount')::int $$,
  $$ values ('00000000-0000-0000-0000-000000007901'::uuid, 'messaging_credits', 'sms', '-1', '0', 'Correction'),
            ('00000000-0000-0000-0000-000000007901'::uuid, 'messaging_credits', 'sms', '2', '2',
             'Paid by bank transfer') $$,
  'every change by a Super Admin is audited');

select * from finish();
rollback;
