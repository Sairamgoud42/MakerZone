-- Task 12.5: full white label (§18.3). The business's logo and favicon on its
-- site and its branded team sign-in page; its branding on team invitations
-- and auth emails.
--
-- Branding images stay in the private tenant-files bucket. The app serves a
-- business's logo and favicon at /api/branding/{slug}/{kind}?v={version}.
-- The version changes with the image, so a URL with the current version is
-- cached for a year; an older one gets the current image, cached briefly.
-- A version names an image without saying where it is stored.

-- ── The public site: which logo and favicon to show ─────────────────────────
create or replace function app_private.branding_version(p_file_id uuid)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_file_id is null then null else left(md5(p_file_id::text), 12) end
$$;

revoke all on function app_private.branding_version(uuid) from public;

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
    ),
    'logo_version', app_private.branding_version(b.logo_file_id),
    'favicon_version', app_private.branding_version(b.favicon_file_id)
  )
  from public.tenants t
  left join public.tenant_branding b on b.tenant_id = t.id
  where t.id = p_tenant_id and t.status = 'active'
$$;

revoke all on function app_private.public_site(uuid) from public;

-- ── The image behind a version (service role: the app streams it) ───────────
-- { path, mime, version } of an active business's logo or favicon, or null.
create or replace function public.branding_image(p_slug text, p_kind text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'path', f.path,
    'mime', f.mime,
    'version', app_private.branding_version(f.id)
  )
  from public.tenants t
  join public.tenant_branding b on b.tenant_id = t.id
  join public.files f
    on f.tenant_id = t.id
   and f.id = case p_kind when 'logo' then b.logo_file_id when 'favicon' then b.favicon_file_id end
  where t.slug = lower(btrim(p_slug))
    and t.status = 'active'
    and f.deleted_at is null
$$;

-- ── Branding for emails the platform sends for a business (service role) ────
-- An active business's name, sender name, colour and logo, for its team
-- invitations; null otherwise.
create or replace function public.email_branding(p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'tenant_id', t.id,
    'slug', t.slug::text,
    'name', coalesce(b.app_name, t.display_name),
    'email_from_name', coalesce(b.email_from_name, b.app_name, t.display_name),
    'primary_colour', b.primary_colour,
    'logo_version', app_private.branding_version(b.logo_file_id)
  )
  from public.tenants t
  left join public.tenant_branding b on b.tenant_id = t.id
  where t.id = p_tenant_id and t.status = 'active'
$$;

-- ── Branding for an auth email (service role: the Send Email Hook) ──────────
-- The same, for a sign-in, password or email-change email, when the person it
-- goes to belongs to the business (an active or invited member). Anyone can
-- ask for a password reset with any business in the link, so the branding is
-- only used for its own team; anyone else gets MakerZone's. null otherwise.
create or replace function public.auth_email_branding(p_slug text, p_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select public.email_branding(t.id)
  from public.tenants t
  where t.slug = lower(btrim(p_slug))
    and exists (
      select 1 from public.tenant_users u
      where u.tenant_id = t.id and u.user_id = p_user_id and u.status in ('active', 'invited')
    )
$$;

revoke all on function public.branding_image(text, text) from public, anon, authenticated;
revoke all on function public.email_branding(uuid) from public, anon, authenticated;
revoke all on function public.auth_email_branding(text, uuid) from public, anon, authenticated;
grant execute on function public.branding_image(text, text) to service_role;
grant execute on function public.email_branding(uuid) to service_role;
grant execute on function public.auth_email_branding(text, uuid) to service_role;
