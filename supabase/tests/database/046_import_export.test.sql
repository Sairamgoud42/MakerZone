-- Task 6.12: import / export (migration 20261204100000_import_export).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(31);

-- A owns T1 · M manages a branch (imports customers, not services) · S is
-- staff (no import) · X is the accountant (exports only) · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000004601', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000004602', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000004603', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000004604', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000004605', 'x@example.com', now());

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
create temp table vals (name text primary key, v jsonb);
grant select, insert on vals to authenticated;
create function pg_temp.val(p_name text) returns jsonb language sql stable as $$
  select v from vals where name = p_name
$$;
grant execute on function pg_temp.val(text) to authenticated;

-- A T1 import job: ready rows and the preview's problems.
create function pg_temp.job(p_entity text, p_rows jsonb, p_errors jsonb default '[]', p_total integer default null)
returns uuid language sql as $$
  select public.create_import_job(pg_temp.id('t1'), jsonb_build_object(
    'entity', p_entity, 'file_name', p_entity || '.csv',
    'rows_total', coalesce(p_total, jsonb_array_length(p_rows) + jsonb_array_length(p_errors)),
    'rows', p_rows, 'errors', p_errors))
$$;
grant execute on function pg_temp.job(text, jsonb, jsonb, integer) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004601'); end $$;
insert into ids values ('t1', public.provision_tenant('ie-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004602'); end $$;
insert into ids values ('t2', public.provision_tenant('ie-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f603', pg_temp.id('t1'), '00000000-0000-0000-0000-000000004603', false, now()),
  ('00000000-0000-0000-0000-00000000f604', pg_temp.id('t1'), '00000000-0000-0000-0000-000000004604', true, now()),
  ('00000000-0000-0000-0000-00000000f605', pg_temp.id('t1'), '00000000-0000-0000-0000-000000004605', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f603', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f603'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000f604'::uuid, 'staff'),
             ('00000000-0000-0000-0000-00000000f605'::uuid, 'accountant')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

-- An existing customer and category in T1.
insert into public.customers (tenant_id, full_name, phone_e164) values (pg_temp.id('t1'), 'Asha', '+919800000001');
insert into public.service_categories (tenant_id, name, sort) values (pg_temp.id('t1'), 'Skin', 0);

select function_privs_are('public', 'create_import_job', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot create imports');
select function_privs_are('public', 'commit_import_job', array['uuid'], 'anon', array[]::text[],
  'anon cannot run imports');

-- ── Customers ──────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004601'); end $$;
select is(
  public.find_existing_keys(pg_temp.id('t1'), 'customers',
    '{"phones": ["+919800000001", "+919800000009"], "emails": [], "codes": []}') -> 'phones',
  '["+919800000001"]'::jsonb, 'the preview finds phone numbers that already belong to a customer');
select lives_ok($$
  insert into ids values ('cj', pg_temp.job('customers',
    '[{"line": 2, "data": {"full_name": "Ravi", "phone_e164": "+919800000002"}},
      {"line": 3, "data": {"full_name": "Meena", "email": "meena@example.com"}},
      {"line": 5, "data": {"full_name": "Asha again", "phone_e164": "+919800000001"}}]',
    '[{"line": 4, "column": "Phone", "message": "Enter a valid phone number."}]'))
$$, 'the owner stores a checked customers file');
select ok(
  (select status = 'validated' and rows_total = 4 and jsonb_array_length(rows) = 3 and entity = 'customers'
   from public.import_jobs where id = pg_temp.id('cj')),
  'the job waits with its ready rows and the file''s row count');
select throws_ok($$ select pg_temp.job('customers', '[]', '[]', -1) $$, '22023', null,
  'the row count must cover the file');
select throws_ok(
  $$ select pg_temp.job('customers',
       (select jsonb_agg(jsonb_build_object('line', g, 'data', jsonb_build_object('full_name', 'C' || g)))
        from generate_series(1, 1001) g)) $$,
  '22023', 'import at most 1000 rows at a time', 'at most 1000 rows per import');
select throws_ok(
  $$ select public.create_import_job(pg_temp.id('t1'), '{"entity": "customers", "rows_total": 0, "x": 1}') $$,
  '22023', null, 'unknown keys are refused');
select throws_ok($$ select pg_temp.job('staff', '[]') $$, '22023', null, 'only customers and services');

insert into vals values ('result', public.commit_import_job(pg_temp.id('cj')));
select is(pg_temp.val('result'),
  '{"status": "partially_completed", "rows_total": 4, "rows_succeeded": 2, "rows_failed": 2}'::jsonb,
  'the import runs the ready rows; the duplicate phone and the preview problem are failed');
select is(public.commit_import_job(pg_temp.id('cj')), pg_temp.val('result'),
  'running it again returns the first result');
reset role;
select results_eq(
  $$ select full_name, source from public.customers where tenant_id = pg_temp.id('t1') and source = 'import' order by 1 $$,
  $$ values ('Meena'::text, 'import'::text), ('Ravi', 'import') $$,
  'imported customers are created once, marked as imported');
select ok(
  (select rows is null and completed_at is not null and jsonb_array_length(errors) = 2
          and errors @> '[{"line": 5, "message": "a customer with this phone already exists"}]'
   from public.import_jobs where id = pg_temp.id('cj')),
  'the job keeps the result and every problem, not the rows');
select is(
  (select count(*)::int from audit.logs where action = 'import.completed' and entity_id = pg_temp.id('cj')::text),
  1, 'the import is audited once');
select is(
  (select count(*)::int from audit.logs where action = 'customer.created' and tenant_id = pg_temp.id('t1')),
  2, 'each imported customer is audited like any other');

-- ── Services ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004601'); end $$;
insert into ids values ('sj', pg_temp.job('services',
  '[{"line": 2, "category": "Hair", "data": {"name": "Haircut", "duration_min": 30, "price": 500}},
    {"line": 3, "category": "hair", "data": {"name": "Colour", "duration_min": 90, "price": 1800}},
    {"line": 4, "category": "skin", "data": {"name": "Facial", "duration_min": 45, "price": 1200}},
    {"line": 5, "category": "Nails", "data": {"name": "Broken", "duration_min": 0, "price": 100}},
    {"line": 6, "data": {"name": "Consultation", "duration_min": 15, "price": 0}}]'));
select is(public.commit_import_job(pg_temp.id('sj')) ->> 'rows_succeeded', '4',
  'services import, each through create_service');
reset role;
select results_eq(
  $$ select s.name, c.name from public.services s left join public.service_categories c on c.id = s.category_id
     where s.tenant_id = pg_temp.id('t1') order by 1 $$,
  $$ values ('Colour'::text, 'Hair'::text), ('Consultation', null), ('Facial', 'Skin'), ('Haircut', 'Hair') $$,
  'categories are matched by name (any case) and new ones created once');
select is(
  (select count(*)::int from public.service_categories where tenant_id = pg_temp.id('t1') and name = 'Nails'),
  0, 'a category made for a refused row is undone with it');
select ok(
  (select status = 'partially_completed' and errors @> '[{"line": 5}]'
   from public.import_jobs where id = pg_temp.id('sj')),
  'the refused service is reported');

-- ── Who may ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004603'); end $$;
select lives_ok($$ select pg_temp.job('customers', '[]', '[]', 0) $$,
  'a branch manager imports customers');
select throws_ok($$ select pg_temp.job('services', '[]', '[]', 0) $$, '42501', null,
  'but not services (the catalogue needs every branch)');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004604'); end $$;
select throws_ok($$ select pg_temp.job('customers', '[]', '[]', 0) $$, '42501', null, 'staff cannot import');
select throws_ok($$ select public.record_export(pg_temp.id('t1'), 'customers', 'csv', 10) $$, '42501', null,
  'staff cannot export');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004605'); end $$;
select lives_ok($$ select public.record_export(pg_temp.id('t1'), 'customers', 'xlsx', 2) $$,
  'the accountant exports customers');
select is((select count(*)::int from public.import_jobs), 0, 'the accountant (no import view) sees no imports');
reset role;
select is(
  (select count(*)::int from audit.logs where action = 'data.exported' and tenant_id = pg_temp.id('t1')),
  1, 'exports are audited');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004602'); end $$;
select is((select count(*)::int from public.import_jobs where tenant_id = pg_temp.id('t1')), 0,
  'another business sees none of T1''s imports');
select throws_ok($$ select public.commit_import_job(pg_temp.id('cj')) $$, 'P0002', null,
  'nor runs them');
reset role;

-- ── Cancelling ─────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004601'); end $$;
insert into ids values ('xj', pg_temp.job('customers', '[{"line": 2, "data": {"full_name": "Later"}}]'));
select lives_ok($$ select public.cancel_import_job(pg_temp.id('xj')) $$, 'a checked file can be dropped');
select throws_ok($$ select public.commit_import_job(pg_temp.id('xj')) $$, '22023', 'this import was cancelled',
  'a cancelled import never runs');
reset role;

-- A business that is not active takes no imports.
update public.tenants set status = 'suspended' where id = pg_temp.id('t1');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004601'); end $$;
select throws_ok($$ select pg_temp.job('customers', '[]', '[]', 0) $$, 'MZ005', null,
  'a suspended business takes no imports');
reset role;

select * from finish();
rollback;
