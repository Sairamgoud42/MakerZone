-- What our migrations add to Supabase's own schemas (auth, storage), as
-- statements (scripts/backup/backup.sh writes them to supabase-schemas.sql).
-- The CLI's schema dump leaves those schemas out, and with them:
--   * our policies on storage.objects, which keep each business's files apart
--     (a new project has no policies there, so every one listed is ours)
--   * our triggers on auth and storage tables, e.g. on_auth_user_created, which
--     sets up each new sign-up (ours: their function lives in our schemas)
-- restore.sh runs these after the data, once our functions exist.
select statement
from (
  select 1 as step, tablename::text as name,
    format('create policy %I on %I.%I as %s for %s to %s%s%s;',
      policyname, schemaname, tablename, permissive, cmd,
      array_to_string(roles, ', '),
      coalesce(' using (' || qual || ')', ''),
      coalesce(' with check (' || with_check || ')', '')) as statement
  from pg_policies
  where schemaname = 'storage'
  union all
  select 2, t.tgname::text, pg_get_triggerdef(t.oid) || ';'
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  join pg_proc p on p.oid = t.tgfoid
  join pg_namespace pn on pn.oid = p.pronamespace
  where not t.tgisinternal
    and n.nspname in ('auth', 'storage')
    and pn.nspname in ('public', 'platform', 'audit', 'app_private')
) s
order by step, name, statement;
