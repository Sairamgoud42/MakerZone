-- Phase 6 · Task 6.8: discounts with an approval threshold (FR-CORE-09).
--
--   * A line discount is an amount or a percentage of the line.
--   * A bill discount (amount or percentage) is shared across the lines
--     before tax, by largest remainder in paise, so GST is charged on the
--     discounted value and the shares add up exactly.
--   * tenant_settings.discount_approval_percent: a bill discounted by more
--     than this share of its value needs approval (null: no limit). The
--     person billing approves it themselves if they hold
--     core.discount.approve in the branch; otherwise they enter a one-time
--     approval code that someone with that permission issued for the branch
--     (valid 15 minutes, up to a percentage, used once).
--   * The invoice records its discount percentage and who approved it.
--
-- compute_tax and calculate_tax gain the bill discount (new signatures, so
-- they are dropped and created again); create_invoice takes it, the line
-- percentages and the approval code.

-- ── Settings ───────────────────────────────────────────────────────────────
alter table public.tenant_settings
  add column discount_approval_percent numeric(5, 2),
  add constraint tenant_settings_discount_approval_range check (
    discount_approval_percent is null or discount_approval_percent between 0 and 100
  );

comment on column public.tenant_settings.discount_approval_percent is
  'Bills discounted by more than this percentage need approval (core.discount.approve). Null: no limit.';

-- ── Invoices remember their discount ───────────────────────────────────────
alter table public.invoices
  -- The bill-level part of discount_total (also spread over the lines).
  add column invoice_discount numeric(12, 2) not null default 0,
  -- discount_total as a percentage of the value before discounts.
  add column discount_percent numeric(5, 2) not null default 0,
  add column discount_approved_by uuid references auth.users (id) on delete set null,
  add constraint invoices_discount_range check (
    invoice_discount >= 0 and invoice_discount <= discount_total and discount_percent between 0 and 100
  );

-- ── public.discount_approval_codes (service-only) ──────────────────────────
-- Only a SHA-256 of the code is kept; the code is shown once to its issuer.
create table public.discount_approval_codes (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  branch_id   uuid not null,
  code_hash   text not null,
  max_percent numeric(5, 2) not null,
  created_by  uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  used_by     uuid references auth.users (id) on delete set null,
  invoice_id  uuid,

  constraint discount_approval_codes_tenant_id_id_key unique (tenant_id, id),
  constraint discount_approval_codes_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete restrict,
  constraint discount_approval_codes_invoice_fkey foreign key (tenant_id, invoice_id)
    references public.invoices (tenant_id, id) on delete restrict,
  constraint discount_approval_codes_max_percent_range check (max_percent > 0 and max_percent <= 100),
  constraint discount_approval_codes_used check ((used_at is null) = (invoice_id is null))
);

create unique index discount_approval_codes_hash_key on public.discount_approval_codes (tenant_id, code_hash);
-- Deleting a user removes the codes they issued (an unused code dies with its issuer).
create index discount_approval_codes_created_by_idx on public.discount_approval_codes (created_by);

comment on table public.discount_approval_codes is
  'One-time discount approval codes (FR-CORE-09). Service-only: issued and used through functions.';

alter table public.discount_approval_codes enable row level security;
revoke all on public.discount_approval_codes from authenticated, anon;
grant select, insert, update, delete on public.discount_approval_codes to service_role;

-- ── Helpers ────────────────────────────────────────────────────────────────
-- Whether the caller holds p_permission in the tenant and works at p_branch_id.
create or replace function app_private.has_branch_permission(
  p_tenant_id uuid, p_permission text, p_branch_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
           select 1 from app_private.user_permission_keys((select auth.uid()), p_tenant_id) k
           where k = p_permission)
     and exists (
           select 1 from public.tenant_users tu
           where tu.tenant_id = p_tenant_id and tu.user_id = (select auth.uid()) and tu.status = 'active'
             and (tu.all_branches or exists (
               select 1 from public.tenant_user_branches tub
               where tub.tenant_user_id = tu.id and tub.branch_id = p_branch_id)))
