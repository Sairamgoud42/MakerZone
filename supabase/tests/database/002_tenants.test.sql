-- Task 2.2: tenants, tenant_settings, tenant_branding, tenant_branches, profiles
-- (migration 20261126132144_create_tenants).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(46);

-- ── Tables, RLS, privileges ────────────────────────────────────────────────
select has_table('public', 'tenants', 'tenants exists');
select has_table('public', 'tenant_settings', 'tenant_settings exists');
select has_table('public', 'tenant_branding', 'tenant_branding exists');
select has_table('public', 'tenant_branches', 'tenant_branches exists');
select has_table('public', 'profiles', 'profiles exists');

select ok((select relrowsecurity from pg_class where oid = 'public.tenants'::regclass), 'RLS on tenants');
select ok((select relrowsecurity from pg_class where oid = 'public.tenant_settings'::regclass), 'RLS on tenant_settings');
select ok((select relrowsecurity from pg_class where oid = 'public.tenant_branding'::regclass), 'RLS on tenant_branding');
select ok((select relrowsecurity from pg_class where oid = 'public.tenant_branches'::regclass), 'RLS on tenant_branches');
select ok((select relrowsecurity from pg_class where oid = 'public.profiles'::regclass), 'RLS on profiles');

select is(
  (select count(*)::int from information_schema.role_table_grants
   where table_schema = 'public'
     and table_name in ('tenants', 'tenant_settings', 'tenant_branding', 'tenant_branches', 'profiles')
     and grantee in ('anon', 'authenticated', 'service_role')),
  0,
  'API roles have no privileges on these tables yet (granted with policies in 2.8)'
);

-- ── profiles are created with the auth user ────────────────────────────────
insert into auth.users (id, email, raw_user_meta_data)
values ('00000000-0000-0000-0000-0000000000a1', 'owner@example.com', '{"full_name": "  Asha Rao  "}');
insert into auth.users (id, email)
values ('00000000-0000-0000-0000-0000000000a2', 'other@example.com');

select is((select full_name from public.profiles where user_id = '00000000-0000-0000-0000-0000000000a1'),
  'Asha Rao', 'a profile is created from the sign-up metadata (trimmed)');
select ok(exists (select 1 from public.profiles
                  where user_id = '00000000-0000-0000-0000-0000000000a2' and full_name is null),
  'a profile is created without a name when none is given');

-- ── tenants ────────────────────────────────────────────────────────────────
create function pg_temp.new_tenant(p_slug text, p_type text default 'salon', p_status text default 'active', p_pan text default null)
returns uuid language sql as $$
  insert into public.tenants (slug, legal_name, display_name, business_type, status, pan, owner_user_id)
  values (p_slug, 'Acme Pvt Ltd', 'Acme', p_type, p_status, p_pan, '00000000-0000-0000-0000-0000000000a1')
  returning id
$$;

select lives_ok($$ select pg_temp.new_tenant('acme-salon', p_pan => 'ABCDE1234F') $$, 'a valid tenant is accepted');
select throws_ok($$ select pg_temp.new_tenant('Acme') $$, '23514', null, 'slugs must be lowercase');
select throws_ok($$ select pg_temp.new_tenant('ab') $$, '23514', null, 'slugs need at least 3 characters');
select throws_ok($$ select pg_temp.new_tenant('-acme') $$, '23514', null, 'slugs cannot start with a hyphen');
select throws_ok($$ select pg_temp.new_tenant('ac--me') $$, '23514', null, 'slugs cannot contain a double hyphen (punycode)');
select throws_ok($$ select pg_temp.new_tenant('admin') $$, '23514', null, 'reserved slugs are rejected');
select throws_ok($$ select pg_temp.new_tenant('acme-salon') $$, '23505', null, 'slugs are unique');
select throws_ok($$ select pg_temp.new_tenant('acme-2', p_type => 'bakery') $$, '23514', null, 'unknown business types are rejected');
select throws_ok($$ select pg_temp.new_tenant('acme-3', p_status => 'deleted') $$, '23514', null, 'unknown statuses are rejected');
select throws_ok($$ select pg_temp.new_tenant('acme-4', p_pan => 'abcde1234f') $$, '23514', null, 'PAN must be in the official format');

-- Two tenants for the rest of the file.
create temp table t as
  select (select id from public.tenants where slug = 'acme-salon') as a,
         pg_temp.new_tenant('beta-clinic', 'clinic') as b;

