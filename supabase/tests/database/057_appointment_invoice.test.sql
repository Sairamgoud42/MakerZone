-- Task 7.9: an appointment billed in one step (migration
-- 20261207150000_appointment_invoice).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(33);

-- A (Anita) owns T1 (Main, on Asia/Kolkata) · S is Staff at Main, linked to
-- Asha's staff profile · C is the Accountant (bills, but doesn't change
-- appointments) · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000005701', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000005702', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000005704', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000005705', 'c@example.com', now());
insert into public.profiles (user_id, full_name) values ('00000000-0000-0000-0000-000000005701', 'Anita')
on conflict (user_id) do update set full_name = excluded.full_name;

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

-- What each billing returned.
create temp table bills (name text primary key, r jsonb);
grant select, insert on bills to authenticated;
create function pg_temp.r(p_name text) returns jsonb language sql stable as $$
  select r from bills where name = p_name
$$;
grant execute on function pg_temp.r(text) to authenticated;
create function pg_temp.inv(p_name text) returns uuid language sql stable as $$
  select (r ->> 'id')::uuid from bills where name = p_name
$$;
grant execute on function pg_temp.inv(text) to authenticated;

-- An appointment at any time (in the past too), written directly: one service.
create function pg_temp.place(p_name text, p_staff text, p_start timestamptz, p_service text default 'cut',
                              p_price numeric default 400) returns void language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into ids values (p_name, v_id);
  insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at,
                                   created_by)
  values (v_id, pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('priya'), pg_temp.id(p_staff), p_start,
          p_start + interval '30 minutes', '00000000-0000-0000-0000-000000005701');
  insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id, start_at,
                                           end_at, blocked_start, blocked_end, price)
  values (pg_temp.id('t1'), v_id, 1, pg_temp.id(p_service), pg_temp.id(p_staff), p_start,
          p_start + interval '30 minutes', p_start, p_start + interval '30 minutes', p_price);
end;
$$;

-- The version as it is now.
create function pg_temp.v(p_name text) returns integer language sql stable as $$
  select version from public.appointments where id = pg_temp.id(p_name)
$$;
grant execute on function pg_temp.v(text) to authenticated;

-- Bills it with the version as it is now unless one is given; p_extra: more of p_data.
create function pg_temp.bill(p_name text, p_extra jsonb default '{}', p_version int default null)
returns jsonb language sql as $$
  select public.invoice_appointment(pg_temp.id(p_name),
    jsonb_build_object('version', coalesce(p_version, pg_temp.v(p_name))) || p_extra)
$$;
grant execute on function pg_temp.bill(text, jsonb, int) to authenticated;

-- Changes its status (with the version as it is now).
create function pg_temp.status(p_name text, p_status text) returns void language sql as $$
  select public.set_appointment_status(pg_temp.id(p_name),
    jsonb_build_object('status', p_status, 'version', pg_temp.v(p_name)))