$$;

revoke all on function app_private.has_branch_permission(uuid, text, uuid) from public;

-- 'abcd-efgh' / 'ABCDEFGH' → the stored hash.
create or replace function app_private.approval_code_hash(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex')
$$;

revoke all on function app_private.approval_code_hash(text) from public;

-- ── update_discount_settings ───────────────────────────────────────────────
-- p_changes: discount_approval_percent (null or blank: no limit).
create or replace function public.update_discount_settings(p_tenant_id uuid, p_changes jsonb)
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
  perform app_private.reject_unknown_keys(p_changes, array['discount_approval_percent']);

  select * into v_before from public.tenant_settings where tenant_id = p_tenant_id for update;
  if not found then
    raise exception 'settings not found' using errcode = 'P0002';
  end if;

  update public.tenant_settings s set
    discount_approval_percent = case when p_changes ? 'discount_approval_percent'
                                  then app_private.json_money(p_changes -> 'discount_approval_percent')
                                  else s.discount_approval_percent end,
    updated_by = v_user
  where s.tenant_id = p_tenant_id
  returning * into v_after;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'settings.updated', 'tenant',
    p_tenant_id::text, jsonb_build_object(
      'before', jsonb_build_object('discount_approval_percent', v_before.discount_approval_percent),
      'after', jsonb_build_object('discount_approval_percent', v_after.discount_approval_percent)));
end;
$$;

-- ── issue_discount_approval ────────────────────────────────────────────────
-- A one-time code for bills at p_branch_id discounted by up to p_max_percent,
-- valid 15 minutes. Returns { code: 'ABCD-EFGH', max_percent, expires_at };
-- the code itself is not stored.
create or replace function public.issue_discount_approval(
  p_tenant_id uuid, p_branch_id uuid, p_max_percent numeric default 100
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_alphabet text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_bytes    bytea;
  v_code     text := '';
  v_row      public.discount_approval_codes%rowtype;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'core.discount.approve', p_branch_id);
  perform app_private.require_active_tenant(p_tenant_id);
  if not exists (select 1 from public.tenant_branches
                 where tenant_id = p_tenant_id and id = p_branch_id and is_active) then
    raise exception 'choose an active branch of this business' using errcode = '22023';
  end if;

  -- 8 characters from 31 unambiguous ones (no 0/O, 1/I/L).
  v_bytes := extensions.gen_random_bytes(8);
  for i in 0..7 loop
    v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 31) + 1, 1);
  end loop;

  insert into public.discount_approval_codes (tenant_id, branch_id, code_hash, max_percent, created_by, expires_at)
  values (p_tenant_id, p_branch_id, app_private.approval_code_hash(v_code), coalesce(p_max_percent, 100),
          v_user, now() + interval '15 minutes')
  returning * into v_row;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'discount_approval.issued', 'tenant_branch',
    p_branch_id::text, jsonb_build_object('max_percent', v_row.max_percent, 'expires_at', v_row.expires_at));

  return jsonb_build_object(
    'code', left(v_code, 4) || '-' || right(v_code, 4),
    'max_percent', v_row.max_percent,
    'expires_at', v_row.expires_at);
end;
$$;

-- ── The engine, with discounts ─────────────────────────────────────────────
drop function public.calculate_tax(uuid, uuid, jsonb, text);
drop function app_private.compute_tax(uuid, uuid, jsonb, text);

