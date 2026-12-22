-- Task 4.2: admin_dashboard() (migration 20261201063233_admin_dashboard; MRR, churn and
-- failed payments as redefined by 20261223090000_admin_revenue, tested further in 074).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(12);

-- P is a Super Admin · A, B, C own businesses
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000002101', 'p@example.com', now()),
  ('00000000-0000-0000-0000-000000002102', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000002103', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000002104', 'c@example.com', now());
insert into platform.platform_admins (user_id, role) values ('00000000-0000-0000-0000-000000002101', 'super_admin');

create function pg_temp.login(p_user uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002102'); end $$;
insert into ids values ('a', public.provision_tenant('dash-a', 'A', 'Alpha', 'salon', 'growth'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002103'); end $$;
insert into ids values ('b', public.provision_tenant('dash-b', 'B', 'Beta', 'clinic', 'professional'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002104'); end $$;
insert into ids values ('c', public.provision_tenant('dash-c', 'C', 'Gamma', 'spa'));
reset role;

-- A pays monthly (Growth), B pays yearly (Professional), C is a suspended trial ending in 3 days.
update public.subscriptions set status = 'active', billing_cycle = 'monthly'
where tenant_id = (select id from ids where name = 'a');
update public.subscriptions set status = 'active', billing_cycle = 'yearly'
where tenant_id = (select id from ids where name = 'b');
update public.subscriptions set trial_ends_at = now() + interval '3 days'
where tenant_id = (select id from ids where name = 'c');
update public.tenants set status = 'suspended' where id = (select id from ids where name = 'c');
-- One transaction, one now(): spread the sign-ups so "newest first" is defined.
update public.tenants t set created_at = now() - (case i.name when 'a' then 3 when 'b' then 2 else 1 end) * interval '1 minute'
from ids i where t.id = i.id;

create temp table expected as
select
  (select amount from platform.plan_prices pp join platform.plans p on p.id = pp.plan_id
   where p.key = 'growth' and pp.billing_cycle = 'monthly' and pp.valid_to is null) as growth_monthly,
  (select amount from platform.plan_prices pp join platform.plans p on p.id = pp.plan_id
   where p.key = 'professional' and pp.billing_cycle = 'yearly' and pp.valid_to is null) as pro_yearly;
-- What they are charged, as assigning the plan or paying for it sets it (Task 9.9: MRR
-- comes from the subscription's items).
update public.subscription_items si set unit_amount = case s.tenant_id
    when (select id from ids where name = 'a') then (select growth_monthly from expected)
    else (select pro_yearly from expected) end
from public.subscriptions s
where s.id = si.subscription_id and si.item_type = 'plan'
  and s.tenant_id in (select id from ids where name in ('a', 'b'));

-- ── Access ─────────────────────────────────────────────────────────────────
select function_privs_are('public', 'admin_dashboard', array[]::text[], 'anon', array[]::text[],
  'anon has no dashboard');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002102', 'aal2'); end $$;
select throws_ok($$ select public.admin_dashboard() $$, '42501', null, 'business owners cannot see it');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002101', 'aal1'); end $$;
select throws_ok($$ select public.admin_dashboard() $$, '42501', null, 'a platform admin needs MFA first');
reset role;

-- ── Numbers (Super Admin with MFA) ─────────────────────────────────────────
create temp table d (j jsonb);
grant select, insert on d to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002101', 'aal2'); end $$;
insert into d select public.admin_dashboard();
reset role;

select is((select j -> 'businesses' from d),
  '{"total": 3, "active": 2, "suspended": 1, "closed": 0}'::jsonb, 'businesses by status');
select results_eq(
  $$ select (j -> 'subscriptions' ->> 'active')::int, (j -> 'subscriptions' ->> 'trialing')::int,
            (j -> 'subscriptions' ->> 'trials_ending_7d')::int from d $$,
  $$ values (2, 1, 1) $$, 'subscriptions by status and trials ending soon');
select is((select (j -> 'revenue' ->> 'mrr')::numeric from d),
  (select round(growth_monthly + pro_yearly / 12, 2) from expected),
  'MRR: monthly price + yearly price / 12');
select is((select (j -> 'revenue' ->> 'arr')::numeric from d),
  (select round(growth_monthly * 12 + pro_yearly, 2) from expected), 'ARR');
select is((select (j -> 'revenue' ->> 'paying')::int from d), 2, 'trials do not count as paying');
select results_eq(
  $$ select (j -> 'growth' ->> 'signups_7d')::int, jsonb_array_length(j -> 'growth' -> 'signups_daily'),
            (select sum((x ->> 'count')::int)::int from jsonb_array_elements(j -> 'growth' -> 'signups_daily') x) from d $$,
  $$ values (3, 30, 3) $$, 'sign-ups: totals and a 30-day daily series');
select is((select j -> 'billing' from d), '{"failed_payments_30d": 0, "open_tickets": null}'::jsonb,
  'failed payments are counted (Task 9.9); open tickets aren''t tracked yet: null, not zero');
select is((select (j -> 'health' ->> 'notifications_overdue')::int from d), 0, 'health counters are present');
select results_eq(
  $$ select r ->> 'display_name', r ->> 'plan_key' from d, jsonb_array_elements(j -> 'recent_businesses') r $$,
  $$ values ('Gamma', 'starter'), ('Beta', 'professional'), ('Alpha', 'growth') $$,
  'recent businesses, newest first, with their plan');

select * from finish();
rollback;
