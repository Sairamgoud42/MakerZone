-- Phase 12B: RLS performance rules for every policy, now and later
-- (docs/database/rls-policies.md, "Performance"). Each check lists the
-- offenders, so a failure says exactly what to fix.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(6);

-- Our policies: every schema we own, and storage.objects (Supabase ships none there).
create temp table policy_exprs as
select p.schemaname, p.tablename, p.policyname, p.cmd, p.permissive, p.roles,
       (quote_ident(p.schemaname) || '.' || quote_ident(p.tablename))::regclass as rel,
       coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') as expr
from pg_policies p
where p.schemaname in ('public', 'platform', 'audit')
   or (p.schemaname = 'storage' and p.tablename = 'objects');

-- Index on rel whose column `pos` (0 = first) is `col`.
create function pg_temp.has_index_at(p_rel regclass, p_col text, p_pos int, p_after text default null)
returns boolean language sql stable as $$
  select exists (
    select 1
    from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[p_pos]
    where i.indrelid = p_rel and a.attname = p_col
      and (p_after is null or exists (
        select 1 from pg_attribute b
        where b.attrelid = i.indrelid and b.attnum = i.indkey[0] and b.attname = p_after))
  )
$$;

select ok((select count(*) from policy_exprs) > 100, 'the policies are found');

-- 1. auth.* and app_private.* run once per statement: inside a subquery
--    ("(select auth.uid())", "in (select app_private.current_user_tenant_ids())"),
--    never bare, which runs them once per row.
select is(
  array(
    select distinct schemaname || '.' || tablename || ' ' || policyname || ': ' || m[1]
    from policy_exprs
    cross join lateral regexp_matches(
      expr, '(?<!SELECT |FROM |JOIN )\m((?:auth|app_private)\.[a-z_]+)\(', 'g') as m
    order by 1
  ),
  '{}'::text[],
  'policies call auth and app_private functions inside a subquery'
);

-- 2. What policies call can be cached for the statement (not volatile); the
--    helpers read memberships as their owner (security definer) with a fixed
--    search_path.
select is(
  array(
    select distinct n.nspname || '.' || f.proname || ': ' || problem
    from policy_exprs
    cross join lateral regexp_matches(
      expr, '\m(auth|app_private|public|platform)\.([a-z_]+)\(', 'g') as m
    join pg_namespace n on n.nspname = m[1]
    join pg_proc f on f.pronamespace = n.oid and f.proname = m[2]
    cross join lateral (
      select 'volatile' where f.provolatile = 'v'
      union all
      select 'not security definer' where n.nspname = 'app_private' and not f.prosecdef
      union all
      select 'no fixed search_path' where n.nspname = 'app_private'
        and not exists (select 1 from unnest(f.proconfig) c where c like 'search_path=%')
    ) as problems(problem)
    order by 1
  ),
  '{}'::text[],
  'functions in policies are stable, and helpers are security definer with a search_path'
);

-- 3. A column compared with the caller ("user_id = (select auth.uid())") has an
--    index that starts with it.
select is(
  array(
    select distinct rel::text || '.' || m[1]
    from policy_exprs
    cross join lateral regexp_matches(
      expr, '\m([a-z_]+) = \( SELECT auth\.uid\(\) AS uid\)', 'g') as m
    where schemaname <> 'storage'
      and not pg_temp.has_index_at(rel, m[1], 0)
    order by 1
  ),
  '{}'::text[],
  'columns compared with auth.uid() lead an index'
);

-- 4. A column matched against a helper's set ("branch_id in (select …)") has an
--    index that starts with it, or has it right after tenant_id (the app
--    filters by tenant too).
select is(
  array(
    select distinct rel::text || '.' || m[1]
    from policy_exprs
    cross join lateral regexp_matches(expr, '\m([a-z_]+) IN \( SELECT ', 'g') as m
    where schemaname <> 'storage'
      and not pg_temp.has_index_at(rel, m[1], 0)
      and not pg_temp.has_index_at(rel, m[1], 1, 'tenant_id')
    order by 1
  ),
  '{}'::text[],
  'columns matched against a subquery are indexed'
);

-- 5. One permissive policy per table, role and command: more are ORed and all
--    evaluated. storage.objects keeps one set per bucket (tenant-files and
--    user-files), each limited to its bucket.
select is(
  array(
    select p.schemaname || '.' || p.tablename || ' ' || r.role || ' ' || c.cmd
      || ': ' || string_agg(p.policyname, ', ' order by p.policyname)
    from policy_exprs p
    cross join lateral unnest(p.roles) as r(role)
    cross join lateral unnest(
      case when p.cmd = 'ALL' then array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] else array[p.cmd] end
    ) as c(cmd)
    where p.permissive = 'PERMISSIVE'
      and not (p.schemaname = 'storage' and p.tablename = 'objects')
    group by p.schemaname, p.tablename, r.role, c.cmd
    having count(*) > 1
    order by 1
  ),
  '{}'::text[],
  'one permissive policy per table, role and command'
);

select * from finish();
rollback;
