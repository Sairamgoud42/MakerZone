-- Phase 6 · Task 6.4: tax rates and the GST engine (FR-CORE-05, §8.H).
--
-- Tax rates are configured per business; nothing is hard-coded. A rate is the
-- total GST percentage plus an optional cess. Whether it is charged as
-- CGST + SGST (half each) or as IGST is not stored: it follows from the place
-- of supply for each sale (intra-state vs inter-state), so no "tax groups"
-- table is needed.
--
-- The engine (app_private.compute_tax, public.calculate_tax) is the single
-- source of truth for tax maths, in numeric: invoices (6.6) store its result,
-- and the billing screen asks it for live totals. Rules:
--   * prices include or exclude tax: business default (tenant_settings.tax_mode),
--     overridable per service and per line
--   * a branch without a GSTIN can't charge GST: bill of supply, no tax
--   * rounding (tenant_settings.tax_rounding):
--       line     each line's tax is rounded to the paisa
--       invoice  each component is rounded once per rate on the invoice and
--                spread over the lines by largest remainder, so lines always
--                add up to the invoice totals
--   * round_off_total: the grand total is rounded to the rupee, with the
--     difference shown as round-off
--   * CGST and SGST are always equal halves

-- ── public.tax_rates ───────────────────────────────────────────────────────
create table public.tax_rates (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants (id) on delete restrict,
  name       text not null,
  -- Total GST %, e.g. 18 (CGST 9 + SGST 9, or IGST 18).
  rate       numeric(5, 2) not null,
  -- Compensation cess %, on the taxable value.
  cess_rate  numeric(5, 2) not null default 0,
  -- taxable · nil_rated · exempt · non_gst (the last three carry no tax; GST
  -- returns report them separately).
  kind       text not null default 'taxable',
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,

  constraint tax_rates_tenant_id_id_key unique (tenant_id, id),
  constraint tax_rates_name_length check (char_length(btrim(name)) between 1 and 60),
  constraint tax_rates_rate_range check (rate between 0 and 100 and cess_rate between 0 and 400),
  constraint tax_rates_kind_check check (kind in ('taxable', 'nil_rated', 'exempt', 'non_gst')),
  constraint tax_rates_kind_rate check (
    (kind = 'taxable' and rate > 0) or (kind <> 'taxable' and rate = 0 and cess_rate = 0)
  )
);

create unique index tax_rates_name_key on public.tax_rates (tenant_id, lower(name));

comment on table public.tax_rates is
  'GST rates of a business (FR-CORE-05). CGST+SGST vs IGST follows the place of supply. Deactivated, never deleted.';

create trigger set_updated_at before update on public.tax_rates
  for each row execute function app_private.set_updated_at();

alter table public.tax_rates enable row level security;
revoke all on public.tax_rates from authenticated;
grant select on public.tax_rates to authenticated;
grant select, insert, update, delete on public.tax_rates to service_role;
-- Every member can read the rates: staff bill too.
create policy tax_rates_select_member on public.tax_rates
  for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));

-- ── Tax settings ───────────────────────────────────────────────────────────
alter table public.tenant_settings
  add column tax_rounding text not null default 'line',
  add column round_off_total boolean not null default true,
  add constraint tenant_settings_tax_rounding_check check (tax_rounding in ('line', 'invoice'));

comment on column public.tenant_settings.tax_rounding is
  'line: tax rounded per line · invoice: rounded once per rate, spread over the lines.';
comment on column public.tenant_settings.round_off_total is 'Round the grand total to the rupee (round-off line).';

-- ── Services: tax rate and price basis ─────────────────────────────────────
alter table public.services
  add column tax_rate_id uuid,
  -- null: the business default (tenant_settings.tax_mode).
  add column price_includes_tax boolean,
  add constraint services_tax_rate_fkey foreign key (tenant_id, tax_rate_id)
    references public.tax_rates (tenant_id, id) on delete restrict;

create index services_tax_rate_idx on public.services (tenant_id, tax_rate_id) where tax_rate_id is not null;

