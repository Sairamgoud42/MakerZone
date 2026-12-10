-- The source's default privileges for objects that postgres creates, as
-- statements (scripts/backup/backup.sh writes them to default-privileges.sql).
--
-- Our migrations take away the grants Supabase gives every new table, sequence
-- and function in public (anon gets nothing; no function is callable until a
-- migration grants it). A new project still has Supabase's defaults, and the
-- dump's GRANTs assume objects start with none. So restore.sh clears the new
-- project's defaults (reset-default-privileges.sql) and applies these BEFORE
-- the schema loads: restored objects then get exactly the source's grants.
--
-- Per entry: take away what a new project grants (built-in and Supabase's),
-- then grant what the source's entry holds.
with entries as (
  select
    format('alter default privileges for role postgres%s',
      case when n.nspname is null then '' else format(' in schema %I', n.nspname) end) as head,
    case d.defaclobjtype
      when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions'
      when 'T' then 'types' when 'n' then 'schemas'
    end as objects,
    d.defaclacl
  from pg_default_acl d
  left join pg_namespace n on n.oid = d.defaclnamespace
  where d.defaclrole = 'postgres'::regrole
)
select statement
from (
  select head, objects, 0 as step,
    format('%s revoke all on %s from public, anon, authenticated, service_role;', head, objects) as statement
  from entries
  union all
  select head, objects, 1,
    format('%s grant %s on %s to %s;', head, a.privilege_type, objects,
      case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end)
  from entries, aclexplode(entries.defaclacl) a
  where a.grantee <> 'postgres'::regrole
) s
order by head, objects, step, statement;
