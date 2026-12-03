-- Phase 6 · Task 6.7: payments against invoices (FR-CORE-07).
--
-- record_payments() takes one payment or a split (500 cash + 680 UPI) for an
-- invoice in one transaction: core.payment.create in the invoice's branch,
-- never more than the balance, and the invoice's amount_paid and status
-- (unpaid → partially_paid → paid) move with it under a row lock.
--
-- Payments are never deleted or edited: a mistake is reversed
-- (reverse_payment, core.payment.update), which puts the balance back. Once
-- every payment of an invoice is reversed, the invoice can be cancelled.
--
-- Wallet and membership payments need balances (CR); online payments through
-- a gateway (provider + provider_payment_id) come with Razorpay.

-- ── public.payments ────────────────────────────────────────────────────────
create table public.payments (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants (id) on delete restrict,
  branch_id           uuid not null,
  invoice_id          uuid not null,
  customer_id         uuid,
  -- The payments recorded together (a split) share a batch.
  batch_id            uuid not null,
  -- cash · upi · card · bank_transfer · cheque · online · other
  method              text not null,
  amount              numeric(12, 2) not null,
  -- completed · reversed
  status              text not null default 'completed',
  -- manual (recorded at the counter) · razorpay … (later)
  provider            text not null default 'manual',
  provider_payment_id text,
  -- UPI reference, card's last digits, cheque number …
  reference           text,
  notes               text,
  received_at         timestamptz not null default now(),
  -- The business's local date, for day totals.
  received_on         date not null,
  received_by         uuid references auth.users (id) on delete set null,
  -- On the batch's first payment: repeating the request returns the batch.
  idempotency_key     text,
  reversed_at         timestamptz,
  reversed_by         uuid references auth.users (id) on delete set null,
  reverse_reason      text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint payments_tenant_id_id_key unique (tenant_id, id),
  constraint payments_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete restrict,
  constraint payments_invoice_fkey foreign key (tenant_id, invoice_id)
    references public.invoices (tenant_id, id) on delete restrict,
  constraint payments_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete restrict,
  constraint payments_method_check check (
    method in ('cash', 'upi', 'card', 'bank_transfer', 'cheque', 'online', 'other')
  ),
  constraint payments_amount_range check (amount > 0 and amount <= 10000000),
  constraint payments_status_check check (status in ('completed', 'reversed')),
  constraint payments_reversed check (
    (status = 'reversed') = (reversed_at is not null)
    and (reversed_at is null or reverse_reason is not null)
  ),
  constraint payments_provider_format check (provider ~ '^[a-z][a-z0-9_]{1,30}$'),
  constraint payments_reference_length check (reference is null or char_length(reference) <= 100),
  constraint payments_notes_length check (notes is null or char_length(notes) <= 500),
  constraint payments_reverse_reason_length check (
    reverse_reason is null or char_length(btrim(reverse_reason)) between 1 and 500
  ),
  constraint payments_idempotency_key_length check (
    idempotency_key is null or char_length(idempotency_key) between 1 and 100
  )
);

create unique index payments_provider_key on public.payments (tenant_id, provider, provider_payment_id)
  where provider_payment_id is not null;
create unique index payments_idempotency_key on public.payments (tenant_id, idempotency_key)
  where idempotency_key is not null;
create index payments_invoice_idx on public.payments (tenant_id, invoice_id);
create index payments_branch_day_idx on public.payments (tenant_id, branch_id, received_on desc, received_at desc);

comment on table public.payments is
  'Payments received against invoices (FR-CORE-07). Recorded by record_payments(); reversed, never deleted.';

create trigger set_updated_at before update on public.payments
  for each row execute function app_private.set_updated_at();

alter table public.payments enable row level security;
revoke all on public.payments from authenticated;
grant select on public.payments to authenticated;
grant select, insert, update, delete on public.payments to service_role;
create policy payments_select_permitted on public.payments
  for select to authenticated
  using (
    tenant_id in (select app_private.tenant_ids_with_permission('core.payment.view'))
    and branch_id in (select app_private.branch_ids_with_permission('core.payment.view'))
  );

