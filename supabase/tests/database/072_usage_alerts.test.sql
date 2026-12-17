-- Task 9.7: usage alerts (migration 20261221090000_usage_alerts). Which limits
-- raise an alert, when it resolves, and when the owners are told.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(34);

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000007201', 'alpha@example.com', now()),
  ('00000000-0000-0000-0000-000000007202', 'beta@example.com', now()),
  ('00000000-0000-0000-0000-000000007203', 'staff@example.com', now());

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

-- Starter trials: 500 appointments a month (warning at 400), no SMS (0), one branch.
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007201'); end $$;
insert into ids values ('alpha', public.provision_tenant('usage-alpha', 'Alpha', 'Alpha', 'salon'));
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007202'); end $$;
insert into ids values
  ('beta', public.provision_tenant('usage-beta', 'Beta', 'Beta', 'salon')),
  ('frozen', public.provision_tenant('usage-frozen', 'Frozen', 'Frozen', 'salon'));
reset role;

create function pg_temp.t(p_name text) returns uuid language sql as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.t(text) to authenticated;
-- Customers: warning at 2, limit at 3, for every business here.
create function pg_temp.limit_customers(p_name text, p_soft bigint, p_hard bigint) returns void language plpgsql as $$
begin
  insert into public.tenant_limit_overrides (tenant_id, metric_key, soft_limit, hard_limit, reason)
  values (pg_temp.t(p_name), 'customers', p_soft, p_hard, 'test')
  on conflict (tenant_id, metric_key) do update set soft_limit = excluded.soft_limit, hard_limit = excluded.hard_limit;
  perform app_private.recompute_entitlements(pg_temp.t(p_name));
end;
$$;
create function pg_temp.customers(p_name text, p_count integer) returns void language sql as $$
  insert into public.customers (tenant_id, full_name)
  select pg_temp.t(p_name), p_name || ' customer ' || g from generate_series(1, p_count) g
$$;
-- Open alerts: metric/level/period.
create function pg_temp.open_alerts(p_name text) returns text[] language sql as $$
  select coalesce(array_agg(metric_key || '/' || level || '/' || period order by metric_key, level), '{}')
  from public.usage_alerts where tenant_id = pg_temp.t(p_name) and resolved_at is null
$$;
-- The usage messages queued for a business: event:channel, one per message.
create function pg_temp.messages(p_name text, p_metric text default null) returns text[] language sql as $$
  select coalesce(array_agg(n.event_key || ':' || n.channel order by n.event_key, n.channel), '{}')
  from public.notifications n
  where n.tenant_id = pg_temp.t(p_name) and n.event_key like 'usage.%'
    and (p_metric is null or n.dedupe_key in (
      select 'usage:' || a.id || ':' || n.channel || ':' || n.recipient_user_id
      from public.usage_alerts a where a.tenant_id = n.tenant_id and a.metric_key = p_metric))
$$;
create function pg_temp.payload(p_name text, p_event text, p_metric text) returns jsonb language sql as $$
  select n.payload from public.notifications n
  join public.usage_alerts a on n.dedupe_key like 'usage:' || a.id || ':in_app:%'
  where n.tenant_id = pg_temp.t(p_name) and n.event_key = p_event and a.metric_key = p_metric
  order by n.created_at desc limit 1
$$;
create function pg_temp.run() returns jsonb language sql as $$ select public.check_usage_alerts() $$;

do $$ begin perform pg_temp.limit_customers(name, 2, 3) from ids; end $$;

-- ── Access ─────────────────────────────────────────────────────────────────
select function_privs_are('public', 'check_usage_alerts', array[]::text[],
  'authenticated', array[]::text[], 'only the server checks usage');
select is((select relrowsecurity from pg_class where oid = 'public.usage_alerts'::regclass),
  true, 'the alerts table has RLS on');
select table_privs_are('public', 'usage_alerts', 'authenticated', array['SELECT'],
  'signed-in users can only read alerts');

-- ── Wording ────────────────────────────────────────────────────────────────
select is(app_private.describe_limit('customers', 100000), '1,00,000 customers', 'counts as written in India');
select is(app_private.describe_limit('storage_bytes', 1073741824), '1 GB of file storage', 'bytes in their unit');
select is(app_private.describe_limit('transaction_value_per_month', 100000),
  '₹1,00,000 of transaction value per month', 'rupees in theirs');

