-- Our policies on Supabase's storage tables, as CREATE POLICY statements
-- (scripts/backup/backup.sh). The CLI's schema dump skips the managed storage
-- schema, so the tenant-file policies would otherwise be lost on a restore.
-- A new project has no policies there, so every one listed is ours.
select format(
  'create policy %I on %I.%I as %s for %s to %s%s%s;',
  policyname,
  schemaname,
  tablename,
  permissive,
  cmd,
  array_to_string(roles, ', '),
  coalesce(' using (' || qual || ')', ''),
  coalesce(' with check (' || with_check || ')', '')
)
from pg_policies
where schemaname = 'storage'
order by tablename, policyname;
