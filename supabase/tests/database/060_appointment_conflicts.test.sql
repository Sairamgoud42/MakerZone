-- Task 7.13: what keeps two bookings off the same time (migration
-- 20261208100000_appointment_placement_lock, and the exclusion constraints of
-- 20261207120000_appointments). Parallel bookings through the API are in
-- tests/integration/appointment-concurrency.test.ts; one session here checks
-- the lock they take and the constraints' edges.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(10);

-- A owns T1 (Main and North, on Asia/Kolkata) · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000006001', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000006002', 'b@example.com', now());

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

-- A Monday one to two weeks ahead, and a time that day at Main.
create function pg_temp.day() returns date language sql stable as $$
  select date_trunc('week', (now() at time zone 'Asia/Kolkata') + interval '14 days')::date
$$;
grant execute on function pg_temp.day() to authenticated;
create function pg_temp.ts(p_time text) returns timestamptz language sql stable as $$
  select (pg_temp.day() + p_time::time) at time zone 'Asia/Kolkata'
$$;
grant execute on function pg_temp.ts(text) to authenticated;

-- Whether this transaction holds the business's placing lock (an advisory
-- lock on a bigint key: its high and low 32 bits).
create function pg_temp.placing_locked(p_tenant text) returns boolean language sql stable as $$
  select exists (
    select 1
    from pg_locks l,
         (select hashtextextended('appointment-times:' || pg_temp.id(p_tenant)::text, 0) as k) h
    where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.granted and l.objsubid = 1
      and l.classid::bigint = ((h.k >> 32) & 4294967295) and l.objid::bigint = (h.k & 4294967295))
$$;

-- Asha's cut for Priya from p_from to p_to, written straight to the tables
-- (as the service role could): only the constraints stand in the way.
create function pg_temp.write(p_name text, p_branch text, p_from text, p_to text) returns void
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into ids values (p_name, v_id);
  insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at)
  values (v_id, pg_temp.id('t1'), pg_temp.id(p_branch), pg_temp.id('priya'), pg_temp.id('asha'),
          pg_temp.ts(p_from), pg_temp.ts(p_to));
  insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id,
                                           start_at, end_at, price)
  values (pg_temp.id('t1'), v_id, 1, pg_temp.id('cut'), pg_temp.id('asha'), pg_temp.ts(p_from),
          pg_temp.ts(p_to), 0);
end;
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006001'); end $$;
insert into ids values ('t1', public.provision_tenant('conflict-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006002'); end $$;
insert into ids values ('t2', public.provision_tenant('conflict-two', 'Two', 'Two', 'salon'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code, is_active) values
  (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH', true);
update public.tenant_branches set timezone = null where tenant_id = pg_temp.id('t1');
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');

-- Cut: 30 minutes and 10 kept free after. Asha cuts at Main, Mondays 09:00–18:00.
insert into ids values ('priya', gen_random_uuid()), ('cut', gen_random_uuid()), ('asha', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name) values (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya');
insert into public.services (id, tenant_id, name, duration_min, buffer_before_min, buffer_after_min, price)
values (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 0, 10, 400);
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha');
insert into public.staff_branches (tenant_id, staff_id, branch_id)
values (pg_temp.id('t1'), pg_temp.id('asha'), pg_temp.id('main'));
insert into public.staff_services (tenant_id, staff_id, service_id)
values (pg_temp.id('t1'), pg_temp.id('asha'), pg_temp.id('cut'));
insert into public.staff_availability (tenant_id, staff_id, branch_id, weekday, start_time, end_time)
values (pg_temp.id('t1'), pg_temp.id('asha'), pg_temp.id('main'), 1, '09:00', '18:00');

-- ── Placing takes turns ────────────────────────────────────────────────────
select is(
  (select provolatile::text from pg_proc
   where oid = 'app_private.place_appointment_line(uuid, uuid, public.services, uuid, timestamptz, text, text)'
                 ::regprocedure),
  'v', 'placing is volatile, so it reads what was booked before its lock');

select is(pg_temp.placing_locked('t1'), false, 'nothing is locked before a booking');
do $$ begin
  perform count(*) from app_private.find_slots(pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('cut'),
                                               pg_temp.day(), null, false, now());
end $$;
select is(pg_temp.placing_locked('t1'), false, 'looking up free times takes no lock');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006001'); end $$;
insert into ids select 'a1', public.create_appointment(pg_temp.id('t1'), jsonb_build_object(
  'branch_id', pg_temp.id('main'),
  'customer_id', pg_temp.id('priya'),
  'start_at', to_char(pg_temp.day(), 'YYYY-MM-DD') || 'T10:00:00+05:30',
  'services', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('cut'), 'staff_id', pg_temp.id('asha')))));
reset role;
select ok(pg_temp.placing_locked('t1'), 'a booking holds its business''s lock until it commits');
select is(pg_temp.placing_locked('t2'), false, 'and only its own business''s');

-- ── The constraints' edges (a1: Asha 10:00–10:30, kept free to 10:40) ───────
select lives_ok($$ select pg_temp.write('touching', 'main', '10:40', '11:10') $$,
  'a booking may start the moment the one before is over, its buffer included');
select throws_ok($$ select pg_temp.write('in_buffer', 'main', '10:30', '10:40') $$,
  '23P01', null, 'but not in the minutes kept free after it');
select throws_ok($$ select pg_temp.write('north_too', 'north', '10:05', '10:25') $$,
  '23P01', null, 'nor with the same staff member at another branch');

update public.appointments set status = 'no_show' where id = pg_temp.id('a1');
select lives_ok($$ select pg_temp.write('taken', 'main', '10:00', '10:30') $$,
  'a no-show frees its time for someone else');
select throws_ok(
  $$ update public.appointments set status = 'checked_in' where id = pg_temp.id('a1') $$,
  '23P01', null, 'so checking it in after all can''t take that time back');

select * from finish();
rollback;
