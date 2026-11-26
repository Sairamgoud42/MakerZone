-- Phase 2 · Task 2.1: schemas, extensions, default privileges, updated_at trigger.
-- Conventions for every migration: docs/database/migrations.md

-- ── Extensions ─────────────────────────────────────────────────────────────
-- In the `extensions` schema (Supabase convention), never in `public`.
-- gen_random_uuid() is built into Postgres 13+; pgcrypto adds digest/hmac/crypt.
create extension if not exists pgcrypto   with schema extensions;
create extension if not exists citext     with schema extensions;  -- case-insensitive email/slug
create extension if not exists btree_gist with schema extensions;  -- exclusion constraints (double booking)
create extension if not exists pg_trgm    with schema extensions;  -- fuzzy search on names/phones

-- ── Schemas (requirements §22) ─────────────────────────────────────────────
-- public       tenant business tables, RLS on every table, exposed via the Data API
-- platform     plans, modules, feature flags, platform admins (not exposed)
-- audit        append-only audit trail (not exposed)
-- app_private  security-definer helpers and trigger functions (not exposed)
create schema if not exists platform;
create schema if not exists audit;
create schema if not exists app_private;

comment on schema platform    is 'Platform configuration: plans, modules, feature flags, platform admins. Not exposed via the Data API.';
comment on schema audit       is 'Append-only audit trail. Written only by functions; never updated or deleted.';
comment on schema app_private is 'Security-definer helpers and trigger functions. Not exposed via the Data API.';

-- Closed by default. Later migrations grant exactly what is needed
-- (e.g. usage on app_private for the RLS helper functions in Task 2.8).
revoke all on schema platform, audit, app_private from public, anon, authenticated;

-- ── Default privileges ─────────────────────────────────────────────────────
-- Supabase grants every new table, sequence and function in `public` to anon
-- and authenticated. We tighten that for objects created by migrations (role postgres):
--   * anon gets nothing by default: public access goes through explicitly
--     granted security-definer functions only (§13.2).
--   * authenticated keeps table/sequence access (RLS decides which rows).
--   * functions are callable by nobody until a migration grants EXECUTE,
--     so no function becomes a public RPC endpoint by accident.
alter default privileges for role postgres in schema public
  revoke all on tables from anon;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon;

-- Postgres itself grants EXECUTE on every new function to PUBLIC. That grant is
-- global, and a per-schema rule cannot take away a global one, so it is revoked
-- globally (every schema) for objects created by postgres.
alter default privileges for role postgres
  revoke execute on functions from public;
-- Supabase's own per-schema grants to the API roles.
alter default privileges for role postgres in schema public
  revoke execute on functions from anon, authenticated;

-- ── updated_at trigger ─────────────────────────────────────────────────────
-- Every table with updated_at gets:
--   create trigger set_updated_at before update on <table>
--     for each row execute function app_private.set_updated_at();
-- It always overwrites updated_at, so clients cannot set it themselves.
create or replace function app_private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

comment on function app_private.set_updated_at() is
  'BEFORE UPDATE trigger: sets updated_at to the transaction time.';

revoke all on function app_private.set_updated_at() from public;
