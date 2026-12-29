-- Task 6.1: customers (migration 20261202090000_customers).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(33);

-- A owns T1 · S is staff in T1, assigned to one branch only · B owns T2
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000003701', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000003702', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000003703', 's@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create temp table found (r jsonb);
grant select, insert, delete on found to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003701'); end $$;
insert into ids values ('t1', public.provision_tenant('cu-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003702'); end $$;
insert into ids values ('t2', public.provision_tenant('cu-two', 'Two', 'Two', 'clinic'));
reset role;

-- S: staff, one branch (not all branches).
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at)
select '00000000-0000-0000-0000-00000000a703'::uuid, id, '00000000-0000-0000-0000-000000003703'::uuid, false, now()
from ids where name = 't1';
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
select b.tenant_id, '00000000-0000-0000-0000-00000000a703'::uuid, b.id
from public.tenant_branches b where b.tenant_id = (select id from ids where name = 't1') and b.is_default;
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000a703'::uuid, r.id
from public.roles r where r.tenant_id = (select id from ids where name = 't1') and r.key = 'staff';

select function_privs_are('public', 'create_customer', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot create customers');
select function_privs_are('public', 'search_customers', array['uuid', 'text', 'integer', 'integer', 'uuid', 'uuid'], 'anon',
  array[]::text[], 'anon cannot search customers');

-- ── Creating ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003701'); end $$;
select lives_ok(
  $$ insert into ids values ('asha', public.create_customer((select id from ids where name = 't1'),
       '{"full_name": "  Asha Rao ", "phone_e164": "+919876543210", "email": "Asha@Example.com",
         "gender": "female", "address": {"city": "Pune"}, "notes": "  "}')) $$,
  'the owner adds a customer');
select ok(
  (select full_name = 'Asha Rao' and email = 'asha@example.com' and notes is null and source = 'manual'
          and not marketing_consent and consent_at is null
          and created_by = '00000000-0000-0000-0000-000000003701'
   from public.customers where id = (select id from ids where name = 'asha')),
  'name trimmed, email lower-cased, blanks stored as null');
select lives_ok(
  $$ insert into ids values ('ravi', public.create_customer((select id from ids where name = 't1'),
       '{"full_name": "Ravi Kumar", "phone_e164": "+919812345678", "marketing_consent": true, "code": "R-7"}')) $$,
  'a second customer, who agreed to offers');
select ok(
  (select consent_at is not null from public.customers where id = (select id from ids where name = 'ravi')),
  'consent is timestamped');

select throws_ok(
  $$ select public.create_customer((select id from ids where name = 't1'),
       '{"full_name": "Asha again", "phone_e164": "+919876543210"}') $$,
  'MZ017', null, 'the same phone number is refused');
select throws_ok(
  $$ select public.create_customer((select id from ids where name = 't1'),
       '{"full_name": "Asha again", "email": "ASHA@example.COM"}') $$,
  'MZ017', null, 'the same email, in any case, is refused');
select throws_ok(
  $$ select public.create_customer((select id from ids where name = 't1'),
       '{"full_name": "Bad", "phone_e164": "98765"}') $$,
  '23514', null, 'phone numbers are stored as E.164');
select throws_ok(
  $$ select public.create_customer((select id from ids where name = 't1'), '{"full_name": "X", "tier": "gold"}') $$,
  '22023', null, 'unknown fields are refused');
select throws_ok(
  $$ insert into public.customers (tenant_id, full_name) values ((select id from ids where name = 't1'), 'Direct') $$,
  '42501', null, 'customers are not inserted directly');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003703'); end $$;
select lives_ok(
  $$ insert into ids values ('walkin', public.create_customer((select id from ids where name = 't1'),
       '{"full_name": "Walk-in Meera"}')) $$,
  'staff assigned to one branch can still add a customer (customers are business-wide)');
select throws_ok(
  $$ select public.delete_customer((select id from ids where name = 'walkin')) $$,
  '42501', null, 'staff cannot delete customers');
reset role;

-- ── Isolation ──────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003702'); end $$;
select is(
  (select count(*)::int from public.customers where tenant_id = (select id from ids where name = 't1')),
  0, 'another business sees none of the customers');
select throws_ok(
  $$ select public.search_customers((select id from ids where name = 't1')) $$,
  '42501', null, 'another business cannot search them');
select throws_ok(
  $$ select public.create_customer((select id from ids where name = 't1'), '{"full_name": "Spy"}') $$,
  '42501', null, 'another business cannot add to them');
select throws_ok(
  $$ select public.update_customer((select id from ids where name = 'asha'), '{"notes": "x"}') $$,
  '42501', null, 'another business cannot edit them');
reset role;

-- ── Searching ──────────────────────────────────────────────────────────────
-- One transaction means one now(): age the first two so "newest first" shows.
update public.customers set created_at = created_at - interval '2 days' where id = (select id from ids where name = 'asha');
update public.customers set created_at = created_at - interval '1 day' where id = (select id from ids where name = 'ravi');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003701'); end $$;
select is(
  (select (public.search_customers((select id from ids where name = 't1')) ->> 'total')::int),
  3, 'no query: every live customer');
select is(
  (select public.search_customers((select id from ids where name = 't1')) -> 'items' -> 0 ->> 'full_name'),
  'Walk-in Meera', 'no query: newest first');
select is(
  (select public.search_customers((select id from ids where name = 't1'), 'rao') -> 'items' -> 0 ->> 'full_name'),
  'Asha Rao', 'by part of the name, ignoring case');
select is(
  (select public.search_customers((select id from ids where name = 't1'), '98123') -> 'items' -> 0 ->> 'full_name'),
  'Ravi Kumar', 'by part of the phone number');
select is(
  (select public.search_customers((select id from ids where name = 't1'), '98765 43210') -> 'items' -> 0 ->> 'full_name'),
  'Asha Rao', 'by the phone number as typed, without +91');
select is(
  (select (public.search_customers((select id from ids where name = 't1'), '%') ->> 'total')::int),
  0, 'wildcards are searched literally');
select is(
  (select jsonb_array_length(public.search_customers((select id from ids where name = 't1'), null, 2, 2) -> 'items')),
  1, 'paging with limit and offset');

-- ── Editing ────────────────────────────────────────────────────────────────
select lives_ok(
  $$ select public.update_customer((select id from ids where name = 'asha'),
       '{"email": null, "marketing_consent": true, "address": {"city": "Mumbai"}}') $$,
  'the owner edits a customer');
select ok(
  (select email is null and marketing_consent and consent_at is not null and address ->> 'city' = 'Mumbai'
          and phone_e164 = '+919876543210'
   from public.customers where id = (select id from ids where name = 'asha')),
  'null clears, consent is timestamped, absent fields are kept');
select throws_ok(
  $$ select public.update_customer((select id from ids where name = 'asha'), '{"phone_e164": "+919812345678"}') $$,
  'MZ017', null, 'another customer''s phone is refused');

-- ── Deleting ───────────────────────────────────────────────────────────────
select lives_ok(
  $$ select public.delete_customer((select id from ids where name = 'asha')) $$,
  'the owner deletes a customer');
select is(
  (select count(*)::int from public.customers where id = (select id from ids where name = 'asha')),
  0, 'a deleted customer is hidden');
select lives_ok(
  $$ select public.create_customer((select id from ids where name = 't1'),
       '{"full_name": "New Asha", "phone_e164": "+919876543210"}') $$,
  'the deleted customer''s phone number can be used again');
reset role;

select results_eq(
  $$ select action from audit.logs
     where entity_type = 'customer' and entity_id = (select id::text from ids where name = 'asha')
     order by action $$,
  array['customer.created', 'customer.deleted', 'customer.updated'],
  'create, update and delete are audited');

-- ── Plan limit ─────────────────────────────────────────────────────────────
-- Live now: Ravi, Walk-in Meera, New Asha (Asha was deleted).
select is(
  (app_private.current_usage((select id from ids where name = 't1')) ->> 'customers')::int,
  3, 'usage counts live customers only');
insert into public.tenant_limit_overrides (tenant_id, metric_key, hard_limit, reason)
select id, 'customers', 3, 'test' from ids where name = 't1';
do $$ begin perform app_private.recompute_entitlements((select id from ids where name = 't1')); end $$;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003701'); end $$;
select throws_ok(
  $$ select public.create_customer((select id from ids where name = 't1'), '{"full_name": "Fourth"}') $$,
  'MZ016', null, 'the plan''s customer limit is enforced');
reset role;

select * from finish();
rollback;
