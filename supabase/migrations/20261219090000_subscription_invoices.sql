-- Phase 9 · Task 9.5: GST invoices and credit notes for subscription payments (§16.3).
--
--   issue_subscription_invoices(limit)   a tax invoice for every payment received and a
--                                         credit note for every refund sent (service role)
--
-- The platform is the supplier and the business the recipient. Documents are
-- issued right after the webhook records a payment (or a refund is sent) and
-- by the hourly lifecycle job, which catches up on any missed. Nothing is
-- issued until the platform's own details are set (Super Admin → Settings:
-- billing.seller_legal_name, seller_gstin, seller_address, sac_code): until
-- then payments wait, and are invoiced oldest first once they are.
--
-- Numbers: one series per document type and financial year (April to March,
-- India time), gap-free. MZ/26-27/00001 for invoices, MZCN/26-27/0001 for
-- credit notes (GST: at most 16 characters, unique per GSTIN and year). The
-- issuer holds a lock, so numbers follow each other and a payment is invoiced
-- once, however many callers run at the same time.
--
-- Place of supply: the state of the business's GSTIN (its default branch's
-- first), else its default branch's state, else the platform's own state. The
-- platform's state (from its GSTIN): CGST + SGST; another state: IGST.
--
-- A document is a snapshot (seller, buyer, lines, amounts): it reads the same
-- whatever changes later and is never changed or deleted. Its PDF is drawn
-- from it on each download.

-- ── public.subscription_invoices ───────────────────────────────────────────
create table public.subscription_invoices (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete restrict,
  -- invoice: a payment received · credit_note: a refund of one
  kind            text not null,
  number          text not null,
  financial_year  text not null,
  -- Position in the series of its kind and financial year (1, 2, …).
  sequence        integer not null,
  -- India time.
  issue_date      date not null,
  issued_at       timestamptz not null default now(),
  -- The payment invoiced, or the one refunded from.
  payment_id      uuid not null,
  -- credit_note: the refund, and the invoice it reduces.
  refund_id       uuid,
  invoice_id      uuid,
  -- The period paid for.
  period_start    timestamptz,
  period_end      timestamptz,
  -- Snapshots: seller { legal_name, gstin, state_code, address, email?, phone? },
  -- buyer { name, address?, email?, phone? }.
  seller          jsonb not null,
  buyer           jsonb not null,
  buyer_gstin     text,
  place_of_supply text not null,
  -- intra: CGST + SGST · inter: IGST
  supply          text not null,
  sac_code        text not null,
  -- [{ description, amount }]: taxable values, GST-exclusive.
  lines           jsonb not null,
  currency        char(3) not null,
  subtotal        numeric(18, 2) not null,
  tax_rate        numeric(5, 2) not null,
  cgst            numeric(18, 2) not null default 0,
  sgst            numeric(18, 2) not null default 0,
  igst            numeric(18, 2) not null default 0,
  tax_total       numeric(18, 2) not null,
  -- GST included: what was paid, or refunded.
  total           numeric(18, 2) not null,
  created_at      timestamptz not null default now(),

  constraint subscription_invoices_tenant_id_id_key unique (tenant_id, id),
  constraint subscription_invoices_number_key unique (number),
  constraint subscription_invoices_sequence_key unique (kind, financial_year, sequence),
  constraint subscription_invoices_payment_fkey foreign key (tenant_id, payment_id)
    references public.subscription_payments (tenant_id, id) on delete restrict,
  constraint subscription_invoices_refund_fkey foreign key (tenant_id, refund_id)
    references public.subscription_refunds (tenant_id, id) on delete restrict,
  constraint subscription_invoices_invoice_fkey foreign key (tenant_id, invoice_id)
    references public.subscription_invoices (tenant_id, id) on delete restrict,
  constraint subscription_invoices_kind_check check (kind in ('invoice', 'credit_note')),
  constraint subscription_invoices_links check (
    case kind when 'invoice' then refund_id is null and invoice_id is null
              else refund_id is not null and invoice_id is not null end
  ),
  -- GST: at most 16 characters, letters, digits, / and -.
  constraint subscription_invoices_number_format check (
    char_length(number) <= 16 and number ~ '^[A-Z0-9/-]+$'
  ),
  constraint subscription_invoices_financial_year_format check (financial_year ~ '^[0-9]{4}-[0-9]{2}$'),
  constraint subscription_invoices_sequence_positive check (sequence > 0),
  constraint subscription_invoices_period_order check (period_end is null or period_end > period_start),
  constraint subscription_invoices_seller_object check (jsonb_typeof(seller) = 'object'),
  constraint subscription_invoices_buyer_object check (jsonb_typeof(buyer) = 'object'),
  constraint subscription_invoices_buyer_gstin_format check (
    buyer_gstin is null or buyer_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'
  ),
  constraint subscription_invoices_place_of_supply_format check (place_of_supply ~ '^[0-9]{2}$'),
  constraint subscription_invoices_supply_check check (supply in ('intra', 'inter')),
  constraint subscription_invoices_sac_code_format check (sac_code ~ '^[0-9]{6}$'),
  constraint subscription_invoices_lines_array check (
    jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) > 0
  ),
  constraint subscription_invoices_currency_format check (currency ~ '^[A-Z]{3}$'),
  constraint subscription_invoices_amounts check (
    subtotal >= 0 and tax_rate between 0 and 100 and cgst >= 0 and sgst >= 0 and igst >= 0
    and tax_total = cgst + sgst + igst and total = subtotal + tax_total and total > 0
    and (supply = 'intra' or (cgst = 0 and sgst = 0))
    and (supply = 'inter' or igst = 0)
  )
);