-- ── tenant_settings ────────────────────────────────────────────────────────
insert into public.tenant_settings (tenant_id) select a from t;
select results_eq(
  $$ select timezone, currency::text, locale, date_format, first_day_of_week, fy_start_month, tax_mode
     from public.tenant_settings where tenant_id = (select a from t) $$,
  $$ values ('Asia/Kolkata', 'INR', 'en-IN', 'DD/MM/YYYY', 1::smallint, 4::smallint, 'exclusive') $$,
  'settings default to India: Asia/Kolkata, INR, FY from April, prices exclusive of tax'
);
select throws_ok($$ update public.tenant_settings set timezone = 'IST' $$, '23514', null, 'timezone abbreviations are rejected');
select throws_ok($$ update public.tenant_settings set timezone = 'Mars/Phobos' $$, '23514', null, 'unknown timezones are rejected');
select throws_ok($$ update public.tenant_settings set timezone = '+05:30' $$, '23514', null, 'UTC offsets are rejected (use IANA names)');
select throws_ok($$ update public.tenant_settings set currency = 'inr' $$, '23514', null, 'currency must be an uppercase ISO code');

-- ── tenant_branding ────────────────────────────────────────────────────────
select lives_ok($$ insert into public.tenant_branding (tenant_id, primary_colour) select a, '#7c3aed' from t $$,
  'a normalised hex colour is accepted');
select throws_ok($$ update public.tenant_branding set primary_colour = '#7C3AED' $$, '23514', null,
  'colours are stored lowercase');
select throws_ok($$ update public.tenant_branding set secondary_colour = '#abc' $$, '23514', null,
  'colours are stored as 6-digit hex');

-- ── tenant_branches ────────────────────────────────────────────────────────
select lives_ok(
  $$ insert into public.tenant_branches (tenant_id, name, code, gstin, state_code, is_default)
     select a, 'Indiranagar', 'BLR1', '29ABCDE1234F1Z5', '29', true from t $$,
  'a branch with a matching GSTIN and state code is accepted'
);
select throws_ok(
  $$ insert into public.tenant_branches (tenant_id, name, code, gstin, state_code)
     select a, 'Wrong state', 'BLR2', '29ABCDE1234F1Z5', '27' from t $$,
  '23514', null, 'the GSTIN must start with the branch state code'
);
select throws_ok(
  $$ insert into public.tenant_branches (tenant_id, name, code, gstin) select a, 'Bad', 'BLR3', '29ABCDE1234F1X5' from t $$,
  '23514', null, 'GSTINs must be in the official format'
);
select throws_ok(
  $$ insert into public.tenant_branches (tenant_id, name, code) select a, 'Duplicate', 'BLR1' from t $$,
  '23505', null, 'branch codes are unique within a tenant'
);
select lives_ok(
  $$ insert into public.tenant_branches (tenant_id, name, code, is_default) select b, 'Main', 'BLR1', true from t $$,
  'another tenant may use the same branch code'
);
select throws_ok(
  $$ insert into public.tenant_branches (tenant_id, name, code, is_default) select a, 'Second', 'BLR4', true from t $$,
  '23505', null, 'a tenant has at most one default branch'
);
select throws_ok(
  $$ update public.tenant_branches set is_active = false where is_default and tenant_id = (select a from t) $$,
  '23514', null, 'the default branch cannot be deactivated'
);
select throws_ok(
  $$ insert into public.tenant_branches (tenant_id, name, code) select a, 'Lower', 'blr5' from t $$,
  '23514', null, 'branch codes are uppercase'
);

-- ── triggers and function privileges ───────────────────────────────────────
select has_trigger('public', 'tenants', 'set_updated_at', 'updated_at trigger on tenants');
select has_trigger('public', 'tenant_settings', 'set_updated_at', 'updated_at trigger on tenant_settings');
select has_trigger('public', 'tenant_branding', 'set_updated_at', 'updated_at trigger on tenant_branding');
select has_trigger('public', 'tenant_branches', 'set_updated_at', 'updated_at trigger on tenant_branches');
select has_trigger('public', 'profiles', 'set_updated_at', 'updated_at trigger on profiles');

select function_privs_are('app_private', 'is_valid_timezone', array['text'], 'authenticated', array['EXECUTE'],
  'CHECK helper is executable by authenticated (constraints run as the writing role)');
select function_privs_are('app_private', 'handle_new_user', array[]::text[], 'authenticated', array[]::text[],
  'handle_new_user is not executable by authenticated');

select * from finish();
rollback;
