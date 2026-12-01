-- Task 5.8: subscription and usage page (migration 20261201160000_subscription_overview).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(13);

-- A owns T1 (Growth) · S is staff in T1 · B owns T2
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000003501', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000003502', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000003503', 's@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create temp table overview (o jsonb);
grant select, insert, delete on overview to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003501'); end $$;
insert into ids values ('t1', public.provision_tenant('so-one', 'One', 'One', 'salon', 'growth'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003502'); end $$;
insert into ids values ('t2', public.provision_tenant('so-two', 'Two', 'Two', 'clinic'));
reset role;

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at)
select '00000000-0000-0000-0000-00000000a503'::uuid, id, '00000000-0000-0000-0000-000000003503'::uuid, true, now()
from ids where name = 't1';
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000a503'::uuid, r.id
from public.roles r where r.tenant_id = (select id from ids where name = 't1') and r.key = 'staff';

select function_privs_are('public', 'subscription_overview', array['uuid'], 'anon', array[]::text[],
  'anon cannot read a subscription');

-- ── The owner's view ───────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003501'); end $$;
insert into overview select public.subscription_overview((select id from ids where name = 't1'));
select ok(
  (select o -> 'plan' ->> 'key' = 'growth' and o -> 'subscription' ->> 'status' = 'trialing'
          and o -> 'subscription' ->> 'trial_ends_at' is not null from overview),
  'plan and trial status');
select ok(
  (select (o -> 'price' ->> 'amount')::numeric = 999 and o -> 'price' ->> 'currency' = 'INR' from overview),
  'the monthly price of the plan');
select ok(
  (select o -> 'plan_modules' @> '["appointments", "crm", "reporting"]'::jsonb from overview),
  'the modules the plan includes');
select ok(
  (select exists (select 1 from jsonb_array_elements(o -> 'limits') l
                  where l ->> 'metric' = 'users' and (l ->> 'used')::int = 2
                    and (l ->> 'hard')::int = 10 and (l ->> 'soft')::int = 8
                    and not (l ->> 'overridden')::boolean)
   from overview),
  'users: used against the soft and hard limits');
select ok(
  (select exists (select 1 from jsonb_array_elements(o -> 'limits') l
                  where l ->> 'metric' = 'branches' and (l ->> 'used')::int = 1 and (l ->> 'hard')::int = 2)
   from overview),
  'branches: used against the limit');
select is((select jsonb_typeof(o -> 'addons') from overview), 'array', 'add-ons are a list');
select is((select jsonb_typeof(o -> 'events') from overview), 'array', 'recent changes are a list');
reset role;

-- A Super Admin override and an add-on show up.
insert into public.tenant_limit_overrides (tenant_id, metric_key, hard_limit, reason)
select id, 'users', 15, 'test' from ids where name = 't1';
do $$ begin perform app_private.recompute_entitlements((select id from ids where name = 't1')); end $$;
insert into public.subscription_items (tenant_id, subscription_id, item_type, ref_key, unit_amount)
select s.tenant_id, s.id, 'module', 'inventory', 499
from public.subscriptions s where s.tenant_id = (select id from ids where name = 't1');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003501'); end $$;
delete from overview;
insert into overview select public.subscription_overview((select id from ids where name = 't1'));
select ok(
  (select exists (select 1 from jsonb_array_elements(o -> 'limits') l
                  where l ->> 'metric' = 'users' and (l ->> 'hard')::int = 15 and (l ->> 'overridden')::boolean)
   from overview),
  'an override raises the limit and is marked');
select ok(
  (select o -> 'addons' @> '[{"type": "module", "ref_key": "inventory", "quantity": 1}]'::jsonb from overview),
  'add-on modules are listed');
reset role;

-- ── Who may see it ─────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003503'); end $$;
select throws_ok(
  $$ select public.subscription_overview((select id from ids where name = 't1')) $$,
  '42501', null, 'staff (no subscription.view) cannot see the subscription');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003502'); end $$;
select throws_ok(
  $$ select public.subscription_overview((select id from ids where name = 't1')) $$,
  '42501', null, 'another business cannot see it');
select ok(
  (select public.subscription_overview((select id from ids where name = 't2')) -> 'plan' ->> 'key' = 'starter'),
  'each owner sees their own');
reset role;

select * from finish();
rollback;
