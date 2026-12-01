-- Phase 6 · Task 6.1: customers (FR-CORE-01, FR-CRM-01).
--
-- One customers table per business, shared by appointments, billing, CRM,
-- inventory sales and the store. Customers belong to the whole business, not
-- a branch, so the customer permissions are checked without a branch
-- (require_permission): a staff member assigned to one branch can still add
-- the customer in front of them.
--
-- Duplicates: a live customer's phone and email are unique within the
-- business. create_customer / update_customer refuse a duplicate with MZ017
-- and name the existing customer, so the app can offer to open it.
--
-- Reads: RLS (core.customer.view) for one customer; search_customers() for
-- the list (name / phone / email / code, trigram-ranked, with a total).
-- Writes: functions only, audited. Deletes are soft (deleted_at); a deleted
-- customer's phone and email become free again.
--
-- Usage: the customers gauge is counted live (like users and branches), and
-- create_customer enforces the plan's hard limit (MZ016).

-- ── public.customers ───────────────────────────────────────────────────────
create table public.customers (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants (id) on delete restrict,
  -- The business's own reference (e.g. from a previous system).
  code              text,
  full_name         text not null,
  phone_e164        text,
  email             extensions.citext,
  gender            text,
  dob               date,
  anniversary       date,
  -- Same shape as tenants.address. Several delivery addresses come with the
  -- store (customer_addresses).
  address           jsonb not null default '{}'::jsonb,
  notes             text,
  marketing_consent boolean not null default false,
  consent_at        timestamptz,
  -- manual · import · booking · store · pos
  source            text not null default 'manual',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references auth.users (id) on delete set null,
  updated_by        uuid references auth.users (id) on delete set null,
  deleted_at        timestamptz,
  deleted_by        uuid references auth.users (id) on delete set null,

  constraint customers_tenant_id_id_key unique (tenant_id, id),
  constraint customers_full_name_length check (char_length(btrim(full_name)) between 1 and 200),
  constraint customers_code_format check (code is null or code ~ '^[A-Za-z0-9/_-]{1,20}$'),
  constraint customers_phone_format check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  constraint customers_email_format check (
    email is null or (char_length(email::text) <= 254 and email::text ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
  ),
  constraint customers_gender_check check (gender is null or gender in ('female', 'male', 'other')),
  constraint customers_dob_range check (dob is null or dob >= date '1900-01-01'),
  constraint customers_anniversary_range check (anniversary is null or anniversary >= date '1900-01-01'),
  constraint customers_address_shape check (app_private.address_problem(address) is null),
  constraint customers_notes_length check (notes is null or char_length(notes) <= 2000),
  constraint customers_consent_time check (not marketing_consent or consent_at is not null),
  constraint customers_source_check check (source in ('manual', 'import', 'booking', 'store', 'pos'))
);

comment on table public.customers is
  'Customers of a business (FR-CORE-01), shared by every module. Soft delete; phone/email unique among live customers.';

create unique index customers_phone_key on public.customers (tenant_id, phone_e164)
  where deleted_at is null and phone_e164 is not null;
create unique index customers_email_key on public.customers (tenant_id, email)
  where deleted_at is null and email is not null;
create unique index customers_code_key on public.customers (tenant_id, code)
  where deleted_at is null and code is not null;
create index customers_name_trgm_idx on public.customers
  using gin (full_name extensions.gin_trgm_ops) where deleted_at is null;
create index customers_phone_trgm_idx on public.customers
  using gin (phone_e164 extensions.gin_trgm_ops) where deleted_at is null;
create index customers_recent_idx on public.customers (tenant_id, created_at desc) where deleted_at is null;

create trigger set_updated_at before update on public.customers
  for each row execute function app_private.set_updated_at();

alter table public.customers enable row level security;

-- Read through RLS; write through the functions below only.
revoke all on public.customers from authenticated;
grant select on public.customers to authenticated;
-- service_role (worker, imports, cron) bypasses RLS but needs table privileges.
grant select, insert, update, delete on public.customers to service_role;
create policy customers_select_permitted on public.customers
  for select to authenticated
  using (
    deleted_at is null
    and tenant_id in (select app_private.tenant_ids_with_permission('core.customer.view'))
  );

-- ── Helpers ────────────────────────────────────────────────────────────────
-- Raises unless the caller holds p_permission in the tenant, whatever their
-- branches (for business-wide records such as customers).
create or replace function app_private.require_permission(p_tenant_id uuid, p_permission text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if not exists (
    select 1 from app_private.user_permission_keys(v_user, p_tenant_id) k where k = p_permission
  ) then
    raise exception 'you are not allowed to do this (%)', p_permission using errcode = '42501';
  end if;
end;
$$;

revoke all on function app_private.require_permission(uuid, text) from public;

-- Raises MZ016 when p_used has reached the strictest hard limit of a gauge.
-- detail: { metric, limit }. No limit = unlimited.
create or replace function app_private.check_gauge_limit(p_tenant_id uuid, p_metric text, p_used bigint)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit bigint;
begin
  select min((te.limits -> p_metric ->> 'hard')::bigint) into v_limit
  from public.tenant_entitlements te
  where te.tenant_id = p_tenant_id and te.limits -> p_metric ->> 'hard' is not null;
  if v_limit is not null and p_used >= v_limit then
    raise exception 'your plan allows % %', v_limit, p_metric
      using errcode = 'MZ016', detail = json_build_object('metric', p_metric, 'limit', v_limit)::text;
  end if;
end;
$$;

revoke all on function app_private.check_gauge_limit(uuid, text, bigint) from public;

-- Raises MZ017 when another live customer of the business has this phone or
-- email. detail: { field, customer_id, name }.
create or replace function app_private.reject_duplicate_customer(
  p_tenant_id uuid, p_phone text, p_email text, p_except uuid default null
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_match public.customers%rowtype;
  v_field text;
begin
  if p_phone is not null then
    select * into v_match from public.customers c
    where c.tenant_id = p_tenant_id and c.deleted_at is null and c.phone_e164 = p_phone
      and c.id is distinct from p_except;
    if found then
      v_field := 'phone';
    end if;
  end if;
  if v_field is null and p_email is not null then
    select * into v_match from public.customers c
    where c.tenant_id = p_tenant_id and c.deleted_at is null and c.email = p_email::extensions.citext
      and c.id is distinct from p_except;
    if found then
      v_field := 'email';
    end if;
  end if;
  if v_field is not null then
    raise exception 'a customer with this % already exists', v_field
      using errcode = 'MZ017',
            detail = json_build_object('field', v_field, 'customer_id', v_match.id, 'name', v_match.full_name)::text;
  end if;
end;
$$;

revoke all on function app_private.reject_duplicate_customer(uuid, text, text, uuid) from public;

-- ── Usage: customers counted live ──────────────────────────────────────────
create or replace function app_private.current_usage(p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with month as (
    select to_char(now() at time zone coalesce(
      (select s.timezone from public.tenant_settings s where s.tenant_id = p_tenant_id), 'Asia/Kolkata'),
      'YYYY-MM') as period
  )
  select coalesce(jsonb_object_agg(m.key, u.used), '{}'::jsonb)
  from platform.usage_metrics m
  cross join month
  cross join lateral (
    select case m.key
      when 'users' then (select count(*) from public.tenant_users tu
                         where tu.tenant_id = p_tenant_id and tu.status = 'active')
      when 'branches' then (select count(*) from public.tenant_branches b
                            where b.tenant_id = p_tenant_id and b.is_active)
      when 'active_modules' then (select count(*) from public.tenant_modules tm
                                  where tm.tenant_id = p_tenant_id and tm.is_enabled)
      when 'customers' then (select count(*) from public.customers c
                             where c.tenant_id = p_tenant_id and c.deleted_at is null)
      else (select uc.used from public.usage_counters uc
            where uc.tenant_id = p_tenant_id and uc.metric_key = m.key
              and uc.period = case when m.type = 'period' then month.period else 'all' end)
    end as used
  ) u
  where u.used is not null
$$;

-- ── create_customer ────────────────────────────────────────────────────────
-- p_data: full_name (required), code, phone_e164, email, gender, dob,
-- anniversary, address, notes, marketing_consent, source. Blank text = null.
-- Returns the new customer's id.
create or replace function public.create_customer(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_phone   text := nullif(btrim(p_data ->> 'phone_e164'), '');
  v_email   text := nullif(lower(btrim(p_data ->> 'email')), '');
  v_consent boolean := coalesce((p_data ->> 'marketing_consent')::boolean, false);
  v_used    bigint;
  v_row     public.customers%rowtype;
begin
  perform app_private.require_permission(p_tenant_id, 'core.customer.create');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.reject_unknown_keys(p_data, array[
    'full_name', 'code', 'phone_e164', 'email', 'gender', 'dob', 'anniversary', 'address', 'notes',
    'marketing_consent', 'source']);

  -- One create at a time per business, so the limit and duplicate checks hold.
  perform 1 from public.tenants where id = p_tenant_id for update;
  select count(*) into v_used from public.customers where tenant_id = p_tenant_id and deleted_at is null;
  perform app_private.check_gauge_limit(p_tenant_id, 'customers', v_used);
  perform app_private.reject_duplicate_customer(p_tenant_id, v_phone, v_email);

  insert into public.customers (
    tenant_id, code, full_name, phone_e164, email, gender, dob, anniversary, address, notes,
    marketing_consent, consent_at, source, created_by, updated_by
  ) values (
    p_tenant_id,
    nullif(btrim(p_data ->> 'code'), ''),
    btrim(coalesce(p_data ->> 'full_name', '')),
    v_phone,
    v_email,
    nullif(btrim(p_data ->> 'gender'), ''),
    nullif(btrim(p_data ->> 'dob'), '')::date,
    nullif(btrim(p_data ->> 'anniversary'), '')::date,
    coalesce(nullif(p_data -> 'address', 'null'::jsonb), '{}'::jsonb),
    nullif(btrim(p_data ->> 'notes'), ''),
    v_consent,
    case when v_consent then now() end,
    coalesce(nullif(btrim(p_data ->> 'source'), ''), 'manual'),
    v_user,
    v_user
  )
  returning * into v_row;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'customer.created', 'customer',
    v_row.id::text, jsonb_build_object('after', to_jsonb(v_row)));
  return v_row.id;
end;
$$;

-- ── update_customer ────────────────────────────────────────────────────────
-- p_changes: any create field except source. Absent keys are kept; null or
-- blank clears an optional field. Turning marketing consent on records when.
create or replace function public.update_customer(p_customer_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.customers%rowtype;
  v_after  public.customers%rowtype;
  v_phone  text;
  v_email  text;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.customers where id = p_customer_id and deleted_at is null for update;
  if not found then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  perform app_private.require_permission(v_before.tenant_id, 'core.customer.update');
  perform app_private.require_active_tenant(v_before.tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array[
    'full_name', 'code', 'phone_e164', 'email', 'gender', 'dob', 'anniversary', 'address', 'notes',
    'marketing_consent']);

  v_phone := case when p_changes ? 'phone_e164'
               then nullif(btrim(p_changes ->> 'phone_e164'), '') else v_before.phone_e164 end;
  v_email := case when p_changes ? 'email'
               then nullif(lower(btrim(p_changes ->> 'email')), '') else v_before.email::text end;
  perform app_private.reject_duplicate_customer(
    v_before.tenant_id,
    case when v_phone is distinct from v_before.phone_e164 then v_phone end,
    case when v_email is distinct from v_before.email::text then v_email end,
    p_customer_id);

  update public.customers c set
    full_name   = case when p_changes ? 'full_name'
                    then btrim(coalesce(p_changes ->> 'full_name', '')) else c.full_name end,
    code        = case when p_changes ? 'code' then nullif(btrim(p_changes ->> 'code'), '') else c.code end,
    phone_e164  = v_phone,
    email       = v_email,
    gender      = case when p_changes ? 'gender' then nullif(btrim(p_changes ->> 'gender'), '') else c.gender end,
    dob         = case when p_changes ? 'dob' then nullif(btrim(p_changes ->> 'dob'), '')::date else c.dob end,
    anniversary = case when p_changes ? 'anniversary'
                    then nullif(btrim(p_changes ->> 'anniversary'), '')::date else c.anniversary end,
    address     = case when p_changes ? 'address'
                    then coalesce(nullif(p_changes -> 'address', 'null'::jsonb), '{}'::jsonb) else c.address end,
    notes       = case when p_changes ? 'notes' then nullif(btrim(p_changes ->> 'notes'), '') else c.notes end,
    marketing_consent = case when p_changes ? 'marketing_consent'
                          then coalesce((p_changes ->> 'marketing_consent')::boolean, false)
                          else c.marketing_consent end,
    consent_at  = case
                    when not (p_changes ? 'marketing_consent') then c.consent_at
                    when coalesce((p_changes ->> 'marketing_consent')::boolean, false)
                      then coalesce(c.consent_at, now())
                  end,
    updated_by  = v_user
  where c.id = p_customer_id
  returning * into v_after;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'customer.updated', 'customer',
    p_customer_id::text, jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
end;
$$;

-- ── delete_customer ────────────────────────────────────────────────────────
-- Soft delete: hidden everywhere, phone and email free again; history that
-- points at the customer (appointments, invoices) keeps working.
create or replace function public.delete_customer(p_customer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.customers%rowtype;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.customers where id = p_customer_id and deleted_at is null for update;
  if not found then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  perform app_private.require_permission(v_before.tenant_id, 'core.customer.delete');
  perform app_private.require_active_tenant(v_before.tenant_id);

  update public.customers set deleted_at = now(), deleted_by = v_user, updated_by = v_user
  where id = p_customer_id;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'customer.deleted', 'customer',
    p_customer_id::text, jsonb_build_object('before', to_jsonb(v_before)));
end;
$$;

-- ── search_customers ───────────────────────────────────────────────────────
-- { items: [{ id, code, full_name, phone_e164, email, created_at }], total }
-- p_query matches name / email (contains), code (prefix) and phone digits
-- (3+ digits, contains). Exact phone / email / code matches first, then by
-- name similarity; no query = newest first. p_limit 1–100.
create or replace function public.search_customers(
  p_tenant_id uuid, p_query text default null, p_limit integer default 25, p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q      text := nullif(btrim(p_query), '');
  v_like   text;
  v_digits text;
  v_limit  integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_result jsonb;
begin
  perform app_private.require_permission(p_tenant_id, 'core.customer.view');

  if v_q is not null then
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    v_digits := nullif(regexp_replace(v_q, '\D', '', 'g'), '');
    if char_length(coalesce(v_digits, '')) < 3 then
      v_digits := null;
    end if;
  end if;

  with matches as (
    select c.*,
           -- coalesce: a null here would sort first under "desc".
           coalesce(v_q is not null and (
              c.phone_e164 = '+' || v_digits
              or (char_length(v_digits) >= 10 and c.phone_e164 like '%' || v_digits)
              or c.email = v_q::extensions.citext
              or lower(c.code) = lower(v_q)), false) as exact,
           case when v_q is null then 0 else extensions.similarity(c.full_name, v_q) end as score
    from public.customers c
    where c.tenant_id = p_tenant_id
      and c.deleted_at is null
      and (
        v_q is null
        or c.full_name ilike v_like
        or c.email::text ilike v_like
        or c.code ilike replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
        or (v_digits is not null and c.phone_e164 like '%' || v_digits || '%')
      )
  )
  select jsonb_build_object(
    'total', (select count(*) from matches),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'code', p.code, 'full_name', p.full_name, 'phone_e164', p.phone_e164,
        'email', p.email::text, 'created_at', p.created_at) order by p.ord)
      from (
        select m.*, row_number() over (
          order by m.exact desc, m.score desc,
                   case when v_q is null then m.created_at end desc nulls last,
                   m.full_name, m.id) as ord
        from matches m
        order by ord
        limit v_limit offset v_offset
      ) p), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.create_customer(uuid, jsonb) from public, anon;
revoke all on function public.update_customer(uuid, jsonb) from public, anon;
revoke all on function public.delete_customer(uuid) from public, anon;
revoke all on function public.search_customers(uuid, text, integer, integer) from public, anon;
grant execute on function public.create_customer(uuid, jsonb) to authenticated;
grant execute on function public.update_customer(uuid, jsonb) to authenticated;
grant execute on function public.delete_customer(uuid) to authenticated;
grant execute on function public.search_customers(uuid, text, integer, integer) to authenticated;