-- ── record_payments ────────────────────────────────────────────────────────
-- p_payments: [{ method, amount, reference?, notes? }], 1–10 (a split).
-- Returns { batch_id, payment_ids, amount_paid, balance, status }.
create or replace function public.record_payments(
  p_invoice_id uuid, p_payments jsonb, p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_key      text := nullif(btrim(p_idempotency_key), '');
  v_invoice  public.invoices%rowtype;
  v_entry    jsonb;
  v_ord      bigint;
  v_amount   numeric;
  v_total    numeric := 0;
  v_batch    uuid;
  v_ids      uuid[] := '{}';
  v_id       uuid;
  v_paid     numeric;
  v_status   text;
  v_today    date;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_invoice from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'invoice not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_invoice.tenant_id, 'core.payment.create', v_invoice.branch_id);
  perform app_private.require_active_tenant(v_invoice.tenant_id);

  -- A repeated request (double click, retry) gets the batch it already made.
  if v_key is not null then
    select p.batch_id into v_batch from public.payments p
    where p.tenant_id = v_invoice.tenant_id and p.idempotency_key = v_key;
    if found then
      return jsonb_build_object(
        'batch_id', v_batch,
        'payment_ids', (select jsonb_agg(p.id order by p.created_at, p.id) from public.payments p
                        where p.tenant_id = v_invoice.tenant_id and p.batch_id = v_batch),
        'amount_paid', v_invoice.amount_paid,
        'balance', v_invoice.grand_total - v_invoice.amount_paid,
        'status', v_invoice.status);
    end if;
  end if;

  if v_invoice.status = 'cancelled' then
    raise exception 'this invoice is cancelled' using errcode = '22023';
  end if;
  if p_payments is null or jsonb_typeof(p_payments) <> 'array' or jsonb_array_length(p_payments) = 0 then
    raise exception 'add at least one payment' using errcode = '22023';
  end if;
  if jsonb_array_length(p_payments) > 10 then
    raise exception 'split a payment into at most 10 parts' using errcode = '22023';
  end if;

  for v_entry, v_ord in select t.e, t.o from jsonb_array_elements(p_payments) with ordinality as t (e, o) loop
    if jsonb_typeof(v_entry) <> 'object' then
      raise exception 'payment %: expected an object', v_ord using errcode = '22023';
    end if;
    perform app_private.reject_unknown_keys(v_entry, array['method', 'amount', 'reference', 'notes']);
    v_amount := app_private.json_money(v_entry -> 'amount');
    if v_amount is null or v_amount <= 0 then
      raise exception 'payment %: enter an amount above 0', v_ord using errcode = '22023';
    end if;
    v_total := v_total + v_amount;
  end loop;

  if v_total > v_invoice.grand_total - v_invoice.amount_paid then
    raise exception 'that is more than the balance of %', v_invoice.grand_total - v_invoice.amount_paid
      using errcode = '22023',
            detail = json_build_object('balance', v_invoice.grand_total - v_invoice.amount_paid)::text;
  end if;

  v_batch := gen_random_uuid();
  v_today := (now() at time zone coalesce(
    (select s.timezone from public.tenant_settings s where s.tenant_id = v_invoice.tenant_id), 'Asia/Kolkata'))::date;

  for v_entry, v_ord in select t.e, t.o from jsonb_array_elements(p_payments) with ordinality as t (e, o) loop
    insert into public.payments (
      tenant_id, branch_id, invoice_id, customer_id, batch_id, method, amount, reference, notes,
      received_on, received_by, idempotency_key
    ) values (
      v_invoice.tenant_id, v_invoice.branch_id, v_invoice.id, v_invoice.customer_id, v_batch,
      btrim(coalesce(v_entry ->> 'method', '')),
      app_private.json_money(v_entry -> 'amount'),
      nullif(btrim(v_entry ->> 'reference'), ''),
      nullif(btrim(v_entry ->> 'notes'), ''),
      v_today, v_user,
      case when v_ord = 1 then v_key end
    )
    returning id into v_id;
    v_ids := v_ids || v_id;
  end loop;

  v_paid := v_invoice.amount_paid + v_total;
  v_status := case when v_paid >= v_invoice.grand_total then 'paid' else 'partially_paid' end;
  update public.invoices set amount_paid = v_paid, status = v_status, version = version + 1, updated_by = v_user
  where id = v_invoice.id;

  perform app_private.record_audit(v_invoice.tenant_id, 'user', v_user, 'payment.recorded', 'invoice',
    v_invoice.id::text, jsonb_build_object(
      'invoice_number', v_invoice.invoice_number, 'batch_id', v_batch, 'payments', p_payments,
      'total', v_total, 'amount_paid', v_paid, 'status', v_status));

  return jsonb_build_object(
    'batch_id', v_batch, 'payment_ids', to_jsonb(v_ids), 'amount_paid', v_paid,
    'balance', v_invoice.grand_total - v_paid, 'status', v_status);
end;
$$;

-- ── reverse_payment ────────────────────────────────────────────────────────
-- Marks the payment reversed and gives its amount back to the invoice's
-- balance. The payment stays on record with the reason.
create or replace function public.reverse_payment(p_payment_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_payment public.payments%rowtype;
  v_invoice public.invoices%rowtype;
  v_paid    numeric;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_payment from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_payment.tenant_id, 'core.payment.update', v_payment.branch_id);
  perform app_private.require_active_tenant(v_payment.tenant_id);
  if v_payment.status = 'reversed' then
    raise exception 'this payment is already reversed' using errcode = '22023';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'give a reason for reversing' using errcode = '22023';
  end if;

  select * into v_invoice from public.invoices where id = v_payment.invoice_id for update;

  update public.payments set
    status = 'reversed', reversed_at = now(), reversed_by = v_user, reverse_reason = btrim(p_reason)
  where id = p_payment_id;

  v_paid := v_invoice.amount_paid - v_payment.amount;
  update public.invoices set
    amount_paid = v_paid,
    status = case when v_paid = 0 then 'unpaid' else 'partially_paid' end,
    version = version + 1,
    updated_by = v_user
  where id = v_invoice.id;

  perform app_private.record_audit(v_payment.tenant_id, 'user', v_user, 'payment.reversed', 'payment',
    p_payment_id::text, jsonb_build_object(
      'invoice_id', v_invoice.id, 'invoice_number', v_invoice.invoice_number, 'method', v_payment.method,
      'amount', v_payment.amount, 'reason', btrim(p_reason)));
end;
$$;

-- ── payment_summary ────────────────────────────────────────────────────────
-- Completed payments by method between two local dates, in the branches the
-- caller may see (optionally one): [{ method, count, total }] plus the total,
-- summed in numeric. For closing the till.
create or replace function public.payment_summary(
  p_tenant_id uuid, p_from date, p_to date, p_branch_id uuid default null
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
  perform app_private.require_permission(p_tenant_id, 'core.payment.view');
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'choose a date range of up to a year' using errcode = '22023';
  end if;

  return (
    with paid as (
      select p.method, p.amount
      from public.payments p
      where p.tenant_id = p_tenant_id and p.status = 'completed'
        and p.received_on between p_from and p_to
        and (p_branch_id is null or p.branch_id = p_branch_id)
        and p.branch_id in (select app_private.branch_ids_with_permission('core.payment.view'))
    )
    select jsonb_build_object(
      'methods', coalesce((
        select jsonb_agg(jsonb_build_object('method', m.method, 'count', m.n, 'total', m.total) order by m.total desc)
        from (select method, count(*) as n, sum(amount) as total from paid group by method) m), '[]'::jsonb),
      'count', (select count(*) from paid),
      'total', coalesce((select sum(amount) from paid), 0))
  );
end;
$$;

revoke all on function public.record_payments(uuid, jsonb, text) from public, anon;
revoke all on function public.reverse_payment(uuid, text) from public, anon;
revoke all on function public.payment_summary(uuid, date, date, uuid) from public, anon;
grant execute on function public.record_payments(uuid, jsonb, text) to authenticated;
grant execute on function public.reverse_payment(uuid, text) to authenticated;
grant execute on function public.payment_summary(uuid, date, date, uuid) to authenticated;
