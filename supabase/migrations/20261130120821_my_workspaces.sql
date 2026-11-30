-- Phase 3 · Task 3.5: the caller's workspaces, for the tenant and branch switchers (§3.3, §13.2).
--
-- One row per active membership in a business that is not closed, with the
-- branches the member may work in (active branches only: every branch when
-- all_branches, otherwise the assigned ones) and their role keys. Suspended
-- businesses are listed with their status so the UI can explain why they
-- cannot be opened; the app never makes one the active business.
--
-- The active business and branch themselves are chosen by the client
-- (X-Tenant-Id / X-Branch-Id, or cookies on the web) and checked against this
-- list on every request. Order: businesses the caller owns first, then by
-- join date, so the fallback "first workspace" is stable.

create or replace function public.my_workspaces()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'tenant_id', t.id,
        'membership_id', tu.id,
        'slug', t.slug::text,
        'display_name', t.display_name,
        'business_type', t.business_type,
        'tenant_status', t.status,
        'is_owner', tu.is_owner,
        'all_branches', tu.all_branches,
        'roles', coalesce((
          select jsonb_agg(r.key order by r.key)
          from public.user_roles ur
          join public.roles r on r.tenant_id = ur.tenant_id and r.id = ur.role_id
          where ur.tenant_id = tu.tenant_id and ur.tenant_user_id = tu.id
        ), '[]'::jsonb),
        'branches', coalesce((
          select jsonb_agg(
            jsonb_build_object('id', b.id, 'name', b.name, 'code', b.code, 'is_default', b.is_default)
            order by b.is_default desc, b.name, b.id
          )
          from public.tenant_branches b
          where b.tenant_id = tu.tenant_id
            and b.is_active
            and (
              tu.all_branches
              or exists (
                select 1 from public.tenant_user_branches tub
                where tub.tenant_id = tu.tenant_id and tub.tenant_user_id = tu.id and tub.branch_id = b.id
              )
            )
        ), '[]'::jsonb)
      )
      order by tu.is_owner desc, tu.joined_at, t.display_name, t.id
    ),
    '[]'::jsonb
  )
  from public.tenant_users tu
  join public.tenants t on t.id = tu.tenant_id
  where tu.user_id = (select auth.uid())
    and tu.status = 'active'
    and t.status <> 'closed'
$$;

revoke all on function public.my_workspaces() from public, anon;
grant execute on function public.my_workspaces() to authenticated;
