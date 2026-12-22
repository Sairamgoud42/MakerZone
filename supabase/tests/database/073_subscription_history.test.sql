-- Task 9.8: the subscription history (migration 20261222090000_subscription_history).
-- What it shows, grouped by moment, who made each change, pages, and who may see it.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(33);

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000007301', 'owner@example.com', now()),
  ('00000000-0000-0000-0000-000000007302', 'staff@example.com', now()),
  ('00000000-0000-0000-0000-000000007303', 'other@example.com', now()),
  ('00000000-0000-0000-0000-000000007304', 'admin@example.com', now());
update public.profiles set full_name = 'Asha Owner' where user_id = '00000000-0000-0000-0000-000000007301';
update public.profiles set full_name = 'Sam Staff' where user_id = '00000000-0000-0000-0000-000000007302';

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
-- What the history returned, by name.
create temp table h (name text primary key, body jsonb);
grant select, insert on h to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007301'); end $$;
insert into ids values ('alpha', public.provision_tenant('history-alpha', 'Alpha', 'Alpha', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007303'); end $$;
insert into ids values ('beta', public.provision_tenant('history-beta', 'Beta', 'Beta', 'salon'));
reset role;

create function pg_temp.t(p_name text) returns uuid language sql as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.t(text) to authenticated;
create function pg_temp.sub(p_name text) returns uuid language sql as $$
  select id from public.subscriptions where tenant_id = pg_temp.t(p_name) order by created_at desc limit 1
$$;
create function pg_temp.plan(p_key text) returns uuid language sql as $$
  select id from platform.plans where key = p_key
$$;
create function pg_temp.plan_name(p_key text) returns text language sql as $$
  select name from platform.plans where key = p_key
$$;
-- Moment i (0: the newest) of a result.
create function pg_temp.m(p_name text, p_index integer) returns jsonb language sql as $$
  select body -> 'moments' -> p_index from h where name = p_name
$$;
create function pg_temp.moments(p_name text) returns integer language sql as $$
  select jsonb_array_length(body -> 'moments') from h where name = p_name
$$;

-- A staff member of alpha, who can't see the subscription.
insert into public.tenant_users (tenant_id, user_id, is_owner, all_branches, joined_at)
values (pg_temp.t('alpha'), '00000000-0000-0000-0000-000000007302', false, true, now());
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select tu.tenant_id, tu.id, r.id
from public.tenant_users tu join public.roles r on r.tenant_id = tu.tenant_id and r.key = 'staff'
where tu.tenant_id = pg_temp.t('alpha') and tu.user_id = '00000000-0000-0000-0000-000000007302';

-- ── Alpha's history ────────────────────────────────────────────────────────
-- The whole test is one transaction, so now() is the moment alpha was set up
-- (its subscription started, by the owner). The rest follows an hour apart.

-- +1h: MakerZone extended the trial (someone who isn't a member).
insert into public.subscription_events
  (tenant_id, subscription_id, event_type, from_status, to_status, payload, actor_id, created_at)
values (pg_temp.t('alpha'), pg_temp.sub('alpha'), 'trial_extended', 'trialing', 'trialing',
        jsonb_build_object('days', 7, 'before', '2027-01-03T00:00:00+00:00',
                           'after', '2027-01-10T00:00:00+00:00', 'reason', 'Pilot business'),
        '00000000-0000-0000-0000-000000007304', now() + interval '1 hour');

-- +2h: a payment through Razorpay (a webhook): the payment, its invoice, and what it changed.
insert into public.subscription_payments
  (tenant_id, subscription_id, provider, provider_payment_id, amount, currency, method,
   period_start, period_end, paid_at, created_at)
values (pg_temp.t('alpha'), pg_temp.sub('alpha'), 'razorpay', 'pay_hist_1', 1178.82, 'INR', 'upi',
        now() + interval '2 hours', now() + interval '2 hours' + interval '1 month',
        now() + interval '2 hours', now() + interval '2 hours');
insert into public.subscription_invoices
  (tenant_id, kind, number, financial_year, sequence, issue_date, payment_id, seller, buyer,
   place_of_supply, supply, sac_code, lines, currency, subtotal, tax_rate, cgst, sgst, tax_total, total)
select sp.tenant_id, 'invoice', 'MZ/26-27/07301', '2026-27', 7301, current_date, sp.id, '{}', '{}',
       '29', 'intra', '998315', '[{"description": "Growth plan, monthly subscription", "amount": 999}]',
       'INR', 999, 18, 89.91, 89.91, 179.82, 1178.82
from public.subscription_payments sp where sp.provider_payment_id = 'pay_hist_1';
insert into public.subscription_events
  (tenant_id, subscription_id, event_type, from_status, to_status, payload, actor_id, created_at)
values
  (pg_temp.t('alpha'), pg_temp.sub('alpha'), 'status_changed', 'trialing', 'active',
   jsonb_build_object('plan_id', pg_temp.plan('growth'), 'previous_plan_id', pg_temp.plan('starter'),
                      'billing_cycle', 'monthly', 'cancel_at_period_end', false),
   null, now() + interval '2 hours'),
  (pg_temp.t('alpha'), pg_temp.sub('alpha'), 'payment_received', 'active', 'active',
   jsonb_build_object('provider', 'razorpay', 'payment_id', 'pay_hist_1', 'amount', 1178.82,
                      'kind', 'subscribed', 'period_end', now() + interval '2 hours' + interval '1 month'),
   null, now() + interval '2 hours');

-- +3h: a refund of part of it, sent, with its credit note.
insert into public.subscription_refunds
  (tenant_id, payment_id, amount, currency, provider, status, provider_refund_id, processed_at, created_at)
select sp.tenant_id, sp.id, 100, 'INR', 'razorpay', 'processed', 'rfnd_hist_1',
       now() + interval '3 hours', now() + interval '3 hours'
from public.subscription_payments sp where sp.provider_payment_id = 'pay_hist_1';
insert into public.subscription_invoices
  (tenant_id, kind, number, financial_year, sequence, issue_date, payment_id, refund_id, invoice_id,
   seller, buyer, place_of_supply, supply, sac_code, lines, currency, subtotal, tax_rate, cgst, sgst,
   tax_total, total)
select sr.tenant_id, 'credit_note', 'MZCN/26-27/7301', '2026-27', 7301, current_date, sr.payment_id, sr.id,
       si.id, '{}', '{}', '29', 'intra', '998315', '[{"description": "Unused days", "amount": 84.75}]',
       'INR', 84.75, 18, 7.62, 7.63, 15.25, 100
from public.subscription_refunds sr
join public.subscription_invoices si on si.payment_id = sr.payment_id and si.kind = 'invoice'
where sr.provider_refund_id = 'rfnd_hist_1';

-- +4h: the owner authorised a move to Starter, yearly, from 1 February.
insert into public.subscription_changes
  (tenant_id, kind, plan_id, billing_cycle, lines, subtotal, tax_rate, tax_amount, total, status,
   starts_at, authorized_at, created_by)
values (pg_temp.t('alpha'), 'scheduled', pg_temp.plan('starter'), 'yearly',
        '[{"type": "plan", "key": "starter", "name": "Starter", "amount": 4990}]', 4990, 18, 898.2, 5888.2,
        'pending', '2027-02-01T00:00:00+00:00', now() + interval '4 hours',
        '00000000-0000-0000-0000-000000007301');

-- +5h: an add-on from the Super Admin console, by an admin who is also a member.
insert into public.subscription_events
  (tenant_id, subscription_id, event_type, from_status, to_status, payload, actor_id, created_at)
values (pg_temp.t('alpha'), pg_temp.sub('alpha'), 'addon_added', 'active', 'active',
        jsonb_build_object('module', 'inventory', 'unit_amount', 499, 'reason', 'Asked for it'),
        '00000000-0000-0000-0000-000000007301', now() + interval '5 hours');

-- +6h: the staff member cancelled.
insert into public.subscription_events
  (tenant_id, subscription_id, event_type, from_status, to_status, payload, actor_id, created_at)
values (pg_temp.t('alpha'), pg_temp.sub('alpha'), 'cancel_scheduled', 'active', 'active',
        jsonb_build_object('plan_id', pg_temp.plan('growth'), 'previous_plan_id', pg_temp.plan('growth'),
                           'billing_cycle', 'monthly', 'cancel_at_period_end', true),
        '00000000-0000-0000-0000-000000007302', now() + interval '6 hours');

-- ── Who may call it ────────────────────────────────────────────────────────
select ok(has_function_privilege('authenticated', 'public.subscription_history(uuid, timestamptz, integer)',
                                 'execute'), 'members can call it');
select ok(not has_function_privilege('anon', 'public.subscription_history(uuid, timestamptz, integer)',
                                     'execute'), 'visitors can''t');

-- ── What the owner sees ────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007301'); end $$;
insert into h values
  ('all', public.subscription_history(pg_temp.t('alpha'), null, 100)),
  ('p1', public.subscription_history(pg_temp.t('alpha'), null, 3));
insert into h select 'p2', public.subscription_history(pg_temp.t('alpha'),
  (select (body ->> 'next_before')::timestamptz from h where name = 'p1'), 3);
insert into h select 'p3', public.subscription_history(pg_temp.t('alpha'),
  (select (body ->> 'next_before')::timestamptz from h where name = 'p2'), 3);
reset role;

select is(pg_temp.moments('all'), 7, 'one row per moment: the start and the six changes after it');
select is((select body -> 'next_before' from h where name = 'all'), 'null'::jsonb, 'all on one page');
select is((select body ->> 'timezone' from h where name = 'all'),
          (select coalesce(timezone, 'Asia/Kolkata') from public.tenant_settings where tenant_id = pg_temp.t('alpha')),
          'with the business''s time zone');
select is((select array_agg(pg_temp.m('all', i) -> 'entries' -> 0 ->> 'type' order by i)
           from generate_series(0, 5) i),
          array['cancel_scheduled', 'addon_added', 'change_scheduled', 'refund', 'payment_received',
                'trial_extended'],
          'newest first');

-- The start: by the owner, who is looking.
select is(pg_temp.m('all', 6) -> 'actor',
          '{"kind": "member", "name": "Asha Owner", "is_you": true}'::jsonb, 'the owner started it');
select ok((pg_temp.m('all', 6) -> 'entries') @> jsonb_build_array(jsonb_build_object(
            'type', 'created', 'to_status', 'trialing', 'plan', pg_temp.plan_name('starter'))),
          'on the Starter trial');

-- MakerZone's trial extension, without its internal reason.
select is(pg_temp.m('all', 5) -> 'actor', '{"kind": "makerzone"}'::jsonb, 'MakerZone extended the trial');
select is((pg_temp.m('all', 5) -> 'entries' -> 0 ->> 'until')::timestamptz, '2027-01-10T00:00:00+00'::timestamptz,
          'until the new end');
select ok((select body::text not like '%Pilot business%' and body::text not like '%Asked for it%'
           from h where name = 'all'), 'Super Admin reasons stay internal');

-- The payment and what it changed: one moment, automatic.
select is(pg_temp.m('all', 4) -> 'actor', '{"kind": "automatic"}'::jsonb, 'a webhook paid it');
select is((select array_agg(e ->> 'type' order by o)
           from jsonb_array_elements(pg_temp.m('all', 4) -> 'entries') with ordinality x(e, o)),
          array['payment_received', 'status_changed'], 'the payment, then what it changed');
select is((select jsonb_build_object('amount', e -> 'amount', 'currency', e -> 'currency', 'method', e -> 'method',
                                     'renewal', e -> 'renewal', 'number', e -> 'document' -> 'number')
           from (select pg_temp.m('all', 4) -> 'entries' -> 0 as e) x),
          '{"amount": 1178.82, "currency": "INR", "method": "upi", "renewal": false, "number": "MZ/26-27/07301"}'::jsonb,
          'the payment with its invoice');
select is((pg_temp.m('all', 4) -> 'entries' -> 0 -> 'document' ->> 'id')::uuid,
          (select id from public.subscription_invoices where number = 'MZ/26-27/07301'), 'linked by id');
select is((pg_temp.m('all', 4) -> 'entries' -> 0 ->> 'until')::timestamptz,
          now() + interval '2 hours' + interval '1 month', 'and the end of the period it paid for');
select is((select jsonb_build_object('from', e -> 'from_status', 'to', e -> 'to_status', 'plan', e -> 'plan',
                                     'previous', e -> 'previous_plan', 'cycle', e -> 'billing_cycle')
           from (select pg_temp.m('all', 4) -> 'entries' -> 1 as e) x),
          jsonb_build_object('from', 'trialing', 'to', 'active', 'plan', pg_temp.plan_name('growth'),
                             'previous', pg_temp.plan_name('starter'), 'cycle', 'monthly'),
          'the status and plan it changed, by name');

-- The refund and its credit note.
select is((select jsonb_build_object('actor', m -> 'actor', 'amount', e -> 'amount', 'status', e -> 'status',
                                     'number', e -> 'document' -> 'number')
           from (select pg_temp.m('all', 3) as m, pg_temp.m('all', 3) -> 'entries' -> 0 as e) x),
          '{"actor": {"kind": "automatic"}, "amount": 100, "status": "processed", "number": "MZCN/26-27/7301"}'::jsonb,
          'the refund, sent, with its credit note');

-- The change authorised for later.
select is(pg_temp.m('all', 2) -> 'actor',
          '{"kind": "member", "name": "Asha Owner", "is_you": true}'::jsonb, 'the owner authorised it');
select is((select jsonb_build_object('plan', e -> 'plan', 'cycle', e -> 'billing_cycle', 'amount', e -> 'amount',
                                     'status', e -> 'status', 'starts', (e ->> 'until')::timestamptz)
           from (select pg_temp.m('all', 2) -> 'entries' -> 0 as e) x),
          jsonb_build_object('plan', pg_temp.plan_name('starter'), 'cycle', 'yearly', 'amount', 5888.2,
                             'status', 'pending', 'starts', '2027-02-01T00:00:00+00'::timestamptz),
          'the plan, its price and when it starts');

-- An add-on is MakerZone's, even by an admin who is a member.
select is(pg_temp.m('all', 1) -> 'actor', '{"kind": "makerzone"}'::jsonb, 'add-ons are MakerZone''s');
select is(pg_temp.m('all', 1) -> 'entries' -> 0 ->> 'module',
          coalesce((select name from platform.modules where key = 'inventory'), 'inventory'), 'the module by name');

-- The cancellation: by another member, by name.
select is(pg_temp.m('all', 0) -> 'actor',
          '{"kind": "member", "name": "Sam Staff", "is_you": false}'::jsonb, 'another member, by name');

-- ── Pages ──────────────────────────────────────────────────────────────────
select is((select array[pg_temp.moments('p1'), pg_temp.moments('p2'), pg_temp.moments('p3')]), array[3, 3, 1],
          'three pages of three');
select is((select (body ->> 'next_before')::timestamptz from h where name = 'p1'), now() + interval '4 hours',
          'the next page starts before the last moment shown');
select is((select body -> 'next_before' from h where name = 'p3'), 'null'::jsonb, 'the last page says so');
select is((select array_agg(m ->> 'at' order by p.name, o)
           from h p cross join lateral jsonb_array_elements(p.body -> 'moments') with ordinality x(m, o)
           where p.name in ('p1', 'p2', 'p3')),
          (select array_agg(m ->> 'at' order by o)
           from h p cross join lateral jsonb_array_elements(p.body -> 'moments') with ordinality x(m, o)
           where p.name = 'all'),
          'together, the pages are the whole history');

-- ── Other people ───────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007303'); end $$;
insert into h select 'beta', public.subscription_history(pg_temp.t('beta'), null, 100);
select throws_ok($$ select public.subscription_history(pg_temp.t('alpha'), null, 30) $$,
                 '42501', null, 'another business''s owner can''t see it');
reset role;
select is(pg_temp.moments('beta'), 1, 'each business sees only its own');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007302'); end $$;
select throws_ok($$ select public.subscription_history(pg_temp.t('alpha'), null, 30) $$,
                 '42501', null, 'nor a member who can''t see the subscription');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007301'); end $$;
select throws_ok($$ select public.subscription_history(pg_temp.t('alpha'), null, 0) $$,
                 '22023', null, 'at least one moment a page');
select throws_ok($$ select public.subscription_history(pg_temp.t('alpha'), null, 101) $$,
                 '22023', null, 'at most 100');
reset role;

do $$ begin
  perform set_config('request.jwt.claims', '{"role": "authenticated"}', true);
  perform set_config('role', 'authenticated', true);
end $$;
select throws_ok($$ select public.subscription_history(pg_temp.t('alpha'), null, 30) $$,
                 '28000', null, 'signed in first');
reset role;

select * from finish();
rollback;
