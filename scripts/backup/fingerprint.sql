-- Fingerprint of a database, to compare a backup's source with its restore
-- (docs/runbooks/backup-restore.md):
--
--   psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 -f scripts/backup/fingerprint.sql
--
-- One line per fact, in a fixed order, so `diff` shows what a restore lost.
-- "rows" lines change with use; every other line is structure, which a restore
-- must bring back exactly. Our schemas: public, platform, audit, app_private;
-- plus what we add to Supabase's auth and storage schemas.

-- Rows per table: ours, the users and how they sign in, files, migration history.
select format('rows %s.%s %s', n.nspname, c.relname,
  (xpath('/row/n/text()',
    query_to_xml(format('select count(*) as n from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text)
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p')
  and (n.nspname in ('public', 'platform', 'audit', 'app_private')
    or (n.nspname, c.relname) in (
      ('auth', 'users'), ('auth', 'identities'), ('auth', 'mfa_factors'),
      ('storage', 'buckets'), ('storage', 'objects'),
      ('supabase_migrations', 'schema_migrations')))
order by 1;

-- Tables, their column count and row-level security.
select format('table %s.%s columns=%s rls=%s force_rls=%s', n.nspname, c.relname,
  (select count(*) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped),
  c.relrowsecurity, c.relforcerowsecurity)
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p') and n.nspname in ('public', 'platform', 'audit', 'app_private')
order by 1;

-- Views.
select format('view %s.%s', schemaname, viewname)
from pg_views
where schemaname in ('public', 'platform', 'audit', 'app_private')
order by 1;

-- Policies, the storage ones included (tenant files).
select format('policy %s.%s %s %s %s to %s', schemaname, tablename, policyname, permissive, cmd,
  array_to_string(roles, ','))
from pg_policies
where schemaname in ('public', 'platform', 'audit', 'app_private', 'storage')
order by 1;

-- Functions, whether they run as their owner, and who may call them.
select format('function %s.%s(%s) definer=%s execute=%s', n.nspname, p.proname,
  pg_get_function_identity_arguments(p.oid), p.prosecdef,
  array_to_string(array(
    select r.rolname from pg_roles r
    where r.rolname in ('anon', 'authenticated', 'service_role')
      and has_function_privilege(r.oid, p.oid, 'EXECUTE')
    order by 1), ','))
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public', 'platform', 'audit', 'app_private')
order by 1;

-- Triggers and whether they are enabled, ours on auth and storage tables included.
select format('trigger %s.%s %s enabled=%s', n.nspname, c.relname, t.tgname, t.tgenabled)
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where not t.tgisinternal
  and n.nspname in ('public', 'platform', 'audit', 'app_private', 'auth', 'storage')
order by 1;

-- Indexes and constraints.
select format('index %s.%s', schemaname, indexname)
from pg_indexes
where schemaname in ('public', 'platform', 'audit', 'app_private')
order by 1;

select format('constraint %s.%s %s %s', n.nspname, c.relname, con.conname, con.contype)
from pg_constraint con
join pg_class c on c.oid = con.conrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public', 'platform', 'audit', 'app_private')
order by 1;

-- Table grants to the API roles.
select format('grant %s.%s %s %s', table_schema, table_name, grantee,
  string_agg(privilege_type, ',' order by privilege_type))
from information_schema.role_table_grants
where table_schema in ('public', 'platform', 'audit', 'app_private')
  and grantee in ('anon', 'authenticated', 'service_role')
group by table_schema, table_name, grantee
order by 1;

-- Default privileges on what postgres creates (migrations): new objects must
-- not be exposed to the API roles by accident.
select format('default %s %s %s', coalesce(n.nspname, '*'), d.defaclobjtype,
  array_to_string(array(
    select case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee) end
      || ':' || a.privilege_type
    from aclexplode(d.defaclacl) a
    order by 1), ','))
from pg_default_acl d
left join pg_namespace n on n.oid = d.defaclnamespace
where d.defaclrole = 'postgres'::regrole
order by 1;

-- Sequences and where they stand.
select format('sequence %s.%s %s', schemaname, sequencename, coalesce(last_value::text, 'unused'))
from pg_sequences
where schemaname in ('public', 'platform', 'audit', 'app_private')
order by 1;

-- Extensions, and how many of their functions the API can call (citext's
-- comparisons must stay callable by signed-in users). No versions: a new
-- project may come with newer ones.
select format('extension %s functions=%s callable_by_authenticated=%s', e.extname,
  count(p.oid), count(p.oid) filter (where has_function_privilege('authenticated', p.oid, 'EXECUTE')))
from pg_extension e
left join pg_depend d
  on d.refobjid = e.oid and d.deptype = 'e' and d.classid = 'pg_proc'::regclass
left join pg_proc p on p.oid = d.objid
group by e.extname
order by 1;
