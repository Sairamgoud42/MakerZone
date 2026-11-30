-- Task 2.9: structural rules for every table, now and later (§13.4 rule 3, §22).
-- Each check lists the offenders, so a failure says exactly what to fix.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(5);

-- Tenant tables: public tables with a tenant_id column. Service-only tables are
-- not referenced by other tables, so they do not need unique (tenant_id, id).
create temp table tenant_tables as
select c.oid, c.relname::text as name
from pg_class c
join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
where c.relnamespace = 'public'::regnamespace and c.relkind = 'r';

-- 1. Every FK has an index that starts with one of its columns.
select is(
  array(
    select c.conrelid::regclass::text || ' (' || c.conname || ')'
    from pg_constraint c
    where c.contype = 'f'
      and c.connamespace in ('public'::regnamespace, 'platform'::regnamespace, 'audit'::regnamespace)
      -- actor columns (created_by, updated_by, …): auth.users is not deleted in practice
      and not (c.confrelid = 'auth.users'::regclass and c.confdeltype = 'n')
      -- catalogues deactivated, never deleted
      and c.confrelid not in ('platform.modules'::regclass, 'platform.usage_metrics'::regclass)
      and not exists (
        select 1 from pg_index i
        where i.indrelid = c.conrelid and i.indkey[0] = any (c.conkey)
      )
    order by 1
  ),
  array[]::text[],
  'every foreign key has a supporting index'
);

-- 2. Every tenant table has an index whose first column is tenant_id.
select is(
  array(
    select t.name from tenant_tables t
    where not exists (
      select 1 from pg_index i
      join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
      where i.indrelid = t.oid and a.attname = 'tenant_id'
    )
    order by 1
  ),
  array[]::text[],
  'every tenant table has an index leading with tenant_id'
);

-- 3. Tenant tables with an id column have unique (tenant_id, id).
select is(
  array(
    select t.name from tenant_tables t
    join pg_attribute idc on idc.attrelid = t.oid and idc.attname = 'id' and not idc.attisdropped
    join pg_attribute tc on tc.attrelid = t.oid and tc.attname = 'tenant_id'
    where t.name not in ('outbox_events')
      and not exists (
        select 1 from pg_index i
        where i.indrelid = t.oid and i.indisunique and i.indnkeyatts = 2
          and i.indkey[0] = tc.attnum and i.indkey[1] = idc.attnum
      )
    order by 1
  ),
  array[]::text[],
  'tenant tables with an id have unique (tenant_id, id)'
);

-- 4. FKs from one tenant table to another (not to tenants itself) include tenant_id.
select is(
  array(
    select c.conrelid::regclass::text || ' (' || c.conname || ')'
    from pg_constraint c
    join tenant_tables src on src.oid = c.conrelid
    join tenant_tables dst on dst.oid = c.confrelid
    join pg_attribute tc on tc.attrelid = c.conrelid and tc.attname = 'tenant_id'
    where c.contype = 'f'
      and not (tc.attnum = any (c.conkey))
    order by 1
  ),
  array[]::text[],
  'foreign keys between tenant tables are composite (tenant_id, …)'
);

-- 5. Every primary key exists (no heap tables without identity).
select is(
  array(
    select n.nspname || '.' || c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'platform', 'audit') and c.relkind = 'r'
      and not exists (select 1 from pg_constraint p where p.conrelid = c.oid and p.contype = 'p')
    order by 1
  ),
  array[]::text[],
  'every table has a primary key'
);

select * from finish();
rollback;
