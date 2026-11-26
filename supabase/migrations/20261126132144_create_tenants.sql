-- Phase 2 · Task 2.2: tenants, tenant_settings, tenant_branding, tenant_branches, profiles.
-- Requirements: §22 (design rules), §23.1 (ER), §24.1–24.2 (catalogue), FR-BA-02/03/04/11.
--
-- RLS is enabled on every table here, with no grants and no policies yet: API
-- roles cannot reach these tables at all until Task 2.8 adds the RLS helper
-- functions, grants and policies together (they need tenant_users from 2.3).
-- Writes will go through security-definer functions such as provision_tenant() (3.3).

-- ── Validation helper ──────────────────────────────────────────────────────
-- IANA timezone names only (e.g. Asia/Kolkata, UTC); rejects abbreviations and offsets.
-- Marked immutable so it can be used in CHECK constraints (the tz database is stable).
create or replace function app_private.is_valid_timezone(tz text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if tz is null then
    return true;
  end if;
  if tz !~ '^(UTC|[A-Za-z]+(/[A-Za-z0-9_+-]+)+)$' then
    return false;
  end if;
  perform now() at time zone tz;
  return true;
exception
  when invalid_parameter_value then
    return false;
end;
$$;

comment on function app_private.is_valid_timezone(text) is
  'True for IANA timezone names (and NULL). Used by CHECK constraints.';

-- CHECK constraints run with the privileges of the writing role.
revoke all on function app_private.is_valid_timezone(text) from public;
grant execute on function app_private.is_valid_timezone(text) to authenticated, service_role;

-- ── tenants ────────────────────────────────────────────────────────────────
create table public.tenants (
  id                uuid primary key default gen_random_uuid(),
  -- Subdomain label: <slug>.<platform-domain>. Lowercase DNS label, 3–63 chars.
  slug              extensions.citext not null,
  legal_name        text not null,
  display_name      text not null,
  business_type     text not null,
  status            text not null default 'active',
  status_changed_at timestamptz not null default now(),
  owner_user_id     uuid not null references auth.users (id) on delete restrict,
  -- Business profile (FR-BA-02). GSTIN is per branch (tenant_branches).
  pan               text,
  email             extensions.citext,
  phone             text,
  address           jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references auth.users (id) on delete set null,
  updated_by        uuid references auth.users (id) on delete set null,

  constraint tenants_slug_key unique (slug),
  constraint tenants_slug_format check (
    slug::text ~ '^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])$'
    and slug::text !~ '--'
  ),
  -- Platform hosts and words a tenant must not take (§18.1).
  constraint tenants_slug_not_reserved check (
    slug::text <> all (array[
      'www', 'app', 'admin', 'api', 'auth', 'login', 'logout', 'signup', 'register',
      'help', 'support', 'docs', 'blog', 'status', 'mail', 'email', 'smtp',
      'static', 'assets', 'cdn', 'media', 'files', 'img',
      'book', 'store', 'shop', 'billing', 'pay', 'payments', 'dashboard', 'account',
      'staging', 'stage', 'dev', 'test', 'demo', 'preview', 'sandbox',
      'makerzone', 'platform', 'system', 'root', 'null', 'undefined'
    ])
  ),
  constraint tenants_legal_name_length   check (char_length(btrim(legal_name)) between 1 and 200),
  constraint tenants_display_name_length check (char_length(btrim(display_name)) between 1 and 100),
  constraint tenants_business_type_check check (
    business_type in ('salon', 'spa', 'clinic', 'consultant', 'fitness', 'retail', 'other')
  ),
  constraint tenants_status_check check (status in ('active', 'suspended', 'closed')),
  constraint tenants_pan_format   check (pan is null or pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  constraint tenants_email_format check (email is null or email::text ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  constraint tenants_phone_format check (phone is null or phone ~ '^\+?[0-9]{7,15}$'),
  constraint tenants_address_object check (jsonb_typeof(address) = 'object')
);

create index tenants_owner_user_id_idx on public.tenants (owner_user_id);

comment on table public.tenants is
  'A business using MakerZone. Never hard-deleted: closing sets status = closed (§22).';
comment on column public.tenants.slug is
  'Subdomain label and public identifier. Lowercase letters, digits and single hyphens.';
comment on column public.tenants.status is
  'active | suspended (platform action, data kept) | closed (account closed, data kept until the deletion workflow).';

-- ── tenant_settings (1:1) ──────────────────────────────────────────────────
create table public.tenant_settings (
  tenant_id         uuid primary key references public.tenants (id) on delete cascade,
  timezone          text not null default 'Asia/Kolkata',
  currency          char(3) not null default 'INR',
  locale            text not null default 'en-IN',
  date_format       text not null default 'DD/MM/YYYY',
  first_day_of_week smallint not null default 1,
  fy_start_month    smallint not null default 4,
  tax_mode          text not null default 'exclusive',
  invoice_settings  jsonb not null default '{}'::jsonb,
  booking_settings  jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        uuid references auth.users (id) on delete set null,

  constraint tenant_settings_timezone_valid check (app_private.is_valid_timezone(timezone)),
  constraint tenant_settings_currency_format check (currency ~ '^[A-Z]{3}$'),
  constraint tenant_settings_locale_format check (locale ~ '^[a-z]{2,3}(-[A-Z]{2})?$'),
  constraint tenant_settings_date_format_check check (
    date_format in ('DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY')
  ),
  constraint tenant_settings_first_day_of_week_range check (first_day_of_week between 0 and 6),
  constraint tenant_settings_fy_start_month_range check (fy_start_month between 1 and 12),
  constraint tenant_settings_tax_mode_check check (tax_mode in ('inclusive', 'exclusive')),
  constraint tenant_settings_invoice_settings_object check (jsonb_typeof(invoice_settings) = 'object'),
  constraint tenant_settings_booking_settings_object check (jsonb_typeof(booking_settings) = 'object')
);

comment on table public.tenant_settings is 'Business settings (FR-BA-11). One row per tenant.';
comment on column public.tenant_settings.first_day_of_week is '0 = Sunday … 6 = Saturday.';
comment on column public.tenant_settings.fy_start_month is 'Financial year start month (4 = April, India).';
comment on column public.tenant_settings.tax_mode is 'Whether entered prices include tax.';

-- ── tenant_branding (1:1) ──────────────────────────────────────────────────
create table public.tenant_branding (
  tenant_id        uuid primary key references public.tenants (id) on delete cascade,
  app_name         text,
  -- FKs to public.files are added with the files table (Task 2.7).
  logo_file_id     uuid,
  favicon_file_id  uuid,
  primary_colour   text,
  secondary_colour text,
  theme            text not null default 'system',
  email_from_name  text,
  invoice_footer   text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  updated_by       uuid references auth.users (id) on delete set null,

  constraint tenant_branding_app_name_length check (app_name is null or char_length(btrim(app_name)) between 1 and 60),
  -- Stored normalised (#rrggbb, lowercase); src/lib/theme/brand.ts normalises before saving.
  constraint tenant_branding_primary_colour_format check (primary_colour is null or primary_colour ~ '^#[0-9a-f]{6}$'),
  constraint tenant_branding_secondary_colour_format check (secondary_colour is null or secondary_colour ~ '^#[0-9a-f]{6}$'),
  constraint tenant_branding_theme_check check (theme in ('light', 'dark', 'system')),
  constraint tenant_branding_email_from_name_length check (email_from_name is null or char_length(email_from_name) <= 100),
  constraint tenant_branding_invoice_footer_length check (invoice_footer is null or char_length(invoice_footer) <= 1000)
);

comment on table public.tenant_branding is
  'White-label settings (FR-BA-03, §18.3). Structured values only: no custom CSS/HTML/JS.';

-- ── tenant_branches ────────────────────────────────────────────────────────
create table public.tenant_branches (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants (id) on delete restrict,
  name       text not null,
  -- Short code, used in invoice number prefixes (max 16 chars in total, §8).
  code       text not null,
  address    jsonb not null default '{}'::jsonb,
  gstin      text,
  -- GST state code (first two digits of the GSTIN); decides CGST+SGST vs IGST.
  state_code text,
  -- NULL = use tenant_settings.timezone.
  timezone   text,
  phone      text,
  email      extensions.citext,
  is_default boolean not null default false,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,

  -- Target for composite FKs (tenant_id, branch_id) from child tables (§13.1).
  constraint tenant_branches_tenant_id_id_key unique (tenant_id, id),
  constraint tenant_branches_tenant_id_code_key unique (tenant_id, code),
  constraint tenant_branches_name_length check (char_length(btrim(name)) between 1 and 100),
  constraint tenant_branches_code_format check (code ~ '^[A-Z0-9][A-Z0-9-]{0,9}$'),
  constraint tenant_branches_address_object check (jsonb_typeof(address) = 'object'),
  constraint tenant_branches_gstin_format check (
    gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'
  ),
  constraint tenant_branches_state_code_format check (state_code is null or state_code ~ '^[0-9]{2}$'),
  constraint tenant_branches_gstin_matches_state check (
    gstin is null or state_code is null or left(gstin, 2) = state_code
  ),
  constraint tenant_branches_timezone_valid check (app_private.is_valid_timezone(timezone)),
  constraint tenant_branches_phone_format check (phone is null or phone ~ '^\+?[0-9]{7,15}$'),
  constraint tenant_branches_email_format check (email is null or email::text ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  -- The default branch must stay active.
  constraint tenant_branches_default_is_active check (not is_default or is_active)
);

-- At most one default branch per tenant (provisioning creates it, §8.A).
create unique index tenant_branches_one_default_idx
  on public.tenant_branches (tenant_id) where is_default;

comment on table public.tenant_branches is
  'Branches / locations (FR-BA-04). Soft-deactivated with is_active; never deleted.';

-- ── profiles (1:1 with auth.users) ─────────────────────────────────────────
create table public.profiles (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  full_name      text,
  phone          text,
  -- FK to public.files is added with the files table (Task 2.7).
  avatar_file_id uuid,
  locale         text,
  timezone       text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint profiles_full_name_length check (full_name is null or char_length(full_name) <= 200),
  constraint profiles_phone_format check (phone is null or phone ~ '^\+?[0-9]{7,15}$'),
  constraint profiles_locale_format check (locale is null or locale ~ '^[a-z]{2,3}(-[A-Z]{2})?$'),
  constraint profiles_timezone_valid check (app_private.is_valid_timezone(timezone))
);

comment on table public.profiles is
  'Per-user profile, created automatically when an auth user is created. Platform-wide (not tenant-scoped).';

-- Create the profile when Supabase Auth creates a user (sign-up, invite, admin create).
create or replace function app_private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, full_name)
  values (
    new.id,
    nullif(left(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), 200), '')
  )
  on conflict (user_id) do nothing;
  return new;
end;
$$;

comment on function app_private.handle_new_user() is
  'AFTER INSERT trigger on auth.users: creates the matching public.profiles row.';

revoke all on function app_private.handle_new_user() from public;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function app_private.handle_new_user();

-- ── updated_at triggers ────────────────────────────────────────────────────
create trigger set_updated_at before update on public.tenants
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.tenant_settings
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.tenant_branding
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.tenant_branches
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.profiles
  for each row execute function app_private.set_updated_at();

-- ── Row Level Security ─────────────────────────────────────────────────────
-- Enabled now; grants and policies arrive in Task 2.8. Until then: no API access.
alter table public.tenants         enable row level security;
alter table public.tenant_settings enable row level security;
alter table public.tenant_branding enable row level security;
alter table public.tenant_branches enable row level security;
alter table public.profiles        enable row level security;