-- As in 20261202120000, plus:
--   line discount_percent (instead of an amount)
--   p_discount { amount } or { percent }: the bill discount, shared over the
--   lines before tax by largest remainder
-- and the result gains gross_total, invoice_discount and discount_percent.
create function app_private.compute_tax(
  p_tenant_id uuid, p_branch_id uuid, p_lines jsonb, p_place_of_supply text default null,
  p_discount jsonb default null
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
  v_disc_pct   numeric;
  v_gross      numeric;
  v_incl       boolean;
  v_base       numeric;
  v_inv_disc   numeric := 0;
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

  for v_line, v_ord in select t.e, t.o from jsonb_array_elements(p_lines) with ordinality as t (e, o) loop
    if jsonb_typeof(v_line) <> 'object' then
      raise exception 'line %: expected an object', v_ord using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_line, array[
      'unit_price', 'qty', 'discount', 'discount_percent', 'tax_rate_id', 'price_includes_tax']);
    v_price := app_private.json_money(v_line -> 'unit_price');
    if v_price is null or v_price < 0 or v_price > 10000000 then
      raise exception 'line %: enter a price from 0 to 1,00,00,000', v_ord using errcode = '22023';
    end if;
    v_qty := coalesce(nullif(btrim(v_line ->> 'qty'), '')::numeric, 1);
    if v_qty <= 0 or v_qty > 100000 or v_qty <> round(v_qty, 3) then
      raise exception 'line %: the quantity must be above 0, with at most 3 decimals', v_ord using errcode = '22023';
    end if;
    v_gross := round(v_price * v_qty, 2);

    v_discount := app_private.json_money(v_line -> 'discount');
    v_disc_pct := app_private.json_money(v_line -> 'discount_percent');
    if v_discount is not null and v_disc_pct is not null then
      raise exception 'line %: give a discount amount or a percentage, not both', v_ord using errcode = '22023';
    end if;
    if v_disc_pct is not null then
      if v_disc_pct < 0 or v_disc_pct > 100 then
        raise exception 'line %: a discount percentage is 0 to 100', v_ord using errcode = '22023';
      end if;
      v_discount := round(v_gross * v_disc_pct / 100, 2);
    end if;
    v_discount := coalesce(v_discount, 0);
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
      'rate', case when v_registered then coalesce(v_rate.rate, 0) else 0 end,
      'cess', case when v_registered then coalesce(v_rate.cess_rate, 0) else 0 end,
      'incl', v_incl));
  end loop;

  -- The bill discount, shared over the lines in proportion to what is left of
  -- each after its own discount.
  select coalesce(sum((n ->> 'gross')::numeric - (n ->> 'discount')::numeric), 0)
    into v_base
  from jsonb_array_elements(v_norm) n;

  if p_discount is not null and jsonb_typeof(p_discount) <> 'null' then
    if jsonb_typeof(p_discount) <> 'object' then
      raise exception 'the bill discount is { amount } or { percent }' using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(p_discount, array['amount', 'percent']);
    if (p_discount ? 'amount') = (p_discount ? 'percent') then
      raise exception 'give the bill discount as an amount or a percentage' using errcode = '22023';
    end if;
    if p_discount ? 'percent' then
      v_disc_pct := app_private.json_money(p_discount -> 'percent');
      if v_disc_pct is null or v_disc_pct < 0 or v_disc_pct > 100 then
        raise exception 'a bill discount percentage is 0 to 100' using errcode = '22023';
      end if;
      v_inv_disc := round(v_base * v_disc_pct / 100, 2);
    else
      v_inv_disc := app_private.json_money(p_discount -> 'amount');
      if v_inv_disc is null or v_inv_disc < 0 or v_inv_disc > v_base then
        raise exception 'the bill discount must be between 0 and %', v_base using errcode = '22023';
      end if;
    end if;

    if v_inv_disc > 0 then
      with x as (
        select n, (n ->> 'ord')::int as ord,
               (n ->> 'gross')::numeric - (n ->> 'discount')::numeric as net
        from jsonb_array_elements(v_norm) n
      ),
      e as (
        select x.*, v_inv_disc * 100 * x.net / v_base as exact_paise from x
      ),
      a as (
        select e.*, floor(e.exact_paise) as floor_paise, e.exact_paise - floor(e.exact_paise) as rem from e
      ),
      b as (
        select a.*,
          v_inv_disc * 100 - sum(a.floor_paise) over () as extra,
          row_number() over (order by a.rem desc, a.ord) as rnk
        from a
      )
      select jsonb_agg(b.n || jsonb_build_object('discount',
               (b.n ->> 'discount')::numeric
               + round((b.floor_paise + case when b.rnk <= b.extra then 1 else 0 end) / 100, 2))
             order by b.ord)
        into v_norm
      from b;
    end if;
  end if;

  with x as (
    select r.*, r.gross - r.discount as net
    from jsonb_to_recordset(v_norm) as r (
      ord int, unit_price numeric, qty numeric, gross numeric, discount numeric, tax_rate_id uuid,
      rate numeric, cess numeric, incl boolean)
  ),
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
      case when v_settings.tax_rounding = 'invoice' then concat_ws('|', x.rate, x.cess, x.incl)
           else x.ord::text end as grp
    from x
  ),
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
      'gross_total', sum(t.gross),
      'invoice_discount', v_inv_disc,
      'discount_percent', case when sum(t.gross) > 0
                               then round(sum(t.discount) * 100 / sum(t.gross), 2) else 0 end,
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

