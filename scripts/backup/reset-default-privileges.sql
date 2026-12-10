-- Run by restore.sh on the NEW project, before the source's default privileges
-- (default-privileges.sql) and the schema: takes away every default grant the
-- new project gives on objects postgres creates (Supabase gives anon,
-- authenticated and service_role everything in public), so only the source's
-- defaults are in force while the restore creates its objects.
do $$
declare
  entry record;
begin
  for entry in
    select
      n.nspname,
      case d.defaclobjtype
        when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions'
        when 'T' then 'types' when 'n' then 'schemas'
      end as objects,
      case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as grantee
    from pg_default_acl d
    left join pg_namespace n on n.oid = d.defaclnamespace
    cross join lateral aclexplode(d.defaclacl) a
    where d.defaclrole = 'postgres'::regrole
      and a.grantee <> 'postgres'::regrole
  loop
    execute format('alter default privileges for role postgres%s revoke all on %s from %s',
      case when entry.nspname is null then '' else format(' in schema %I', entry.nspname) end,
      entry.objects, entry.grantee);
  end loop;
end
$$;
