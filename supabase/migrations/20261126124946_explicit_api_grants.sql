-- Phase 2 · Task 2.1: no automatic table/sequence grants to API roles, on every stack.
--
-- Supabase cloud projects and the CLI local stack (used in CI) ship different
-- default privileges for new objects in `public`:
--   cloud:  authenticated / service_role get only TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
--   local:  authenticated / service_role also get SELECT, INSERT, UPDATE, DELETE
-- Both are wrong for us (TRUNCATE bypasses RLS; CI must test what runs in the
-- cloud), so all defaults are removed. Every table migration grants exactly
-- what each role needs, next to its RLS policies:
--   grant select, insert, update, delete on public.<table> to authenticated;
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated, service_role;