revoke all on function app_private.compute_tax(uuid, uuid, jsonb, text, jsonb) from public;

create function public.calculate_tax(
  p_tenant_id uuid, p_branch_id uuid, p_lines jsonb, p_place_of_supply text default null,
  p_discount jsonb default null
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
  return app_private.compute_tax(p_tenant_id, p_branch_id, p_lines, p_place_of_supply, p_discount);
end;
$$;

-- ── create_invoice, with discounts and approval ────────────────────────────
-- As in 20261203090000, plus:
--   p_data.discount { amount } or { percent }: the bill discount
--   p_data.discount_approval_code: when the bill's discount is above the
--     business's limit and the caller can't approve it themselves
--   a line's discount_percent (instead of an amount)
-- MZ021 when the discount needs approval it doesn't have.
create or replace function public.create_invoice(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := (select auth.uid());
  v_branch_id uuid;
  v_key       text := nullif(btrim(p_data ->> 'idempotency_key'), '');
  v_existing  uuid;
  v_branch    public.tenant_branches%rowtype;
  v_tenant    public.tenants%rowtype;
  v_settings  public.tenant_settings%rowtype;
  v_customer  public.customers%rowtype;
  v_approval  public.discount_approval_codes%rowtype;
  v_bill_to   jsonb := '{}'::jsonb;
  v_gstin     text := nullif(upper(btrim(p_data ->> 'buyer_gstin')), '');
  v_pos       text;
  v_line      jsonb;
  v_ord       bigint;
  v_service   public.services%rowtype;
  v_exception public.service_branches%rowtype;
  v_price     numeric;
  v_rate_id   jsonb;
  v_incl      jsonb;
  v_meta      jsonb := '[]'::jsonb;
  v_engine    jsonb := '[]'::jsonb;
  v_tax       jsonb;
  v_number    jsonb;
  v_pct       numeric;
  v_approver  uuid;
  v_id        uuid;
begin
  perform app_private.reject_unknown_keys(p_data, array[
    'branch_id', 'lines', 'customer_id', 'bill_to', 'buyer_gstin', 'place_of_supply', 'notes',
    'idempotency_key', 'discount', 'discount_approval_code']);
  v_branch_id := nullif(btrim(p_data ->> 'branch_id'), '')::uuid;
  if v_branch_id is null then
    raise exception 'choose a branch' using errcode = '22023';
  end if;
  perform app_private.require_branch_permission(p_tenant_id, 'core.invoice.create', v_branch_id);
  perform app_private.require_active_tenant(p_tenant_id);

  if v_key is not null then
    select id into v_existing from public.invoices where tenant_id = p_tenant_id and idempotency_key = v_key;
    if found then
      return v_existing;
    end if;
  end if;

  select * into v_branch from public.tenant_branches
  where tenant_id = p_tenant_id and id = v_branch_id and is_active;
  if not found then
    raise exception 'choose an active branch of this business' using errcode = '22023';
  end if;
  select * into v_tenant from public.tenants where id = p_tenant_id;
  select * into v_settings from public.tenant_settings where tenant_id = p_tenant_id;

  if nullif(btrim(p_data ->> 'customer_id'), '') is not null then
    select * into v_customer from public.customers
    where tenant_id = p_tenant_id and id = (p_data ->> 'customer_id')::uuid and deleted_at is null;
    if not found then
      raise exception 'choose a customer of this business' using errcode = '22023';
    end if;
    v_bill_to := jsonb_strip_nulls(jsonb_build_object(
      'name', v_customer.full_name, 'phone', v_customer.phone_e164, 'email', v_customer.email::text,
      'address', nullif(v_customer.address, '{}'::jsonb)));
  end if;
  if p_data ? 'bill_to' and jsonb_typeof(p_data -> 'bill_to') <> 'null' then
    if jsonb_typeof(p_data -> 'bill_to') <> 'object' then
      raise exception 'bill_to must be an object' using errcode = '22023';
    end if;
    v_bill_to := jsonb_strip_nulls(v_bill_to || (p_data -> 'bill_to'));
  end if;
  v_pos := coalesce(nullif(btrim(p_data ->> 'place_of_supply'), ''), left(v_gstin, 2));

  if p_data -> 'lines' is null or jsonb_typeof(p_data -> 'lines') <> 'array'
     or jsonb_array_length(p_data -> 'lines') = 0 then
    raise exception 'add at least one line' using errcode = '22023';
  end if;

  for v_line, v_ord in select t.e, t.o from jsonb_array_elements(p_data -> 'lines') with ordinality as t (e, o) loop
    if jsonb_typeof(v_line) <> 'object' then
      raise exception 'line %: expected an object', v_ord using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_line, array[
      'service_id', 'description', 'qty', 'unit_price', 'discount', 'discount_percent', 'tax_rate_id',
      'price_includes_tax', 'hsn_sac', 'staff_id']);

    if nullif(btrim(v_line ->> 'service_id'), '') is not null then
      select * into v_service from public.services
      where tenant_id = p_tenant_id and id = (v_line ->> 'service_id')::uuid and deleted_at is null;
      if not found then
        raise exception 'line %: choose a service of this business', v_ord using errcode = '22023';
      end if;
      v_exception := null;
      select * into v_exception from public.service_branches
      where service_id = v_service.id and branch_id = v_branch_id;
      if found and not v_exception.is_offered then
        raise exception 'line %: % is not offered at this branch', v_ord, v_service.name using errcode = '22023';
      end if;
      v_price := coalesce(app_private.json_money(v_line -> 'unit_price'), v_exception.price_override, v_service.price);
      v_rate_id := case when v_line ? 'tax_rate_id' then v_line -> 'tax_rate_id' else to_jsonb(v_service.tax_rate_id) end;
      v_incl := case when v_line ? 'price_includes_tax' then v_line -> 'price_includes_tax'
                     else to_jsonb(v_service.price_includes_tax) end;
      v_meta := v_meta || jsonb_build_array(jsonb_build_object(
        'item_type', 'service', 'item_id', v_service.id,
        'description', coalesce(nullif(btrim(v_line ->> 'description'), ''), v_service.name),
        'hsn_sac', coalesce(nullif(btrim(v_line ->> 'hsn_sac'), ''), v_service.sac_code)));
    else
      if nullif(btrim(v_line ->> 'description'), '') is null then
        raise exception 'line %: describe the item', v_ord using errcode = '22023';
      end if;
      v_price := app_private.json_money(v_line -> 'unit_price');
      v_rate_id := v_line -> 'tax_rate_id';
      v_incl := v_line -> 'price_includes_tax';
      v_meta := v_meta || jsonb_build_array(jsonb_build_object(
        'item_type', 'custom', 'item_id', null,
        'description', btrim(v_line ->> 'description'),
        'hsn_sac', nullif(btrim(v_line ->> 'hsn_sac'), '')));
    end if;

    if nullif(btrim(v_line ->> 'staff_id'), '') is not null then
      if not exists (select 1 from public.staff
                     where tenant_id = p_tenant_id and id = (v_line ->> 'staff_id')::uuid and is_active) then
        raise exception 'line %: choose an active staff member', v_ord using errcode = '22023';
      end if;
      v_meta := jsonb_set(v_meta, array[(v_ord - 1)::text, 'staff_id'], v_line -> 'staff_id');
    end if;

    v_engine := v_engine || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'unit_price', v_price, 'qty', v_line -> 'qty', 'discount', v_line -> 'discount',
      'discount_percent', v_line -> 'discount_percent',
      'tax_rate_id', v_rate_id, 'price_includes_tax', v_incl)));
  end loop;

  v_tax := app_private.compute_tax(p_tenant_id, v_branch_id, v_engine, v_pos, p_data -> 'discount');

  -- Approval: the bill's discount against the business's limit.
  v_pct := (v_tax ->> 'discount_percent')::numeric;
  if v_pct > 0 and v_settings.discount_approval_percent is not null and v_pct > v_settings.discount_approval_percent then
    if app_private.has_branch_permission(p_tenant_id, 'core.discount.approve', v_branch_id) then
      v_approver := v_user;
    elsif nullif(btrim(p_data ->> 'discount_approval_code'), '') is not null then
      select * into v_approval from public.discount_approval_codes
      where tenant_id = p_tenant_id and branch_id = v_branch_id
        and code_hash = app_private.approval_code_hash(p_data ->> 'discount_approval_code')
        and used_at is null and expires_at > now()
      for update;
      if not found then
        raise exception 'the approval code is not valid (wrong, used or expired)'
          using errcode = 'MZ021',
                detail = json_build_object('reason', 'invalid_code', 'percent', v_pct,
                                           'limit', v_settings.discount_approval_percent)::text;
      end if;
      if v_pct > v_approval.max_percent then
        raise exception 'the approval code covers discounts up to %', v_approval.max_percent || '%'
          using errcode = 'MZ021',
                detail = json_build_object('reason', 'code_limit', 'percent', v_pct,
                                           'limit', v_approval.max_percent)::text;
      end if;
      v_approver := v_approval.created_by;
    else
      raise exception 'a discount above % needs approval', v_settings.discount_approval_percent || '%'
        using errcode = 'MZ021',
              detail = json_build_object('reason', 'needs_approval', 'percent', v_pct,
                                         'limit', v_settings.discount_approval_percent)::text;
    end if;
  end if;

  v_number := app_private.take_document_number(p_tenant_id, v_branch_id, 'invoice', now());

  insert into public.invoices (
    tenant_id, branch_id, customer_id, invoice_number, financial_year, invoice_date, doc_type, supply,
    place_of_supply, buyer_gstin, bill_to, seller, currency, tax_rounding, subtotal, discount_total,
    invoice_discount, discount_percent, discount_approved_by,
    cgst_total, sgst_total, igst_total, cess_total, tax_total, round_off, grand_total, status, notes,
    idempotency_key, created_by, updated_by
  ) values (
    p_tenant_id, v_branch_id, v_customer.id, v_number ->> 'number', v_number ->> 'financial_year',
    (now() at time zone coalesce(v_settings.timezone, 'Asia/Kolkata'))::date,
    v_tax ->> 'doc_type', v_tax ->> 'supply', v_tax ->> 'place_of_supply', v_gstin, v_bill_to,
    jsonb_strip_nulls(jsonb_build_object(
      'legal_name', v_tenant.legal_name, 'display_name', v_tenant.display_name, 'pan', v_tenant.pan,
      'branch_name', v_branch.name, 'gstin', v_branch.gstin, 'state_code', v_branch.state_code,
      'address', coalesce(nullif(v_branch.address, '{}'::jsonb), nullif(v_tenant.address, '{}'::jsonb)),
      'phone', coalesce(v_branch.phone, v_tenant.phone), 'email', coalesce(v_branch.email::text, v_tenant.email::text))),
    v_settings.currency, v_tax ->> 'rounding',
    (v_tax ->> 'subtotal')::numeric, (v_tax ->> 'discount_total')::numeric,
    (v_tax ->> 'invoice_discount')::numeric, v_pct, v_approver,
    (v_tax ->> 'cgst_total')::numeric, (v_tax ->> 'sgst_total')::numeric, (v_tax ->> 'igst_total')::numeric,
    (v_tax ->> 'cess_total')::numeric, (v_tax ->> 'tax_total')::numeric, (v_tax ->> 'round_off')::numeric,
    (v_tax ->> 'grand_total')::numeric,
    case when (v_tax ->> 'grand_total')::numeric = 0 then 'paid' else 'unpaid' end,
    nullif(btrim(p_data ->> 'notes'), ''), v_key, v_user, v_user
  )
  returning id into v_id;

  if v_approval.id is not null then
    update public.discount_approval_codes set used_at = now(), used_by = v_user, invoice_id = v_id
    where id = v_approval.id;
  end if;

  insert into public.invoice_items (
    tenant_id, invoice_id, position, item_type, item_id, description, hsn_sac, staff_id, qty,
    unit_price, gross, discount, taxable_value, tax_rate_id, tax_rate, cess_rate, price_includes_tax,
    cgst, sgst, igst, cess, line_total
  )
  select p_tenant_id, v_id, m.o, m.e ->> 'item_type', (m.e ->> 'item_id')::uuid, m.e ->> 'description',
         m.e ->> 'hsn_sac', (m.e ->> 'staff_id')::uuid, (t.e ->> 'qty')::numeric,
         (t.e ->> 'unit_price')::numeric, (t.e ->> 'gross')::numeric, (t.e ->> 'discount')::numeric,
         (t.e ->> 'taxable')::numeric, (t.e ->> 'tax_rate_id')::uuid, (t.e ->> 'rate')::numeric,
         (t.e ->> 'cess_rate')::numeric, (t.e ->> 'price_includes_tax')::boolean,
         (t.e ->> 'cgst')::numeric, (t.e ->> 'sgst')::numeric, (t.e ->> 'igst')::numeric,
         (t.e ->> 'cess')::numeric, (t.e ->> 'total')::numeric
  from jsonb_array_elements(v_meta) with ordinality as m (e, o)
  join jsonb_array_elements(v_tax -> 'lines') with ordinality as t (e, o) on t.o = m.o;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'invoice.created', 'invoice', v_id::text,
    jsonb_build_object('invoice_number', v_number ->> 'number', 'branch_id', v_branch_id,
      'customer_id', v_customer.id, 'grand_total', v_tax -> 'grand_total', 'lines', jsonb_array_length(v_meta),
      'discount_percent', v_pct, 'discount_approved_by', v_approver,
      'approval_code_id', v_approval.id));
  return v_id;
end;
$$;

revoke all on function public.update_discount_settings(uuid, jsonb) from public, anon;
revoke all on function public.issue_discount_approval(uuid, uuid, numeric) from public, anon;
revoke all on function public.calculate_tax(uuid, uuid, jsonb, text, jsonb) from public, anon;
grant execute on function public.update_discount_settings(uuid, jsonb) to authenticated;
grant execute on function public.issue_discount_approval(uuid, uuid, numeric) to authenticated;
grant execute on function public.calculate_tax(uuid, uuid, jsonb, text, jsonb) to authenticated;
