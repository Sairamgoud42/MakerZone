-- Phase 3 · Task 3.7: hostname resolver lookups (§18.1).
--
-- The proxy classifies the Host header in code; these two functions confirm a
-- business host against the database. Callable without a session (the
-- business's public pages), so they return only public fields, and only for:
--   * <slug>.<platform>: an active business with that slug
--   * a custom domain: a verified, active tenant_domains row of an active business
-- Anything else is null, and the app answers 404 (never another business).

create or replace function app_private.public_site(p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'tenant_id', t.id,
    'slug', t.slug::text,
    'display_name', coalesce(b.app_name, t.display_name),
    'business_type', t.business_type,
    'primary_colour', b.primary_colour,
    'theme', coalesce(b.theme, 'system'),
    'primary_hostname', (
      select d.hostname::text from public.tenant_domains d
      where d.tenant_id = t.id and d.is_primary and d.status = 'active'
    )
  )
  from public.tenants t
  left join public.tenant_branding b on b.tenant_id = t.id
  where t.id = p_tenant_id and t.status = 'active'
$$;

revoke all on function app_private.public_site(uuid) from public;

create or replace function public.public_site_by_slug(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.public_site(t.id)
  from public.tenants t
  where t.slug = lower(btrim(p_slug)) and t.status = 'active'
$$;

create or replace function public.public_site_by_hostname(p_hostname text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.public_site(d.tenant_id)
  from public.tenant_domains d
  join public.tenants t on t.id = d.tenant_id and t.status = 'active'
  where d.hostname = lower(btrim(p_hostname))
    and d.status = 'active'
    and d.verified_at is not null
$$;

revoke all on function public.public_site_by_slug(text) from public;
revoke all on function public.public_site_by_hostname(text) from public;
grant execute on function public.public_site_by_slug(text) to anon, authenticated;
grant execute on function public.public_site_by_hostname(text) to anon, authenticated;