$$;
grant execute on function pg_temp.status(text, text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005701'); end $$;
insert into ids values ('t1', public.provision_tenant('bill-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005702'); end $$;
insert into ids values ('t2', public.provision_tenant('bill-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
update public.tenant_branches set timezone = null where tenant_id = pg_temp.id('t1');
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id = pg_temp.id('t1');

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f574', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005704', false, now()),
  ('00000000-0000-0000-0000-00000000f575', pg_temp.id('t1'), '00000000-0000-0000-0000-000000005705', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f574', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f574'::uuid, 'staff'),
             ('00000000-0000-0000-0000-00000000f575'::uuid, 'accountant')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

insert into ids values ('priya', gen_random_uuid()), ('cut', gen_random_uuid()), ('colour', gen_random_uuid()),
  ('trim', gen_random_uuid()), ('asha', gen_random_uuid()), ('ravi', gen_random_uuid()), ('old', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name) values (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya');
insert into public.services (id, tenant_id, name, duration_min, price, sac_code) values
  (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 400, null),
  (pg_temp.id('colour'), pg_temp.id('t1'), 'Colour', 30, 1000, '999721'),
  (pg_temp.id('trim'), pg_temp.id('t1'), 'Trim', 30, 200, null);
-- Asha is S's staff profile.
insert into public.staff (id, tenant_id, display_name, tenant_user_id) values
  (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha', '00000000-0000-0000-0000-00000000f574'),
  (pg_temp.id('ravi'), pg_temp.id('t1'), 'Ravi', null),
  (pg_temp.id('old'), pg_temp.id('t1'), 'Old', null);

-- Today's (or, just after midnight, yesterday's) and one a week ahead.
do $$ begin perform pg_temp.place('p1', 'ravi', now() - interval '1 hour'); end $$;
do $$ begin perform pg_temp.place('p2', 'asha', now() - interval '2 hours'); end $$;
do $$ begin perform pg_temp.place('p3', 'old', now() - interval '3 hours', 'colour', 1000); end $$;
do $$ begin perform pg_temp.place('p4', 'ravi', now() - interval '4 hours'); end $$;
do $$ begin perform pg_temp.place('p5', 'ravi', now() - interval '6 hours'); end $$;
do $$ begin perform pg_temp.place('p6', 'asha', now() - interval '5 hours'); end $$;
do $$ begin perform pg_temp.place('p7', 'ravi', now() - interval '7 hours', 'trim', 200); end $$;
do $$ begin perform pg_temp.place('f1', 'asha', now() + interval '8 days'); end $$;

-- Since booked: the cut costs more, Colour is deleted, Trim isn't offered at
-- Main any more, and Old has left.
update public.services set price = 450 where id = pg_temp.id('cut');
update public.services set deleted_at = now() where id = pg_temp.id('colour');
insert into public.service_branches (tenant_id, service_id, branch_id, is_offered)
values (pg_temp.id('t1'), pg_temp.id('trim'), pg_temp.id('main'), false);
update public.staff set is_active = false where id = pg_temp.id('old');

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'invoice_appointment', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot bill');

-- ── Who ────────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005705'); end $$;
select throws_ok($$ select pg_temp.bill('p1') $$, '42501', null,
  'the accountant bills, but cannot complete appointments, so cannot bill one');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005702'); end $$;
select throws_ok($$ select pg_temp.bill('p1', '{}', 1) $$, '42501', null, 'another business cannot');
reset role;

-- ── What is sent ───────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005704'); end $$;
select throws_ok($$ select pg_temp.bill('p1', '{"lines": []}') $$, '22023', 'unknown field: lines',
  'the lines come from the appointment');
select throws_ok($$ select public.invoice_appointment(pg_temp.id('p1'), '{}') $$,
  '22023', 'version: send the version you read', 'the version is needed');
select throws_ok($$ select pg_temp.bill('p1', '{}', 9) $$,
  'MZ023', 'this appointment was changed meanwhile; reload it', 'a stale version is refused');

-- ── Billing ────────────────────────────────────────────────────────────────
select lives_ok($$ insert into bills values ('p1', pg_temp.bill('p1')) $$, 'staff bill a booked appointment of today');
select is(pg_temp.r('p1') - 'id' - 'invoice_number',
  '{"created": true, "status": "unpaid", "grand_total": 400}'::jsonb,
  'a new invoice: its number, status and total come back');
select is(pg_temp.bill('p1', '{}', 1), pg_temp.r('p1') || '{"created": false}'::jsonb,
  'billing it again (from the version before, as a double click would) returns that invoice');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005701'); end $$;
select results_eq(
  $$ select branch_id, customer_id, source_type, source_id, invoice_number, status from public.invoices
     where id = pg_temp.inv('p1') $$,
  $$ values (pg_temp.id('main'), pg_temp.id('priya'), 'appointment'::text, pg_temp.id('p1'),
             pg_temp.r('p1') ->> 'invoice_number', 'unpaid'::text) $$,
  'to its customer at its branch, linked to it');
select is((select count(*)::int from public.invoices where source_id = pg_temp.id('p1')), 1, 'and only one');
select results_eq(
  $$ select item_type, item_id, description, unit_price, qty, staff_id from public.invoice_items
     where invoice_id = pg_temp.inv('p1') $$,
  $$ values ('service'::text, pg_temp.id('cut'), 'Cut'::text, 400::numeric, 1::numeric, pg_temp.id('ravi')) $$,
  'its service at the price booked (not the price list now), with who did it');
select results_eq($$ select status, version from public.appointments where id = pg_temp.id('p1') $$,
  $$ values ('completed'::text, 2) $$, 'and the appointment is completed');
select results_eq(
  $$ select from_status, to_status, changed_by_name from public.appointment_status_history
     where appointment_id = pg_temp.id('p1') order by changed_at desc, id desc limit 1 $$,
  $$ values ('booked'::text, 'completed'::text, 'Asha'::text) $$,
  'in its history, by who billed it');

-- Completed already: billed, and left as it is.
do $$ begin perform pg_temp.status('p2', 'completed'); end $$;
select lives_ok($$ insert into bills values ('p2', pg_temp.bill('p2')) $$, 'the owner bills one completed already');
select results_eq(
  $$ select status, version, (select count(*)::int from public.appointment_status_history h
                              where h.appointment_id = a.id)
     from public.appointments a where id = pg_temp.id('p2') $$,
  $$ values ('completed'::text, 2, 2) $$, 'which keeps its version and history');

-- Changed since: still billed.
select lives_ok($$ insert into bills values ('p3', pg_temp.bill('p3')) $$, 'a deleted service is billed');
select results_eq(
  $$ select item_type, item_id, description, hsn_sac, unit_price, staff_id from public.invoice_items
     where invoice_id = pg_temp.inv('p3') $$,
  $$ values ('custom'::text, null::uuid, 'Colour'::text, '999721'::text, 1000::numeric, null::uuid) $$,
  'as an item of its name and code; who has left is not named');
select lives_ok($$ insert into bills values ('p7', pg_temp.bill('p7')) $$,
  'so is a service no longer offered at the branch');
select results_eq(
  $$ select item_type, description, unit_price, staff_id from public.invoice_items
     where invoice_id = pg_temp.inv('p7') $$,
  $$ values ('custom'::text, 'Trim'::text, 200::numeric, pg_temp.id('ravi')) $$,
  'also as an item, with who did it');

-- ── Not billed ─────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.status('p4', 'cancelled'); end $$;
do $$ begin perform pg_temp.status('p5', 'no_show'); end $$;
select throws_ok($$ select pg_temp.bill('p4') $$,
  'MZ025', 'this appointment is cancelled, so it can''t be billed', 'a cancelled appointment is not billed');
select throws_ok($$ select pg_temp.bill('p5') $$,
  'MZ025', 'this appointment is a no-show, so it can''t be billed', 'nor a no-show');
select throws_ok($$ select pg_temp.bill('f1') $$,
  'MZ025', 'it can be billed from the day of the appointment', 'nor one before its day');
select results_eq(
  $$ select status, version, (select count(*)::int from public.invoices i where i.source_id = a.id)
     from public.appointments a where id = pg_temp.id('f1') $$,
  $$ values ('booked'::text, 1, 0) $$, 'which stays booked, with no invoice');
reset role;

-- ── A discount on the bill ─────────────────────────────────────────────────
update public.tenant_settings set discount_approval_percent = 5 where tenant_id = pg_temp.id('t1');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005704'); end $$;
select throws_ok($$ select pg_temp.bill('p6', '{"discount": {"percent": 10}}') $$, 'MZ021', null,
  'a discount above the limit needs approval');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000005701'); end $$;
select results_eq(
  $$ select status, version, (select count(*)::int from public.invoices i where i.source_id = a.id)
     from public.appointments a where id = pg_temp.id('p6') $$,
  $$ values ('booked'::text, 1, 0) $$, 'and, refused, the appointment stays as it was (all or nothing)');
select lives_ok(
  $$ insert into bills values ('p6', pg_temp.bill('p6', '{"discount": {"percent": 10}, "notes": "Regular"}')) $$,
  'the owner may give it');
select results_eq(
  $$ select discount_percent, grand_total, notes from public.invoices where id = pg_temp.inv('p6') $$,
  $$ values (10::numeric, 360::numeric, 'Regular'::text) $$, 'the discount and notes are on the invoice');

-- ── Its invoice cancelled: billed again ────────────────────────────────────
do $$ begin perform public.cancel_invoice(pg_temp.inv('p1'), 'Wrong customer'); end $$;
select lives_ok($$ insert into bills values ('p1 again', pg_temp.bill('p1')) $$,
  'once its invoice is cancelled, it is billed again');
select ok((pg_temp.r('p1 again') ->> 'created')::boolean and pg_temp.inv('p1 again') <> pg_temp.inv('p1'),
  'with a new invoice');
select results_eq($$ select status, version from public.appointments where id = pg_temp.id('p1') $$,
  $$ values ('completed'::text, 2) $$, 'the appointment, completed already, unchanged');
reset role;

-- ── Audit ──────────────────────────────────────────────────────────────────
select is(
  (select count(*)::int from audit.logs
   where action = 'appointment.invoiced' and entity_id = pg_temp.id('p1')::text
     and (changes ->> 'invoice_id')::uuid in (pg_temp.inv('p1'), pg_temp.inv('p1 again'))
     and changes ? 'invoice_number'),
  2, 'each billing is audited with its invoice');
select is(
  (select count(*)::int from audit.logs
   where action = 'appointment.status_changed' and entity_id = pg_temp.id('p1')::text
     and changes = '{"from": "booked", "to": "completed"}'),
  1, 'and completing it, once');

select * from finish();
rollback;
