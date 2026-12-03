-- Task 6.5: document numbering (migration 20261202130000_document_numbering).
-- Dates are fixed where they matter; where the current financial year is
-- involved (previews, this year's prefixes) it is computed, so the test
-- doesn't depend on when it runs.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(30);

-- A owns T1 (Main, North, and Closed which is inactive) · S has the Staff role
-- in T1 · B owns T2 (invoice prefix ABCDEFGH)
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000004101', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000004102', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000004104', 's@example.com', now());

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
create temp table vals (name text primary key, v text);
grant select on vals to authenticated;
create function pg_temp.val(p_name text) returns text language sql stable as $$
  select v from vals where name = p_name
$$;
grant execute on function pg_temp.val(text) to authenticated;

-- A number for a T1 branch on a date.
create function pg_temp.take(p_branch text, p_at timestamptz) returns text language sql as $$
  select app_private.take_document_number(pg_temp.id('t1'), pg_temp.id(p_branch), 'invoice', p_at) ->> 'number'
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004101'); end $$;
insert into ids values ('t1', public.provision_tenant('dn-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004102'); end $$;
insert into ids values ('t2', public.provision_tenant('dn-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids select 't2main', id from public.tenant_branches where tenant_id = pg_temp.id('t2') and is_default;
insert into ids values ('north', gen_random_uuid()), ('closed', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code, created_at) values
  (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH', now() + interval '1 second');
insert into public.tenant_branches (id, tenant_id, name, code, is_active) values
  (pg_temp.id('closed'), pg_temp.id('t1'), 'Closed', 'CLOSED', false);
update public.tenant_settings set invoice_settings = '{"prefix": "ABCDEFGH"}' where tenant_id = pg_temp.id('t2');
insert into vals values ('fy', app_private.financial_year(pg_temp.id('t1'), now()));
-- Signed-in users can't call app_private, so this year's part is computed here.
insert into vals values ('fy_part', app_private.fy_part(pg_temp.val('fy')));

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000c104', pg_temp.id('t1'), '00000000-0000-0000-0000-000000004104', true, now());
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000c104', r.id
from public.roles r where r.tenant_id = pg_temp.id('t1') and r.key = 'staff';

-- ── Financial year ─────────────────────────────────────────────────────────
select is(app_private.financial_year(pg_temp.id('t1'), '2027-03-31 18:00+00'), '2026-27',
  '31 March 23:30 in India is still 2026-27');
select is(app_private.financial_year(pg_temp.id('t1'), '2027-03-31 19:00+00'), '2027-28',
  '1 April 00:30 in India is 2027-28');
update public.tenant_settings set fy_start_month = 1 where tenant_id = pg_temp.id('t1');
select is(app_private.financial_year(pg_temp.id('t1'), '2027-03-31 12:00+00'), '2027-28',
  'a January start: March 2027 belongs to the year starting in 2027');
update public.tenant_settings set fy_start_month = 4 where tenant_id = pg_temp.id('t1');
select is(app_private.fy_part('2026-27'), '26-27/', 'the year part of a number');

-- ── Defaults and taking numbers ────────────────────────────────────────────
select is(pg_temp.take('main', '2026-12-02 10:00+05:30'), 'INV/26-27/0001',
  'the default branch numbers INV/26-27/0001 first');
select is(pg_temp.take('main', '2026-12-02 11:00+05:30'), 'INV/26-27/0002', '... then 0002');
select is(pg_temp.take('north', '2026-12-02 11:00+05:30'), 'INV2/26-27/0001',
  'another branch gets its own prefix');
select is(
  (select array_agg(prefix order by prefix) from public.document_series
   where tenant_id = pg_temp.id('t1') and doc_type = 'invoice'),
  array['INV/', 'INV2/'], 'inactive branches get no series');

savepoint before_take;
do $$ begin perform pg_temp.take('main', '2026-12-03 10:00+05:30'); end $$;
rollback to savepoint before_take;
select is(pg_temp.take('main', '2026-12-03 10:00+05:30'), 'INV/26-27/0003',
  'a rolled-back number is given again: no gaps');
select is(pg_temp.take('main', '2027-04-05 10:00+05:30'), 'INV/27-28/0001',
  'a new financial year starts again from 1');
select throws_ok(
  $$ select pg_temp.take('closed', now()) $$,
  '22023', null, 'inactive branches cannot number');
select throws_ok(
  $$ select app_private.take_document_number(pg_temp.id('t1'), pg_temp.id('main'), 'quote', now()) $$,
  '22023', null, 'only known document types');
select is(
  app_private.take_document_number(pg_temp.id('t2'), pg_temp.id('t2main'), 'invoice', '2026-12-02 10:00+05:30') ->> 'number',
  'ABCDEFGH/0001', 'a long business prefix leaves the year out, so numbers fit in 16 characters');

-- ── The numbering page ─────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004101'); end $$;
select is(jsonb_array_length(public.document_numbering(pg_temp.id('t1'))), 2,
  'one entry per active branch');
select is(public.document_numbering(pg_temp.id('t1')) -> 0 ->> 'branch_id', pg_temp.id('main')::text,
  'the default branch first');
select is(public.document_numbering(pg_temp.id('t1')) -> 0 ->> 'financial_year', pg_temp.val('fy'),
  'the current financial year');
select is(public.document_numbering(pg_temp.id('t1')), public.document_numbering(pg_temp.id('t1')),
  'the preview takes nothing');

-- ── Changing a series ──────────────────────────────────────────────────────
select throws_ok(
  $$ select public.set_document_series(pg_temp.id('t1'), pg_temp.id('main'), 'invoice', '{"prefix": "GLW1"}') $$,
  '23514', null, 'a prefix never ends in a digit');
select throws_ok(
  $$ select public.set_document_series(pg_temp.id('t1'), pg_temp.id('main'), 'invoice',
       '{"prefix": "ABCDEFG/", "include_fy": true}') $$,
  '23514', null, 'with the year, the prefix must leave room within 16 characters');
select throws_ok(
  $$ select public.set_document_series(pg_temp.id('t1'), pg_temp.id('north'), 'invoice', '{"prefix": "INV/"}') $$,
  '23505', null, 'two branches cannot share a prefix');
select throws_ok(
  $$ select public.set_document_series(pg_temp.id('t1'), pg_temp.id('main'), 'invoice', '{"start": 5}') $$,
  '22023', null, 'unknown settings are refused');
select lives_ok(
  $$ select public.set_document_series(pg_temp.id('t1'), pg_temp.id('main'), 'invoice',
       '{"prefix": "main/", "padding": 5}') $$,
  'the owner gives Main its own prefix and 5 digits');
select ok(
  (select prefix = 'MAIN/' and padding = 5 from public.document_series
   where branch_id = pg_temp.id('main') and doc_type = 'invoice'),
  'stored upper-cased');
reset role;

-- Taken first, checked in a later statement (a statement doesn't see its own changes).
insert into vals values ('main_now', pg_temp.take('main', now()));
select is(pg_temp.val('main_now'),
  'MAIN/' || app_private.fy_part(pg_temp.val('fy'))
    || lpad((select next_value - 1 from public.document_sequences
             where branch_id = pg_temp.id('main') and doc_type = 'invoice'
               and financial_year = pg_temp.val('fy'))::text, 5, '0'),
  'this year''s counter continues with the new prefix');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004101'); end $$;
select throws_ok(
  format($$ select public.set_document_series(pg_temp.id('t1'), pg_temp.id('north'), 'invoice',
              '{"prefix": "MAIN/%s", "include_fy": false}') $$, pg_temp.val('fy_part')),
  'MZ019', null, 'a prefix another branch numbered with this year is refused');
select lives_ok(
  $$ select public.set_document_series(pg_temp.id('t1'), pg_temp.id('north'), 'invoice',
       '{"prefix": "NTH-", "include_fy": false, "reset_yearly": false}') $$,
  'North numbers NTH-0001 and continues across years');
reset role;
-- North gave INV2/26-27/0001, so its count is at 2.
select is(pg_temp.take('north', '2028-04-05 10:00+05:30'), 'NTH-0002',
  'a later year continues from North''s last count');
select is(pg_temp.take('north', '2029-04-05 10:00+05:30'), 'NTH-0003',
  '... and so does the year after');

-- ── Who may change numbering ───────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004104'); end $$;
select throws_ok(
  $$ select public.document_numbering(pg_temp.id('t1')) $$,
  '42501', null, 'Staff cannot see the numbering settings');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004102'); end $$;
select throws_ok(
  $$ select public.set_document_series(pg_temp.id('t1'), pg_temp.id('main'), 'invoice', '{"prefix": "X/"}') $$,
  '42501', null, 'another business cannot change it');
reset role;

select * from finish();
rollback;