-- A payment is invoiced once, a refund credited once.
create unique index subscription_invoices_payment_idx
  on public.subscription_invoices (payment_id) where kind = 'invoice';
create unique index subscription_invoices_refund_idx
  on public.subscription_invoices (refund_id) where refund_id is not null;
create index subscription_invoices_tenant_issued_idx
  on public.subscription_invoices (tenant_id, issued_at desc);

comment on table public.subscription_invoices is
  'GST tax invoices and credit notes the platform issues for subscription payments and refunds (§16.3). Never changed or deleted.';

alter table public.subscription_invoices enable row level security;
revoke all on public.subscription_invoices from anon, authenticated;
grant select on public.subscription_invoices to authenticated;
grant select, insert, update, delete on public.subscription_invoices to service_role;
create policy subscription_invoices_select_permitted on public.subscription_invoices
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.subscription.view')));

-- ── Settings: who issues the invoices ──────────────────────────────────────
insert into platform.platform_settings (key, value, description) values
  ('billing.seller_legal_name', 'null'::jsonb,
   'Platform invoices: the legal name of the company issuing them, as registered for GST.'),
  ('billing.seller_gstin', 'null'::jsonb,
   'Platform invoices: the platform''s GSTIN. Its first two digits are the state invoices are issued from.'),
  ('billing.seller_address', 'null'::jsonb,
   'Platform invoices: the registered address printed on them.'),
  ('billing.sac_code', 'null'::jsonb,
   'Platform invoices: the SAC code of the subscription service (6 digits; confirm with your CA).')
on conflict (key) do nothing;

