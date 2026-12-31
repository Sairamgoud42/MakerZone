-- Task 3.7: public site lookups (migration 20261130125234_public_site_lookup).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(12);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000001701', 'a@example.com');

insert into public.tenants (id, slug, legal_name, display_name, business_type, owner_user_id, status) values
  ('00000000-0000-0000-0000-00000000f701', 'site-one', 'One Pvt Ltd', 'Glow Salon', 'salon', '00000000-0000-0000-0000-000000001701', 'active'),
  ('00000000-0000-0000-0000-00000000f702', 'site-two', 'Two Pvt Ltd', 'Two', 'clinic', '00000000-0000-0000-0000-000000001701', 'suspended');
insert into public.tenant_branding (tenant_id, primary_colour) values
  ('00000000-0000-0000-0000-00000000f701', '#e11d48');

insert into public.tenant_domains (tenant_id, hostname, type, status, verification_token, verified_at, is_primary, removed_at) values
  ('00000000-0000-0000-0000-00000000f701', 'www.glowsalon.com', 'custom', 'active', 'tok1', now(), true, null),
  ('00000000-0000-0000-0000-00000000f701', 'pending.glowsalon.com', 'custom', 'pending_verification', 'tok2', null, false, null),
  ('00000000-0000-0000-0000-00000000f701', 'old.glowsalon.com', 'custom', 'removed', 'tok3', now(), false, now()),
  ('00000000-0000-0000-0000-00000000f702', 'www.twoclinic.com', 'custom', 'active', 'tok4', now(), true, null);

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'public_site_by_slug', array['text'], 'anon', array['EXECUTE'],
  'anyone can look up a site by slug');
select function_privs_are('public', 'public_site_by_hostname', array['text'], 'anon', array['EXECUTE'],
  'anyone can look up a site by hostname');

set local role anon;

-- ── By slug ────────────────────────────────────────────────────────────────
select is(
  public.public_site_by_slug('Site-One') - 'tenant_id',
  jsonb_build_object('slug', 'site-one', 'display_name', 'Glow Salon', 'business_type', 'salon',
    'primary_colour', '#e11d48', 'theme', 'system', 'primary_hostname', 'www.glowsalon.com',
    'logo_version', null, 'favicon_version', null),
  'an active business is found by slug, with public fields only');
select ok(
  not (public.public_site_by_slug('site-one') ?| array['legal_name', 'owner_user_id', 'pan', 'email', 'phone']),
  'private business fields are not exposed');
select is(public.public_site_by_slug('site-two'), null, 'a suspended business has no site');
select is(public.public_site_by_slug('nobody'), null, 'an unknown slug has no site');

-- ── By custom domain ───────────────────────────────────────────────────────
select is(public.public_site_by_hostname('WWW.GlowSalon.com') ->> 'slug', 'site-one',
  'a verified, active custom domain finds its business');
select is(public.public_site_by_hostname('pending.glowsalon.com'), null, 'an unverified domain is not served');
select is(public.public_site_by_hostname('old.glowsalon.com'), null, 'a removed domain is not served');
select is(public.public_site_by_hostname('www.twoclinic.com'), null, 'a suspended business''s domain is not served');
select is(public.public_site_by_hostname('evil.example.com'), null, 'an unknown domain has no site');

reset role;

-- ── Anon still has no table access ─────────────────────────────────────────
set local role anon;
select throws_ok($$ select * from public.tenant_domains $$, '42501', null,
  'anon cannot read tenant_domains directly');
reset role;

select * from finish();
rollback;
