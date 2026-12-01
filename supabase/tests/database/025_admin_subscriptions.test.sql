-- Task 4.6: manual subscriptions (migration 20261201080641_admin_subscriptions).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(22);

-- P Super Admin · S Support Admin · O owns a Starter trial business
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000002501', 'p@example.com', now()),
  ('00000000-0000-0000-0000-000000002502', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000002503', 'o@example.com', now());
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000002501', 'super_admin'),
  ('00000000-0000-0000-0000-000000002502', 'support_admin');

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
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002503', 'aal1'); end $$;
insert into ids values ('t', public.provision_tenant('subs-one', 'O', 'O', 'salon'));
reset role;

create function pg_temp.sub() returns public.subscriptions language sql as $$
  select * from public.subscriptions where tenant_id = (select id from ids where name = 't')
  order by status in ('expired', 'closed'), created_at desc limit 1
$$;
create function pg_temp.entitled(p_module text) returns boolean language sql as $$
  select exists (select 1 from public.tenant_entitlements
                 where tenant_id = (select id from ids where name = 't') and module_key = p_module)
$$;
create temp table before_trial as select (pg_temp.sub()).trial_ends_at as at;

-- ── Access ─────────────────────────────────────────────────────────────────
select function_privs_are('public', 'admin_assign_plan', array['uuid', 'text', 'text', 'text'], 'anon', array[]::text[],
  'anon cannot assign plans');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002502'); end $$;
select is((public.admin_get_subscription((select id from ids where name = 't')) -> 'subscription' ->> 'status'),
  'trialing', 'support admins see the subscription');
select throws_ok($$ select public.admin_extend_trial((select id from ids where name = 't'), 7, 'Asked nicely') $$,
  '42501', null, 'support admins cannot change it');
reset role;

-- ── Trial ──────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002501'); end $$;
select throws_ok($$ select public.admin_extend_trial((select id from ids where name = 't'), 7, '') $$,
  'MZ011', null, 'a reason is required');
select throws_ok($$ select public.admin_extend_trial((select id from ids where name = 't'), 0, 'Zero') $$,
  'MZ011', null, 'extend by at least a day');
select lives_ok($$ select public.admin_extend_trial((select id from ids where name = 't'), 10, 'Onboarding call ran late') $$,
  'a Super Admin extends the trial');
select throws_ok($$ select public.admin_comp_subscription((select id from ids where name = 't'), 30, 'Goodwill') $$,
  'MZ008', null, 'a trial is extended, not comped');
reset role;
select is((pg_temp.sub()).trial_ends_at, (select at + interval '10 days' from before_trial),
  'the trial ends 10 days later');
select ok(exists (select 1 from public.subscription_events where event_type = 'trial_extended'
                  and payload ->> 'reason' = 'Onboarding call ran late'
                  and actor_id = '00000000-0000-0000-0000-000000002501'),
  'the extension is in the subscription history with its reason and admin');

-- ── Assign a plan ──────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002501'); end $$;
select throws_ok($$ select public.admin_assign_plan((select id from ids where name = 't'), 'nope', 'monthly', 'Upgrade') $$,
  'P0002', null, 'unknown plans are rejected');
select lives_ok($$ select public.admin_assign_plan((select id from ids where name = 't'), 'growth', 'monthly', 'Paid by bank transfer') $$,
  'a Super Admin assigns Growth');
reset role;
select results_eq(
  $$ select s.status, p.key, s.billing_cycle from public.subscriptions s join platform.plans p on p.id = s.plan_id
     where s.id = (pg_temp.sub()).id $$,
  $$ values ('active', 'growth', 'monthly') $$, 'the trial became a paid Growth subscription');
select is(
  (select unit_amount from public.subscription_items where subscription_id = (pg_temp.sub()).id and item_type = 'plan'),
  (select amount from platform.plan_prices pp join platform.plans p on p.id = pp.plan_id
   where p.key = 'growth' and pp.billing_cycle = 'monthly' and pp.valid_to is null),
  'the agreed price is recorded');
select ok(pg_temp.entitled('crm'), 'Growth modules are available at once');
select ok(exists (select 1 from audit.logs where action = 'subscription.plan_assigned'
                  and changes ->> 'reason' = 'Paid by bank transfer'), 'assigning is audited');

-- ── Add-ons ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002501'); end $$;
select throws_ok($$ select public.admin_set_addon((select id from ids where name = 't'), 'crm', true, 'Extra') $$,
  'MZ011', null, 'a module the plan includes is not an add-on');
select lives_ok($$ select public.admin_set_addon((select id from ids where name = 't'), 'inventory', true, 'Trial of stock') $$,
  'an add-on module');
reset role;
select ok(pg_temp.entitled('inventory'), 'the add-on is available at once');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002501'); end $$;
select lives_ok($$ select public.admin_set_addon((select id from ids where name = 't'), 'inventory', false, 'Trial over') $$,
  'and removed again');
reset role;
select ok(not pg_temp.entitled('inventory'), 'the add-on is gone');

-- ── Comp ───────────────────────────────────────────────────────────────────
update public.subscriptions set status = 'grace', grace_ends_at = now() + interval '3 days'
where id = (pg_temp.sub()).id;
create temp table before_comp as select (pg_temp.sub()).current_period_end as at;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002501'); end $$;
select lives_ok($$ select public.admin_comp_subscription((select id from ids where name = 't'), 30, 'Outage credit') $$,
  'a Super Admin comps 30 days');
reset role;
select results_eq(
  $$ select status, grace_ends_at is null, current_period_end from public.subscriptions where id = (pg_temp.sub()).id $$,
  $$ select 'active'::text, true, at + interval '30 days' from before_comp $$,
  'a comp makes the subscription active again and adds the days');

select * from finish();
rollback;