-- Unchanged from 20261218090000 except the four billing.seller_* / sac_code keys.
create or replace function app_private.check_setting_value(p_key text, p_value jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_ok boolean;
begin
  -- Nested CASE, not AND: SQL does not promise to check the type before the cast.
  v_ok := case p_key
    when 'billing.gst_rate_percent' then
      case when jsonb_typeof(p_value) = 'number'
           then (p_value #>> '{}')::numeric between 0 and 100 else false end
    when 'billing.upgrade_credit_percent' then
      case when jsonb_typeof(p_value) = 'number'
           then (p_value #>> '{}')::numeric between 0 and 100 else false end
    when 'billing.seller_legal_name' then
      jsonb_typeof(p_value) = 'null'
      or (jsonb_typeof(p_value) = 'string' and char_length(btrim(p_value #>> '{}')) between 1 and 200
          and (p_value #>> '{}') !~ '[\r\n]')
    when 'billing.seller_gstin' then
      jsonb_typeof(p_value) = 'null'
      or (jsonb_typeof(p_value) = 'string'
          and (p_value #>> '{}') ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$')
    when 'billing.seller_address' then
      jsonb_typeof(p_value) = 'null'
      or (jsonb_typeof(p_value) = 'string' and char_length(btrim(p_value #>> '{}')) between 1 and 300)
    when 'billing.sac_code' then
      jsonb_typeof(p_value) = 'null'
      or (jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~ '^99[0-9]{4}$')
    when 'tenants.max_owned_per_user' then
      case when jsonb_typeof(p_value) = 'number'
           then (p_value #>> '{}')::numeric = trunc((p_value #>> '{}')::numeric)
                and (p_value #>> '{}')::numeric between 1 and 100
           else false end
    when 'email.sender_name' then
      jsonb_typeof(p_value) = 'string' and char_length(btrim(p_value #>> '{}')) between 1 and 60
      and (p_value #>> '{}') !~ '[<>"\r\n]'
    when 'support.email' then
      jsonb_typeof(p_value) = 'null'
      or (jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
    when 'support.phone' then
      jsonb_typeof(p_value) = 'null'
      or (jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~ '^\+?[0-9 ]{7,20}$')
    when 'ops.maintenance_banner' then
      case when jsonb_typeof(p_value) = 'object'
                and jsonb_typeof(p_value -> 'enabled') = 'boolean'
                and jsonb_typeof(p_value -> 'message') = 'string'
           then (select count(*) from jsonb_object_keys(p_value) k where k not in ('enabled', 'message', 'level')) = 0
                and char_length(p_value ->> 'message') <= 300
                and coalesce(p_value ->> 'level', '') in ('info', 'warning', 'critical')
                and (not (p_value ->> 'enabled')::boolean or char_length(btrim(p_value ->> 'message')) > 0)
           else false end
    else null
  end;
  if v_ok is null then
    raise exception 'unknown setting %', p_key using errcode = 'P0002';
  end if;
  if not v_ok then
    raise exception 'that is not a valid value for %', p_key using errcode = 'MZ011';
  end if;
end;
$$;

-- ── Helpers ────────────────────────────────────────────────────────────────
-- The supplier printed on invoices: { legal_name, gstin, state_code, address,
-- email?, phone?, sac_code }, or null until name, GSTIN, address and SAC are set.
create or replace function app_private.invoice_seller()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with s as (
    select
      max(nullif(btrim(v.value #>> '{}'), '')) filter (where v.key = 'billing.seller_legal_name') as legal_name,
      max(nullif(btrim(v.value #>> '{}'), '')) filter (where v.key = 'billing.seller_gstin') as gstin,
      max(nullif(btrim(v.value #>> '{}'), '')) filter (where v.key = 'billing.seller_address') as address,
      max(nullif(btrim(v.value #>> '{}'), '')) filter (where v.key = 'billing.sac_code') as sac_code,
      max(nullif(btrim(v.value #>> '{}'), '')) filter (where v.key = 'support.email') as email,
      max(nullif(btrim(v.value #>> '{}'), '')) filter (where v.key = 'support.phone') as phone
    from platform.platform_settings v
    where v.key in ('billing.seller_legal_name', 'billing.seller_gstin', 'billing.seller_address',
                    'billing.sac_code', 'support.email', 'support.phone')
  )
  select case when s.legal_name is not null and s.gstin is not null and s.address is not null
                   and s.sac_code is not null
              then jsonb_strip_nulls(jsonb_build_object(
                     'legal_name', s.legal_name, 'gstin', s.gstin, 'state_code', left(s.gstin, 2),
                     'address', s.address, 'email', s.email, 'phone', s.phone, 'sac_code', s.sac_code))
         end
  from s
$$;

-- '2026-27': the Indian financial year (April to March, India time) of p_at.
create or replace function app_private.platform_financial_year(p_at timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select y::text || '-' || lpad(((y + 1) % 100)::text, 2, '0')
  from (select extract(year from l)::integer - case when extract(month from l) < 4 then 1 else 0 end as y
        from (select p_at at time zone 'Asia/Kolkata' as l) a) b
$$;

-- The next number of a series (the caller holds the issuing lock).
create or replace function app_private.next_subscription_document(
  p_kind text, p_financial_year text, out seq integer, out doc_number text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  select coalesce(max(i.sequence), 0) + 1 into seq
  from public.subscription_invoices i
  where i.kind = p_kind and i.financial_year = p_financial_year;
  doc_number := app_private.render_document_number(
    case p_kind when 'invoice' then 'MZ/' else 'MZCN/' end || app_private.fy_part(p_financial_year),
    case p_kind when 'invoice' then 5 else 4 end::smallint, seq);
end;
$$;

-- The tax invoice for a payment. Its lines are the checkout's (what each
-- charge of that provider subscription pays for) when the amount is the one
-- priced; any other amount is one line, with GST worked back from it.
create or replace function app_private.issue_payment_invoice(
  p_payment public.subscription_payments, p_seller jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_change   public.subscription_changes%rowtype;
  v_tenant   public.tenants%rowtype;
  v_branch   public.tenant_branches%rowtype;
  v_plan     text;
  v_cycle    text;
  v_rate     numeric;
  v_subtotal numeric;
  v_tax      numeric;
  v_lines    jsonb;
  v_pos      text;
  v_supply   text;
  v_fy       text := app_private.platform_financial_year(now());
  v_next     record;
  v_id       uuid;
begin
  select * into v_change from public.subscription_changes c
  where c.provider = p_payment.provider and c.provider_subscription_id = p_payment.provider_subscription_id;
  select p.name, coalesce(v_change.billing_cycle, s.billing_cycle) into v_plan, v_cycle
  from public.subscriptions s
  join platform.plans p on p.id = coalesce(v_change.plan_id, s.plan_id)
  where s.id = p_payment.subscription_id;

  if v_change.id is not null and v_change.total = p_payment.amount then
    v_rate := v_change.tax_rate;
    v_subtotal := v_change.subtotal;
    v_tax := v_change.tax_amount;
    select jsonb_agg(jsonb_build_object(
             'description', case l.e ->> 'type'
                              when 'plan' then (l.e ->> 'name') || ' plan, ' || v_cycle || ' subscription'
                              when 'module' then (l.e ->> 'name') || ' module (add-on)'
                              else l.e ->> 'name' end,
             'amount', (l.e ->> 'amount')::numeric) order by l.o)
      into v_lines
    from jsonb_array_elements(v_change.lines) with ordinality as l (e, o);
  else
    v_rate := coalesce(v_change.tax_rate, app_private.gst_rate());
    v_subtotal := round(p_payment.amount * 100 / (100 + v_rate), 2);
    v_tax := p_payment.amount - v_subtotal;
  end if;
  v_lines := coalesce(v_lines, jsonb_build_array(jsonb_build_object(
    'description', coalesce(v_plan || ' plan, ' || v_cycle || ' subscription', 'Subscription'),
    'amount', v_subtotal)));

  -- The buyer: the business, billed at a GSTIN when it has one.
  select * into v_tenant from public.tenants t where t.id = p_payment.tenant_id;
  select * into v_branch from public.tenant_branches b
  where b.tenant_id = p_payment.tenant_id and b.is_active
  order by b.gstin is not null desc, b.is_default desc, b.created_at, b.id
  limit 1;
  v_pos := coalesce(left(v_branch.gstin, 2), v_branch.state_code, p_seller ->> 'state_code');
  v_supply := case when v_pos = p_seller ->> 'state_code' then 'intra' else 'inter' end;

  select * into v_next from app_private.next_subscription_document('invoice', v_fy);
  insert into public.subscription_invoices (
    tenant_id, kind, number, financial_year, sequence, issue_date, payment_id, period_start, period_end,
    seller, buyer, buyer_gstin, place_of_supply, supply, sac_code, lines, currency, subtotal, tax_rate,
    cgst, sgst, igst, tax_total, total
  ) values (
    p_payment.tenant_id, 'invoice', v_next.doc_number, v_fy, v_next.seq,
    (now() at time zone 'Asia/Kolkata')::date, p_payment.id, p_payment.period_start, p_payment.period_end,
    p_seller - 'sac_code',
    jsonb_strip_nulls(jsonb_build_object(
      'name', coalesce(v_tenant.legal_name, v_tenant.display_name),
      'address', case when v_branch.gstin is not null
                      then coalesce(nullif(v_branch.address, '{}'::jsonb), nullif(v_tenant.address, '{}'::jsonb))
                      else coalesce(nullif(v_tenant.address, '{}'::jsonb), nullif(v_branch.address, '{}'::jsonb)) end,
      'email', v_tenant.email::text, 'phone', v_tenant.phone)),
    v_branch.gstin, v_pos, v_supply, p_seller ->> 'sac_code', v_lines, p_payment.currency, v_subtotal, v_rate,
    case when v_supply = 'intra' then round(v_tax / 2, 2) else 0 end,
    case when v_supply = 'intra' then v_tax - round(v_tax / 2, 2) else 0 end,
    case when v_supply = 'inter' then v_tax else 0 end,
    v_tax, p_payment.amount
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- The credit note for a refund sent: against the payment's invoice, with its
-- parties, place of supply and GST rate; GST worked back from the refund.
create or replace function app_private.issue_refund_credit_note(p_refund public.subscription_refunds)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice  public.subscription_invoices%rowtype;
  v_subtotal numeric;
  v_tax      numeric;
  v_fy       text := app_private.platform_financial_year(now());
  v_next     record;
  v_id       uuid;
begin
  select * into v_invoice from public.subscription_invoices i
  where i.payment_id = p_refund.payment_id and i.kind = 'invoice';
  if not found then
    return null;
  end if;
  v_subtotal := round(p_refund.amount * 100 / (100 + v_invoice.tax_rate), 2);
  v_tax := p_refund.amount - v_subtotal;

  select * into v_next from app_private.next_subscription_document('credit_note', v_fy);
  insert into public.subscription_invoices (
    tenant_id, kind, number, financial_year, sequence, issue_date, payment_id, refund_id, invoice_id,
    period_start, period_end, seller, buyer, buyer_gstin, place_of_supply, supply, sac_code, lines, currency,
    subtotal, tax_rate, cgst, sgst, igst, tax_total, total
  ) values (
    p_refund.tenant_id, 'credit_note', v_next.doc_number, v_fy, v_next.seq,
    (now() at time zone 'Asia/Kolkata')::date, p_refund.payment_id, p_refund.id, v_invoice.id,
    v_invoice.period_start, v_invoice.period_end, v_invoice.seller, v_invoice.buyer, v_invoice.buyer_gstin,
    v_invoice.place_of_supply, v_invoice.supply, v_invoice.sac_code,
    jsonb_build_array(jsonb_build_object(
      'description', case p_refund.reason
                       when 'upgrade_credit' then 'Refund for the unused days of the plan billed in invoice '
                                                  || v_invoice.number
                       else 'Refund against invoice ' || v_invoice.number end,
      'amount', v_subtotal)),
    p_refund.currency, v_subtotal, v_invoice.tax_rate,
    case when v_invoice.supply = 'intra' then round(v_tax / 2, 2) else 0 end,
    case when v_invoice.supply = 'intra' then v_tax - round(v_tax / 2, 2) else 0 end,
    case when v_invoice.supply = 'inter' then v_tax else 0 end,
    v_tax, p_refund.amount
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function app_private.invoice_seller() from public;
revoke all on function app_private.platform_financial_year(timestamptz) from public;
revoke all on function app_private.next_subscription_document(text, text) from public;
revoke all on function app_private.issue_payment_invoice(public.subscription_payments, jsonb) from public;
revoke all on function app_private.issue_refund_credit_note(public.subscription_refunds) from public;

-- ── issue_subscription_invoices ────────────────────────────────────────────
-- Issues what is owed, oldest first (at most p_limit of each kind): an invoice
-- for every payment of more than ₹0 without one, then a credit note for every
-- refund sent whose payment is invoiced. Returns { invoices, credit_notes,
-- waiting (payments still without an invoice), seller_missing }.
create or replace function public.issue_subscription_invoices(p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seller   jsonb := app_private.invoice_seller();
  v_limit    integer := least(greatest(coalesce(p_limit, 100), 1), 1000);
  v_payment  public.subscription_payments%rowtype;
  v_refund   public.subscription_refunds%rowtype;
  v_invoices integer := 0;
  v_notes    integer := 0;
  v_waiting  integer;
begin
  if v_seller is not null then
    -- One issuer at a time: consecutive numbers, and each payment invoiced once.
    -- Each statement below sees what the previous holder committed.
    perform pg_advisory_xact_lock(hashtext('public.subscription_invoices'));
    for v_payment in
      select p.* from public.subscription_payments p
      where p.amount > 0
        and not exists (select 1 from public.subscription_invoices i
                        where i.payment_id = p.id and i.kind = 'invoice')
      order by p.paid_at, p.created_at, p.id
      limit v_limit
    loop
      perform app_private.issue_payment_invoice(v_payment, v_seller);
      v_invoices := v_invoices + 1;
    end loop;

    for v_refund in
      select r.* from public.subscription_refunds r
      where r.status = 'processed'
        and not exists (select 1 from public.subscription_invoices i where i.refund_id = r.id)
        and exists (select 1 from public.subscription_invoices i
                    where i.payment_id = r.payment_id and i.kind = 'invoice')
      order by r.processed_at, r.created_at, r.id
      limit v_limit
    loop
      perform app_private.issue_refund_credit_note(v_refund);
      v_notes := v_notes + 1;
    end loop;
  end if;

  select count(*) into v_waiting
  from public.subscription_payments p
  where p.amount > 0
    and not exists (select 1 from public.subscription_invoices i where i.payment_id = p.id and i.kind = 'invoice');
  return jsonb_build_object('invoices', v_invoices, 'credit_notes', v_notes, 'waiting', v_waiting,
                            'seller_missing', v_seller is null);
end;
$$;

revoke all on function public.issue_subscription_invoices(integer) from public, anon, authenticated;
grant execute on function public.issue_subscription_invoices(integer) to service_role;