-- ── Rates ──────────────────────────────────────────────────────────────────
-- p_data: name, rate, cess_rate, kind. Returns the new rate's id.
create or replace function public.create_tax_rate(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row  public.tax_rates%rowtype;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'business_admin.settings.update');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.reject_unknown_keys(p_data, array['name', 'rate', 'cess_rate', 'kind']);

  insert into public.tax_rates (tenant_id, name, rate, cess_rate, kind, created_by, updated_by)
  values (
    p_tenant_id,
    btrim(coalesce(p_data ->> 'name', '')),
    coalesce(app_private.json_money(p_data -> 'rate'), 0),
    coalesce(app_private.json_money(p_data -> 'cess_rate'), 0),
    coalesce(nullif(btrim(p_data ->> 'kind'), ''), 'taxable'),
    v_user,
    v_user
  )
  returning * into v_row;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'tax_rate.created', 'tax_rate',
    v_row.id::text, jsonb_build_object('after', to_jsonb(v_row)));
  return v_row.id;
end;
$$;

-- p_changes: name, is_active. The percentages never change: a new rate is
-- added instead, so what was charged before stays explainable. A rate still
-- used by services can't be deactivated (MZ018, detail { services }).
create or replace function public.update_tax_rate(p_tax_rate_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.tax_rates%rowtype;
  v_after  public.tax_rates%rowtype;
  v_used   integer;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.tax_rates where id = p_tax_rate_id for update;
  if not found then
    raise exception 'tax rate not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'business_admin.settings.update');
  perform app_private.require_active_tenant(v_before.tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array['name', 'is_active']);

  if p_changes ? 'is_active' and not coalesce((p_changes ->> 'is_active')::boolean, true) then
    select count(*) into v_used from public.services
    where tenant_id = v_before.tenant_id and tax_rate_id = p_tax_rate_id and deleted_at is null;
    if v_used > 0 then
      raise exception '% services use this tax rate', v_used
        using errcode = 'MZ018', detail = json_build_object('services', v_used)::text;
    end if;
  end if;

  update public.tax_rates r set
    name       = case when p_changes ? 'name' then btrim(coalesce(p_changes ->> 'name', '')) else r.name end,
    is_active  = case when p_changes ? 'is_active'
                   then coalesce((p_changes ->> 'is_active')::boolean, true) else r.is_active end,
    updated_by = v_user
  where r.id = p_tax_rate_id
  returning * into v_after;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'tax_rate.updated', 'tax_rate',
    p_tax_rate_id::text, jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
end;
$$;

-- p_changes: tax_mode, tax_rounding, round_off_total.
create or replace function public.update_tax_settings(p_tenant_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.tenant_settings%rowtype;
  v_after  public.tenant_settings%rowtype;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'business_admin.settings.update');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array['tax_mode', 'tax_rounding', 'round_off_total']);

  select * into v_before from public.tenant_settings where tenant_id = p_tenant_id for update;
  if not found then
    raise exception 'settings not found' using errcode = 'P0002';
  end if;

  update public.tenant_settings s set
    tax_mode        = case when p_changes ? 'tax_mode' then p_changes ->> 'tax_mode' else s.tax_mode end,
    tax_rounding    = case when p_changes ? 'tax_rounding' then p_changes ->> 'tax_rounding' else s.tax_rounding end,
    round_off_total = case when p_changes ? 'round_off_total'
                        then (p_changes ->> 'round_off_total')::boolean else s.round_off_total end,
    updated_by      = v_user
  where s.tenant_id = p_tenant_id
  returning * into v_after;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'settings.updated', 'tenant',
    p_tenant_id::text, jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
end;
$$;