-- ── The businesses ─────────────────────────────────────────────────────────
-- alpha: 2 customers (warning), 450 appointments this month (warning), no SMS
-- sent, one branch of one, a staff member besides the owner (2 users of 3).
-- beta: 3 customers (warning and limit). frozen: the same, but read-only.
do $$ begin
  perform pg_temp.customers('alpha', 2);
  perform pg_temp.customers('beta', 3);
  perform pg_temp.customers('frozen', 3);
end $$;
insert into public.usage_counters (tenant_id, metric_key, period, used) values
  (pg_temp.t('alpha'), 'appointments_per_month', app_private.usage_period(pg_temp.t('alpha')), 450),
  (pg_temp.t('alpha'), 'sms_per_month', app_private.usage_period(pg_temp.t('alpha')), 0);
insert into public.tenant_users (tenant_id, user_id, is_owner, all_branches, joined_at)
values (pg_temp.t('alpha'), '00000000-0000-0000-0000-000000007203', false, true, now());
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select tu.tenant_id, tu.id, r.id
from public.tenant_users tu join public.roles r on r.tenant_id = tu.tenant_id and r.key = 'staff'
where tu.tenant_id = pg_temp.t('alpha') and tu.user_id = '00000000-0000-0000-0000-000000007203';
update public.subscriptions set status = 'read_only', read_only_ends_at = now() + interval '20 days'
where tenant_id = pg_temp.t('frozen');

-- ── First run ──────────────────────────────────────────────────────────────
create temp table first_run as select pg_temp.run() as r;
select ok((select (r ->> 'checked')::int >= 2 and (r ->> 'raised')::int >= 4 and (r ->> 'notified')::int >= 3
           from first_run), 'the run says what it checked, raised and told');

select is(pg_temp.open_alerts('alpha'),
  array['appointments_per_month/warning/' || app_private.usage_period(pg_temp.t('alpha')), 'customers/warning/all'],
  'alpha: the warning levels reached (not SMS at 0 of 0, branches, or users)');
select is(pg_temp.open_alerts('beta'), array['customers/at_limit/all', 'customers/warning/all'],
  'beta: both levels of customers');
select is(pg_temp.open_alerts('frozen'), '{}'::text[], 'a read-only business gets no alerts');

select is(pg_temp.messages('alpha'),
  array['usage.warning:email', 'usage.warning:email', 'usage.warning:in_app', 'usage.warning:in_app'],
  'alpha''s owner is told about both, in the app and by email');
select is(pg_temp.messages('beta'), array['usage.at_limit:email', 'usage.at_limit:in_app'],
  'beta''s owner is told only of the limit, the highest level reached');
select is(
  (select array_agg(distinct n.recipient_user_id) from public.notifications n
   where n.tenant_id = pg_temp.t('alpha') and n.event_key like 'usage.%'),
  array['00000000-0000-0000-0000-000000007201'::uuid], 'only the owner, not the staff member');
select is(
  (select array_agg(level || '=' || notified order by level) from public.usage_alerts
   where tenant_id = pg_temp.t('beta')),
  array['at_limit=true', 'warning=false'], 'the alerts say which were told');

select is(pg_temp.payload('alpha', 'usage.warning', 'customers'),
  jsonb_build_object('plan_name', 'Starter', 'limit', '3 customers', 'used', '2',
                     'until', 'until you upgrade your plan', 'link', '/settings/subscription'),
  'the customers warning says the limit and the usage');
select is(pg_temp.payload('alpha', 'usage.warning', 'appointments_per_month') ->> 'used', '450 this month',
  'a monthly metric says it is this month');
select is(pg_temp.payload('alpha', 'usage.warning', 'appointments_per_month') ->> 'limit',
  '500 appointments per month', 'with the monthly limit');
select is(pg_temp.payload('beta', 'usage.at_limit', 'customers') ->> 'until', 'until you upgrade your plan',
  'the limit message says what lifts it');

-- ── Again: nothing new ─────────────────────────────────────────────────────
select is((select r - 'checked' from (select pg_temp.run() as r) x),
  '{"raised": 0, "resolved": 0, "notified": 0}'::jsonb, 'a second run changes nothing');

-- ── Down and up again ──────────────────────────────────────────────────────
update public.customers set deleted_at = now() where tenant_id = pg_temp.t('alpha')
  and full_name = 'alpha customer 2';
do $$ begin perform pg_temp.run(); end $$;
select is(pg_temp.open_alerts('alpha'),
  array['appointments_per_month/warning/' || app_private.usage_period(pg_temp.t('alpha'))],
  'a customer removed: the customers warning is resolved');
