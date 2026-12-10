-- The source's extensions, as statements (scripts/backup/backup.sh writes them
-- to extensions.sql). restore.sh creates them first, under the new project's
-- own default privileges, as our first migration did, before it tightens the
-- defaults (default-privileges.sql). Created later, their functions would not
-- be callable by the API roles (citext's comparisons, for one).
-- Ones Supabase installs in every project already exist: IF NOT EXISTS.
select format('create extension if not exists %I with schema %I;', e.extname, n.nspname)
from pg_extension e
join pg_namespace n on n.oid = e.extnamespace
where e.extname <> 'plpgsql'
order by e.extname;