-- ── The engine ─────────────────────────────────────────────────────────────
-- p_lines: [{ unit_price, qty (default 1, up to 3 decimals), discount (amount,
-- default 0), tax_rate_id (none = no tax), price_includes_tax (default: the
-- business setting) }], 1–500 lines. p_place_of_supply: 2-digit state code
-- (default: the branch's state, i.e. intra-state).
--
-- Returns { doc_type, supply, place_of_supply, rounding, lines: [{ index,
-- unit_price, qty, gross, discount, taxable, tax_rate_id, rate, cess_rate,
-- price_includes_tax, cgst, sgst, igst, cess, total }], subtotal,
-- discount_total, cgst_total, sgst_total, igst_total, cess_total, tax_total,
-- total, round_off, grand_total, breakup: [{ rate, cess_rate, taxable, cgst,
-- sgst, igst, cess }] }. Amounts are numeric with 2 decimals.
create or replace function app_private.compute_tax(
  p_tenant_id uuid, p_branch_id uuid, p_lines jsonb, p_place_of_supply text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_settings   public.tenant_settings%rowtype;
  v_branch     public.tenant_branches%rowtype;
  v_rate       public.tax_rates%rowtype;
  v_registered boolean;
  v_pos        text := nullif(btrim(p_place_of_supply), '');
  v_supply     text;
  v_line       jsonb;
  v_ord        bigint;
  v_norm       jsonb := '[]'::jsonb;
  v_price      numeric;
  v_qty        numeric;
  v_discount   numeric;
  v_gross      numeric;
  v_incl       boolean;
  v_result     jsonb;
  v_breakup    jsonb;
  v_total      numeric;
  v_round_off  numeric;
begin
  select * into v_settings from public.tenant_settings where tenant_id = p_tenant_id;
  if not found then
    raise exception 'business not found' using errcode = 'P0002';
  end if;
  select * into v_branch from public.tenant_branches where tenant_id = p_tenant_id and id = p_branch_id;
  if not found then
    raise exception 'choose a branch of this business' using errcode = '22023';
  end if;
  if v_pos is not null and v_pos !~ '^[0-9]{2}$' then
    raise exception 'the place of supply is a 2-digit state code' using errcode = '22023';
  end if;

  v_registered := v_branch.gstin is not null;
  v_pos := coalesce(v_pos, v_branch.state_code);
  v_supply := case
    when not v_registered then null
    when v_pos is null or v_branch.state_code is null or v_pos = v_branch.state_code then 'intra'
    else 'inter'
  end;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'add at least one line' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lines) > 500 then
    raise exception 'use at most 500 lines' using errcode = '22023';
  end if;

  -- Validate and normalise each line.
  for v_line, v_ord in select t.e, t.o from jsonb_array_elements(p_lines) with ordinality as t (e, o) loop
    if jsonb_typeof(v_line) <> 'object' then
      raise exception 'line %: expected an object', v_ord using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_line, array[
      'unit_price', 'qty', 'discount', 'tax_rate_id', 'price_includes_tax']);
    v_price := app_private.json_money(v_line -> 'unit_price');
    if v_price is null or v_price < 0 or v_price > 10000000 then
      raise exception 'line %: enter a price from 0 to 1,00,00,000', v_ord using errcode = '22023';
    end if;
    v_qty := coalesce(nullif(btrim(v_line ->> 'qty'), '')::numeric, 1);
    if v_qty <= 0 or v_qty > 100000 or v_qty <> round(v_qty, 3) then
      raise exception 'line %: the quantity must be above 0, with at most 3 decimals', v_ord using errcode = '22023';
    end if;
    v_gross := round(v_price * v_qty, 2);
    v_discount := coalesce(app_private.json_money(v_line -> 'discount'), 0);
    if v_discount < 0 or v_discount > v_gross then
      raise exception 'line %: the discount must be between 0 and the line amount', v_ord using errcode = '22023';
    end if;

    v_rate := null;
    if nullif(btrim(v_line ->> 'tax_rate_id'), '') is not null then
      select * into v_rate from public.tax_rates
      where tenant_id = p_tenant_id and id = (v_line ->> 'tax_rate_id')::uuid and is_active;
      if not found then
        raise exception 'line %: choose an active tax rate of this business', v_ord using errcode = '22023';
      end if;
    end if;
    v_incl := coalesce((v_line ->> 'price_includes_tax')::boolean, v_settings.tax_mode = 'inclusive');

    v_norm := v_norm || jsonb_build_array(jsonb_build_object(
      'ord', v_ord, 'unit_price', v_price, 'qty', v_qty, 'gross', v_gross, 'discount', v_discount,
      'tax_rate_id', v_rate.id,
      -- An unregistered branch charges no GST, whatever the item's rate.
      'rate', case when v_registered then coalesce(v_rate.rate, 0) else 0 end,
      'cess', case when v_registered then coalesce(v_rate.cess_rate, 0) else 0 end,
      'incl', v_incl));
  end loop;

  with x as (
    select r.*, r.gross - r.discount as net
    from jsonb_to_recordset(v_norm) as r (
      ord int, unit_price numeric, qty numeric, gross numeric, discount numeric, tax_rate_id uuid,
      rate numeric, cess numeric, incl boolean)
  ),
  -- Exact (unrounded) tax per component. Inclusive prices: the tax is taken
  -- out of the net amount; exclusive: added on top.
  e as (
    select x.*,
      case when x.rate = 0 or v_supply is distinct from 'intra' then 0
           when x.incl then x.net * (x.rate / 2) / (100 + x.rate + x.cess)
           else x.net * x.rate / 200 end as half_exact,
      case when x.rate = 0 or v_supply is distinct from 'inter' then 0
           when x.incl then x.net * x.rate / (100 + x.rate + x.cess)
           else x.net * x.rate / 100 end as igst_exact,
      case when x.cess = 0 then 0
           when x.incl then x.net * x.cess / (100 + x.rate + x.cess)
           else x.net * x.cess / 100 end as cess_exact,
      -- Rounding unit: each line, or all lines with the same rate.
      case when v_settings.tax_rounding = 'invoice' then concat_ws('|', x.rate, x.cess, x.incl)
           else x.ord::text end as grp
    from x
  ),
  -- Largest remainder in paise: every line gets the floor, and the paise the
  -- rounded group total still needs go to the largest remainders.
  a as (
    select e.*,
      floor(e.half_exact * 100) as half_floor, e.half_exact * 100 - floor(e.half_exact * 100) as half_rem,
      floor(e.igst_exact * 100) as igst_floor, e.igst_exact * 100 - floor(e.igst_exact * 100) as igst_rem,
      floor(e.cess_exact * 100) as cess_floor, e.cess_exact * 100 - floor(e.cess_exact * 100) as cess_rem
    from e
  ),
  b as (
    select a.*,
      round(sum(a.half_exact) over g, 2) * 100 - sum(a.half_floor) over g as half_extra,
      round(sum(a.igst_exact) over g, 2) * 100 - sum(a.igst_floor) over g as igst_extra,
      round(sum(a.cess_exact) over g, 2) * 100 - sum(a.cess_floor) over g as cess_extra,
      row_number() over (partition by a.grp order by a.half_rem desc, a.ord) as half_rank,
      row_number() over (partition by a.grp order by a.igst_rem desc, a.ord) as igst_rank,
      row_number() over (partition by a.grp order by a.cess_rem desc, a.ord) as cess_rank
    from a
    window g as (partition by a.grp)
  ),
  l as (
    select b.ord, b.unit_price, b.qty, b.gross, b.discount, b.net, b.tax_rate_id, b.rate, b.cess, b.incl,
      round((b.half_floor + case when b.half_rank <= b.half_extra then 1 else 0 end) / 100, 2) as half,
      round((b.igst_floor + case when b.igst_rank <= b.igst_extra then 1 else 0 end) / 100, 2) as igst,
      round((b.cess_floor + case when b.cess_rank <= b.cess_extra then 1 else 0 end) / 100, 2) as cess_amt
    from b
  ),
  t as (
    select l.*,
      case when l.incl then l.net - 2 * l.half - l.igst - l.cess_amt else l.net end as taxable
    from l
  )
  select
    jsonb_build_object(
      'doc_type', case when v_registered then 'tax_invoice' else 'bill_of_supply' end,
      'supply', v_supply,
      'place_of_supply', v_pos,
      'rounding', v_settings.tax_rounding,
      'lines', jsonb_agg(jsonb_build_object(
        'index', t.ord - 1, 'unit_price', t.unit_price, 'qty', t.qty, 'gross', t.gross,
        'discount', t.discount, 'taxable', t.taxable, 'tax_rate_id', t.tax_rate_id, 'rate', t.rate,
        'cess_rate', t.cess, 'price_includes_tax', t.incl, 'cgst', t.half, 'sgst', t.half,
        'igst', t.igst, 'cess', t.cess_amt,
        'total', t.taxable + 2 * t.half + t.igst + t.cess_amt) order by t.ord),
      'subtotal', sum(t.taxable),
      'discount_total', sum(t.discount),
      'cgst_total', sum(t.half),
      'sgst_total', sum(t.half),
      'igst_total', sum(t.igst),
      'cess_total', sum(t.cess_amt),
      'tax_total', sum(2 * t.half + t.igst + t.cess_amt),
      'total', sum(t.taxable + 2 * t.half + t.igst + t.cess_amt)),
    (select coalesce(jsonb_agg(jsonb_build_object(
        'rate', g.rate, 'cess_rate', g.cess, 'taxable', g.taxable, 'cgst', g.half, 'sgst', g.half,
        'igst', g.igst, 'cess', g.cess_amt) order by g.rate, g.cess), '[]'::jsonb)
     from (select t2.rate, t2.cess, sum(t2.taxable) as taxable, sum(t2.half) as half,
                  sum(t2.igst) as igst, sum(t2.cess_amt) as cess_amt
           from t t2 group by t2.rate, t2.cess) g)
  into v_result, v_breakup
  from t;

  v_total := (v_result ->> 'total')::numeric;
  v_round_off := case when v_settings.round_off_total then round(v_total) - v_total else 0 end;

  return v_result || jsonb_build_object(
    'breakup', v_breakup,
    'round_off', v_round_off,
    'grand_total', v_total + v_round_off);
