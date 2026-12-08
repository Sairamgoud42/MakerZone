-- Task 7.12: appointments per month (migration 20261208090000_appointment_usage).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(9);

-- A owns T1 (starter plan, on Asia/Kolkata) · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000005901', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000005902', 'b@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;

-- An appointment booked now (as create_appointment writes it; the trigger counts it).
create function pg_temp.book(p_name text, p_start timestamptz) returns void language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into ids values (p_name, v_id);
  insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at)
  values (v_id, pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('priya'), pg_temp.id('asha'), p_start,
          p_start + interval '30 minutes');
end;
$$;
create function pg_temp.used(p_tenant text) returns bigint language sql stable as $$
  select used from public.usage_counters
  where tenant_id = pg_temp.id(p_tenant) and metric_key = 'appointments_per_month'
    and period = to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM')
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005901'); end $$;
insert into ids values ('t1', public.provision_tenant('usage-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005902'); end $$;
insert into ids values ('t2', public.provision_tenant('usage-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');
insert into ids values ('priya', gen_random_uuid()), ('asha', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name) values (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya');
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha');

select is(app_private.usage_period(pg_temp.id('t1')), to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM'),
  'the business''s calendar month, on its clock');

-- ── Counted when booked ────────────────────────────────────────────────────
do $$ begin
  perform pg_temp.book('a1', '2030-01-07 04:30+00');
  perform pg_temp.book('a2', '2030-02-07 04:30+00');
end $$;
select is(pg_temp.used('t1'), 2::bigint, 'each booking counts in the month it is booked, whenever it is for');
select is((app_private.current_usage(pg_temp.id('t1')) ->> 'appointments_per_month')::bigint, 2::bigint,
  'so the guard, the subscription page and usage alerts see it');

update public.appointments set status = 'cancelled' where id = pg_temp.id('a2');
select is(pg_temp.used('t1'), 2::bigint, 'a cancelled appointment still counts: it was booked');

-- ── The plan's limit ───────────────────────────────────────────────────────
insert into public.tenant_limit_overrides (tenant_id, metric_key, soft_limit, hard_limit, reason)
values (pg_temp.id('t1'), 'appointments_per_month', 2, 3, 'usage test');
do $$ begin perform app_private.recompute_entitlements(pg_temp.id('t1')); end $$;

select lives_ok($$ select pg_temp.book('a3', '2030-03-07 04:30+00') $$, 'up to the hard limit');
select throws_ok($$ select pg_temp.book('a4', '2030-04-07 04:30+00') $$,
  'MZ016', 'your plan allows 3 appointments per month', 'not past it');
select is(pg_temp.used('t1'), 3::bigint, 'a refused booking isn''t counted');
select is((select count(*)::int from public.appointments where tenant_id = pg_temp.id('t1')), 3,
  'nor made');

select is(pg_temp.used('t2'), null::bigint, 'another business''s count is its own');

select * from finish();
rollback;
