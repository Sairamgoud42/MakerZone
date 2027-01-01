-- Task 13.4: suppliers (migration 20270125090000_suppliers).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(37);

-- A owns T1 (Professional: Inventory) · M is a Branch Manager in T1 · S has
-- the Staff role in T1 · B owns T2 · C owns T3 (Starter: no Inventory)
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000010501', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000010502', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000010503', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000010504', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000010505', 'c@example.com', now());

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

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010501'); end $$;
insert into ids values ('t1', public.provision_tenant('sup-one', 'One', 'One', 'retail', 'professional'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010502'); end $$;
insert into ids values ('t2', public.provision_tenant('sup-two', 'Two', 'Two', 'retail', 'professional'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010505'); end $$;
insert into ids values ('t3', public.provision_tenant('sup-three', 'Three', 'Three', 'retail', 'starter'));
reset role;

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000010c503', pg_temp.id('t1'), '00000000-0000-0000-0000-000000010503', true, now()),
  ('00000000-0000-0000-0000-00000010c504', pg_temp.id('t1'), '00000000-0000-0000-0000-000000010504', true, now());
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000010c503'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000010c504'::uuid, 'staff')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

-- ── Adding ─────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010501'); end $$;
select lives_ok(
  $$ insert into ids values ('kerala', public.create_supplier(pg_temp.id('t1'), '{"name": "  Kerala Oils  "}')) $$,
  'the owner adds a supplier by name alone');
select results_eq(
  $$ select code, name, is_active, state_code, address from public.suppliers where id = pg_temp.id('kerala') $$,
  $$ values ('SUP-1', 'Kerala Oils', true, null::text, '{}'::jsonb) $$,
  '... with the next free code, active');
select lives_ok(
  $$ insert into ids values ('mysore', public.create_supplier(pg_temp.id('t1'), jsonb_build_object(
       'name', 'Mysore Sandal Traders', 'code', 'tally/001', 'contact_person', 'Ramesh',
       'phone_e164', '+919876543210', 'email', 'Sales@Mysore.Example', 'gstin', '29abcde1234f1z5',
       'address', jsonb_build_object('line1', '12 MG Road', 'city', 'Mysuru'), 'payment_terms_days', 30,
       'notes', 'Delivers on Tuesdays'))) $$,
  'a supplier with every detail');
select results_eq(
  $$ select code, gstin, state_code, email::text, payment_terms_days, address ->> 'city' from public.suppliers
     where id = pg_temp.id('mysore') $$,
  $$ values ('TALLY/001', '29ABCDE1234F1Z5', '29', 'sales@mysore.example', 30, 'Mysuru') $$,
  'codes and GSTINs are upper case, the GST state comes from the GSTIN, emails are lower case');

select throws_ok(
  $$ select public.create_supplier(pg_temp.id('t1'), '{"name": "KERALA oils"}') $$,
  '23505', null, 'a name once per business, in any case');
select throws_ok(
  $$ select public.create_supplier(pg_temp.id('t1'), '{"name": "Other", "code": "sup-1"}') $$,
  '23505', null, '... and a code');
select throws_ok(
  $$ select public.create_supplier(pg_temp.id('t1'), '{"name": "Other", "gstin": "29ABCDE1234F1Z5"}') $$,
  '23505', null, '... and a GSTIN');

select throws_ok(
  $$ select public.create_supplier(pg_temp.id('t1'), '{"name": " "}') $$,
  '22023', 'name: give the supplier a name of up to 200 characters', 'a name is needed');
select throws_ok(
  $$ select public.create_supplier(pg_temp.id('t1'), '{"name": "X", "code": "no spaces"}') $$,
  '22023', 'code: use up to 20 letters, digits, /, _ or -', 'codes are short references');
select throws_ok(
  $$ select public.create_supplier(pg_temp.id('t1'), '{"name": "X", "gstin": "29ABCDE1234F1Z"}') $$,
  '22023', 'gstin: enter a valid 15-character GSTIN', 'GSTINs are checked');
select throws_ok(
  $$ select public.create_supplier(pg_temp.id('t1'), '{"name": "X", "gstin": "29ABCDE1234F2Z5", "state_code": "27"}') $$,
  '22023', 'state_code: the state code must match the GSTIN''s first 2 digits', '... against the state code');
select throws_ok(
  $$ select public.create_supplier(pg_temp.id('t1'), '{"name": "X", "phone_e164": "98765"}') $$,
  '22023', 'phone_e164: enter a valid phone number', 'phone numbers are E.164');
select throws_ok(
  $$ select public.create_supplier(pg_temp.id('t1'), '{"name": "X", "email": "nobody"}') $$,
  '22023', 'email: enter a valid email address', 'emails are checked');
select throws_ok(
  $$ select public.create_supplier(pg_temp.id('t1'), '{"name": "X", "payment_terms_days": 400}') $$,
  '22023', 'payment_terms_days: use whole days from 0 to 365', 'payment terms are up to a year');
select throws_ok(
  $$ select public.create_supplier(pg_temp.id('t1'), '{"name": "X", "payment_terms_days": 7.5}') $$,
  '22023', 'payment_terms_days: use whole days from 0 to 365', '... in whole days');
select throws_ok(
  $$ select public.create_supplier(pg_temp.id('t1'), '{"name": "X", "address": {"planet": "Mars"}}') $$,
  '22023', null, 'addresses have the usual fields');
select throws_ok(
  $$ select public.create_supplier(pg_temp.id('t1'), '{"name": "X", "rating": 5}') $$,
  '22023', null, 'unknown fields are refused');

-- ── Changing ───────────────────────────────────────────────────────────────
select lives_ok(
  $$ select public.update_supplier(pg_temp.id('mysore'), jsonb_build_object(
       'gstin', '27ABCDE1234F1Z5', 'contact_person', null, 'payment_terms_days', null, 'is_active', false)) $$,
  'the owner changes a supplier');
select results_eq(
  $$ select gstin, state_code, contact_person, payment_terms_days, is_active, name, code from public.suppliers
     where id = pg_temp.id('mysore') $$,
  $$ values ('27ABCDE1234F1Z5', '27', null::text, null::integer, false, 'Mysore Sandal Traders', 'TALLY/001') $$,
  '... a new GSTIN moves the GST state; null clears; absent keys stay; inactive suppliers stay visible');
select lives_ok(
  $$ select public.update_supplier(pg_temp.id('mysore'), '{"state_code": null}') $$,
  'clearing the state code of a supplier with a GSTIN');
select is((select state_code from public.suppliers where id = pg_temp.id('mysore')), '27',
  '... keeps the GSTIN''s state');
select throws_ok(
  $$ select public.update_supplier(pg_temp.id('mysore'), '{"code": ""}') $$,
  '22023', 'code: use up to 20 letters, digits, /, _ or -', 'the code can''t be cleared');
select throws_ok(
  $$ select public.update_supplier(pg_temp.id('mysore'), '{"name": "kerala OILS"}') $$,
  '23505', null, 'nor a name taken by another supplier');
select throws_ok(
  $$ select public.update_supplier(gen_random_uuid(), '{"name": "Y"}') $$,
  'P0002', 'supplier not found', 'an unknown supplier');

-- ── Who may ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010503'); end $$;
select lives_ok(
  $$ insert into ids values ('local', public.create_supplier(pg_temp.id('t1'), '{"name": "Local market"}')) $$,
  'a branch manager adds suppliers');
select is((select code from public.suppliers where id = pg_temp.id('local')), 'SUP-3',
  '... numbered after every supplier so far');
select throws_ok(
  $$ select public.update_supplier(pg_temp.id('local'), '{"name": "Local bazaar"}') $$,
  '42501', null, '... but doesn''t change them');
select throws_ok(
  $$ select public.delete_supplier(pg_temp.id('local')) $$,
  '42501', null, '... nor remove them');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010504'); end $$;
select is((select count(*)::integer from public.suppliers), 0, 'staff don''t see suppliers');
select throws_ok(
  $$ select public.create_supplier(pg_temp.id('t1'), '{"name": "Staff pick"}') $$,
  '42501', null, '... nor add them');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010502'); end $$;
select is((select count(*)::integer from public.suppliers), 0, 'another business sees none of them');
select throws_ok(
  $$ select public.update_supplier(pg_temp.id('kerala'), '{"name": "Mine now"}') $$,
  '42501', null, '... nor changes them');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010505'); end $$;
select throws_ok(
  $$ select public.create_supplier(pg_temp.id('t3'), '{"name": "Anyone"}') $$,
  '42501', 'this needs the Inventory Management module', 'a plan without Inventory has no suppliers');

-- ── Removing ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010501'); end $$;
select lives_ok(
  $$ select public.delete_supplier(pg_temp.id('kerala')) $$, 'the owner removes a supplier');
select results_eq(
  $$ select name from public.suppliers order by name $$,
  $$ values ('Local market'), ('Mysore Sandal Traders') $$,
  '... it is gone from the list');
select lives_ok(
  $$ select public.create_supplier(pg_temp.id('t1'), '{"name": "Kerala Oils", "code": "SUP-1"}') $$,
  '... and its name and code are free again');
reset role;
select results_eq(
  $$ select action, count(*)::integer from audit.logs
     where tenant_id = pg_temp.id('t1') and entity_type = 'supplier' group by action order by action $$,
  $$ values ('supplier.created', 4), ('supplier.deleted', 1), ('supplier.updated', 2) $$,
  'every change is audited');

select * from finish();
rollback;