end;
$$;

revoke all on function app_private.compute_tax(uuid, uuid, jsonb, text) from public;

-- Preview for any member of the business (the billing screen's live totals).
create or replace function public.calculate_tax(
  p_tenant_id uuid, p_branch_id uuid, p_lines jsonb, p_place_of_supply text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if p_tenant_id is null or p_tenant_id not in (select app_private.current_user_tenant_ids()) then
    raise exception 'you are not a member of this business' using errcode = '42501';
  end if;
  return app_private.compute_tax(p_tenant_id, p_branch_id, p_lines, p_place_of_supply);
end;
$$;

-- ── Services: the tax rate and price basis ─────────────────────────────────
-- An active tax rate of the business from jsonb; null for null / blank.
create or replace function app_private.tax_rate_of(p_tenant_id uuid, p_value jsonb)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' or btrim(p_value #>> '{}') = '' then
    return null;
  end if;
  v_id := (p_value #>> '{}')::uuid;
  if not exists (select 1 from public.tax_rates where tenant_id = p_tenant_id and id = v_id and is_active) then
    raise exception 'choose an active tax rate of this business' using errcode = '22023';
  end if;
  return v_id;
end;
$$;

revoke all on function app_private.tax_rate_of(uuid, jsonb) from public;

-- As in 20261202110000, plus tax_rate_id and price_includes_tax.
create or replace function public.create_service(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row  public.services%rowtype;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'core.service.create');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.reject_unknown_keys(p_data, array[
    'name', 'category_id', 'description', 'duration_min', 'buffer_before_min', 'buffer_after_min',
    'price', 'sac_code', 'is_online_bookable', 'branches', 'tax_rate_id', 'price_includes_tax']);

  insert into public.services (
    tenant_id, category_id, name, description, duration_min, buffer_before_min, buffer_after_min,
    price, sac_code, is_online_bookable, tax_rate_id, price_includes_tax, created_by, updated_by
  ) values (
    p_tenant_id,
    app_private.service_category_of(p_tenant_id, p_data -> 'category_id'),
    btrim(coalesce(p_data ->> 'name', '')),
    nullif(btrim(p_data ->> 'description'), ''),
    (p_data ->> 'duration_min')::integer,
    coalesce((p_data ->> 'buffer_before_min')::integer, 0),
    coalesce((p_data ->> 'buffer_after_min')::integer, 0),
    app_private.json_money(p_data -> 'price'),
    nullif(btrim(p_data ->> 'sac_code'), ''),
    coalesce((p_data ->> 'is_online_bookable')::boolean, true),
    app_private.tax_rate_of(p_tenant_id, p_data -> 'tax_rate_id'),
    (p_data ->> 'price_includes_tax')::boolean,
    v_user,
    v_user
  )
  returning * into v_row;

  if p_data ? 'branches' then
    perform app_private.write_service_branches(p_tenant_id, v_row.id, p_data -> 'branches');
  end if;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'service.created', 'service',
    v_row.id::text, jsonb_build_object('after', to_jsonb(v_row), 'branches', p_data -> 'branches'));
  return v_row.id;
end;
$$;

create or replace function public.update_service(p_service_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before public.services%rowtype;
  v_after  public.services%rowtype;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.services where id = p_service_id and deleted_at is null for update;
  if not found then
    raise exception 'service not found' using errcode = 'P0002';
  end if;
  perform app_private.reject_unknown_keys(p_changes, array[
    'name', 'category_id', 'description', 'duration_min', 'buffer_before_min', 'buffer_after_min',
    'price', 'sac_code', 'is_online_bookable', 'branches', 'tax_rate_id', 'price_includes_tax']);
  if exists (select 1 from jsonb_object_keys(p_changes) k where k <> 'branches') then
    perform app_private.require_branch_permission(v_before.tenant_id, 'core.service.update');
  else
    perform app_private.require_permission(v_before.tenant_id, 'core.service.update');
  end if;
  perform app_private.require_active_tenant(v_before.tenant_id);

  update public.services s set
    category_id        = case when p_changes ? 'category_id'
                           then app_private.service_category_of(s.tenant_id, p_changes -> 'category_id')
                           else s.category_id end,
    name               = case when p_changes ? 'name'
                           then btrim(coalesce(p_changes ->> 'name', '')) else s.name end,
    description        = case when p_changes ? 'description'
                           then nullif(btrim(p_changes ->> 'description'), '') else s.description end,
    duration_min       = case when p_changes ? 'duration_min'
                           then (p_changes ->> 'duration_min')::integer else s.duration_min end,
    buffer_before_min  = case when p_changes ? 'buffer_before_min'
                           then coalesce((p_changes ->> 'buffer_before_min')::integer, 0) else s.buffer_before_min end,
    buffer_after_min   = case when p_changes ? 'buffer_after_min'
                           then coalesce((p_changes ->> 'buffer_after_min')::integer, 0) else s.buffer_after_min end,
    price              = case when p_changes ? 'price'
                           then app_private.json_money(p_changes -> 'price') else s.price end,
    sac_code           = case when p_changes ? 'sac_code'
                           then nullif(btrim(p_changes ->> 'sac_code'), '') else s.sac_code end,
    is_online_bookable = case when p_changes ? 'is_online_bookable'
                           then coalesce((p_changes ->> 'is_online_bookable')::boolean, true)
                           else s.is_online_bookable end,
    tax_rate_id        = case when p_changes ? 'tax_rate_id'
                           then app_private.tax_rate_of(s.tenant_id, p_changes -> 'tax_rate_id')
                           else s.tax_rate_id end,
    price_includes_tax = case when p_changes ? 'price_includes_tax'
                           then (p_changes ->> 'price_includes_tax')::boolean else s.price_includes_tax end,
    updated_by         = v_user
  where s.id = p_service_id
  returning * into v_after;

  if p_changes ? 'branches' then
    perform app_private.write_service_branches(v_before.tenant_id, p_service_id, p_changes -> 'branches');
  end if;

  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'service.updated', 'service',
    p_service_id::text, jsonb_build_object(
      'before', to_jsonb(v_before), 'after', to_jsonb(v_after), 'branches', p_changes -> 'branches'));
end;
$$;

revoke all on function public.create_tax_rate(uuid, jsonb) from public, anon;
revoke all on function public.update_tax_rate(uuid, jsonb) from public, anon;
revoke all on function public.update_tax_settings(uuid, jsonb) from public, anon;
revoke all on function public.calculate_tax(uuid, uuid, jsonb, text) from public, anon;
grant execute on function public.create_tax_rate(uuid, jsonb) to authenticated;
grant execute on function public.update_tax_rate(uuid, jsonb) to authenticated;
grant execute on function public.update_tax_settings(uuid, jsonb) to authenticated;
grant execute on function public.calculate_tax(uuid, uuid, jsonb, text) to authenticated;