select ok((select resolved_at is not null from public.usage_alerts
           where tenant_id = pg_temp.t('alpha') and metric_key = 'customers'), 'with the time');

update public.customers set deleted_at = null where tenant_id = pg_temp.t('alpha');
do $$ begin perform pg_temp.run(); end $$;
select is(
  (select array_agg(notified order by resolved_at nulls last) from public.usage_alerts
   where tenant_id = pg_temp.t('alpha') and metric_key = 'customers'),
  array[true, false], 'back at the warning level: a new alert, but no message within the week');
select is(cardinality(pg_temp.messages('alpha', 'customers')), 2, 'still just the first message');

-- A week later the same again is told.
update public.customers set deleted_at = now() where tenant_id = pg_temp.t('alpha')
  and full_name = 'alpha customer 2';
do $$ begin perform pg_temp.run(); end $$;
update public.usage_alerts set triggered_at = now() - interval '8 days'
where tenant_id = pg_temp.t('alpha') and metric_key = 'customers' and notified;
update public.customers set deleted_at = null where tenant_id = pg_temp.t('alpha');
do $$ begin perform pg_temp.run(); end $$;
select is(
  (select notified from public.usage_alerts
   where tenant_id = pg_temp.t('alpha') and metric_key = 'customers' and resolved_at is null),
  true, 'after a week, reaching it again is told again');
select is(cardinality(pg_temp.messages('alpha', 'customers')), 4, 'in the app and by email');

-- ── A higher limit ─────────────────────────────────────────────────────────
do $$ begin perform pg_temp.limit_customers('beta', 10, 20); perform pg_temp.run(); end $$;
select is(pg_temp.open_alerts('beta'), '{}'::text[], 'a higher limit resolves both');

-- ── A new month ────────────────────────────────────────────────────────────
-- As if last month's alert were still open: it resolves, and this month's
-- counter (still past the warning level) raises its own, told again.
update public.usage_alerts set period = '2020-01'
where tenant_id = pg_temp.t('alpha') and metric_key = 'appointments_per_month' and resolved_at is null;
do $$ begin perform pg_temp.run(); end $$;
select is(
  (select array_agg(period || '=' || (resolved_at is null) || '/' || notified order by period)
   from public.usage_alerts where tenant_id = pg_temp.t('alpha') and metric_key = 'appointments_per_month'),
  array['2020-01=false/true', app_private.usage_period(pg_temp.t('alpha')) || '=true/true'],
  'last month''s alert resolves; this month''s is raised and told');
select is(pg_temp.payload('alpha', 'usage.warning', 'appointments_per_month') ->> 'used', '450 this month',
  'about this month');

-- The limit reached on a monthly metric says when it lifts by itself.
update public.usage_counters set used = 500
where tenant_id = pg_temp.t('alpha') and metric_key = 'appointments_per_month';
do $$ begin perform pg_temp.run(); end $$;
select is(pg_temp.payload('alpha', 'usage.at_limit', 'appointments_per_month') ->> 'until',
  'until ' || to_char(date_trunc('month', now() at time zone (
    select timezone from public.tenant_settings where tenant_id = pg_temp.t('alpha'))) + interval '1 month',
    'FMDD FMMonth')
    || ', unless you upgrade your plan',
  'a monthly limit lifts on the 1st');

-- ── Who can read them ──────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007201'); end $$;
select ok((select count(*) > 0 from public.usage_alerts where tenant_id = pg_temp.t('alpha')),
  'the owner sees the business''s alerts');
select is((select count(*) from public.usage_alerts where tenant_id <> pg_temp.t('alpha')), 0::bigint,
  'and no other business''s');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000007203'); end $$;
select is((select count(*) from public.usage_alerts), 0::bigint,
  'a member who can''t see the subscription sees none');
reset role;

-- ── Rules ──────────────────────────────────────────────────────────────────
select throws_ok(
  $$ insert into public.usage_alerts (tenant_id, metric_key, level, period, used, threshold)
     values (pg_temp.t('alpha'), 'customers', 'warning', 'all', 1, 2) $$,
  '23514', null, 'an alert is only for a level reached');
select throws_ok(
  $$ insert into public.usage_alerts (tenant_id, metric_key, level, period, used, threshold)
     values (pg_temp.t('alpha'), 'customers', 'warning', 'all', 5, 3) $$,
  '23505', null, 'one open alert per metric, level and period');

select * from finish();
rollback;
