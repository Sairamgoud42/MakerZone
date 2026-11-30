-- Task 2.1: schemas, extensions, default privileges, updated_at trigger
-- (migrations 20261126122412_foundation and 20261126124946_explicit_api_grants).
-- Run: pnpm supabase test db (local stack, CI) · each test file runs in a transaction and rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(25);

-- ── Schemas ────────────────────────────────────────────────────────────────
select has_schema('platform');
select has_schema('audit');
select has_schema('app_private');

-- ── Extensions (all in the extensions schema) ─────────────────────────────
-- Three-argument form: with two, pgTAP reads (extension, description).
select has_extension('extensions', 'pgcrypto',   'pgcrypto is installed in extensions');
select has_extension('extensions', 'citext',     'citext is installed in extensions');
select has_extension('extensions', 'btree_gist', 'btree_gist is installed in extensions');
select has_extension('extensions', 'pg_trgm',    'pg_trgm is installed in extensions');

-- ── Private schemas are closed to API roles ───────────────────────────────
select schema_privs_are('platform',    'anon',          array[]::text[]);
select schema_privs_are('platform',    'authenticated', array['USAGE'],
  'authenticated may use platform (PLAT-R tables, readable via RLS)');
select schema_privs_are('audit',       'anon',          array[]::text[]);
select schema_privs_are('audit',       'authenticated', array['USAGE'],
  'authenticated may use audit (logs readable with audit_log.view)');
select schema_privs_are('app_private', 'anon',          array[]::text[]);
select schema_privs_are('app_private', 'authenticated', array[]::text[]);

-- ── Default privileges for new objects in public ──────────────────────────
create table public.zz_probe_table (id int primary key);
create function public.zz_probe_fn() returns int language sql as 'select 1';

select table_privs_are('public', 'zz_probe_table', 'anon', array[]::text[],
  'new public tables are not granted to anon');
select table_privs_are('public', 'zz_probe_table', 'authenticated', array[]::text[],
  'new public tables are not granted to authenticated (each migration grants explicitly)');
select table_privs_are('public', 'zz_probe_table', 'service_role', array[]::text[],
  'new public tables are not granted to service_role either');
select function_privs_are('public', 'zz_probe_fn', array[]::text[], 'anon', array[]::text[],
  'new public functions are not executable by anon');
select function_privs_are('public', 'zz_probe_fn', array[]::text[], 'authenticated', array[]::text[],
  'new public functions are not executable by authenticated');

create function app_private.zz_probe_fn() returns int language sql as 'select 1';
select function_privs_are('app_private', 'zz_probe_fn', array[]::text[], 'authenticated', array[]::text[],
  'new functions in other schemas are not executable by default either');

-- ── updated_at trigger ─────────────────────────────────────────────────────
select function_returns('app_private', 'set_updated_at', array[]::text[], 'trigger');
select is(
  (select proconfig from pg_proc where oid = 'app_private.set_updated_at()'::regprocedure),
  array['search_path=""'],
  'set_updated_at pins an empty search_path'
);

create table public.zz_probe_rows (
  id         int primary key,
  name       text not null,
  updated_at timestamptz not null default now()
);
create trigger set_updated_at before update on public.zz_probe_rows
  for each row execute function app_private.set_updated_at();

-- Seed an old timestamp without the trigger.
alter table public.zz_probe_rows disable trigger set_updated_at;
insert into public.zz_probe_rows values (1, 'a', '2000-01-01');
alter table public.zz_probe_rows enable trigger set_updated_at;

update public.zz_probe_rows set name = 'b' where id = 1;
select is((select updated_at from public.zz_probe_rows where id = 1), now(),
  'an update sets updated_at to now()');

update public.zz_probe_rows set updated_at = '1999-01-01' where id = 1;
select is((select updated_at from public.zz_probe_rows where id = 1), now(),
  'clients cannot set updated_at themselves');

-- The trigger must also fire for API roles, which have no access to app_private.
alter table public.zz_probe_rows disable trigger set_updated_at;
update public.zz_probe_rows set updated_at = '2000-01-01' where id = 1;
alter table public.zz_probe_rows enable trigger set_updated_at;
grant select, update on public.zz_probe_rows to authenticated;

set local role authenticated;
select lives_ok(
  $$ update public.zz_probe_rows set name = 'c' where id = 1 $$,
  'authenticated can update a table whose trigger lives in app_private'
);
reset role;
set local search_path = public, extensions;

select is((select updated_at from public.zz_probe_rows where id = 1), now(),
  'the trigger fired for authenticated');

select * from finish();
rollback;
