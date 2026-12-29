-- Phase 11 · Task 11.3: staff commissions (FR-SAL-04, §24.5 `commission_rules`,
-- `commission_entries`).
--
--   commission_rules    what staff earn: a percentage, or an amount each time,
--                       for one person or everyone
--   commission_entries  what they earned, per invoice line; append-only
--
-- Who did the work is the invoice line's staff_id; a line without one earns
-- nothing. One rule applies to a line: a person's own rules before everyone's,
-- and within those the service's, then its category's, then all services'.
--
-- When: a line earns when its invoice becomes paid in full, by the rules of
-- that moment, dated that day. When the invoice stops being paid (a payment is
-- reversed, or a zero bill is cancelled) the same amount is taken back, dated
-- the day that happens. Entries are never changed, so a month already paid out
-- keeps its total; changing or removing a rule only affects what comes after.
--
-- What a percentage is of: the line after discounts, before GST. A membership
-- session is billed at 0, so it counts for its share of what the membership
-- was sold for (shared by the services' prices).
--
-- Permissions: salon.commission.view (scope own: only what they earned
-- themselves), .export, and .manage with all branches for the rules. Nothing is
-- earned while the Salon module is off; what was earned stays.

-- ── Existing businesses get the new permission ─────────────────────────────
-- Roles are copied from the templates when a business is created; the
-- catalogue sync before this one only changed the templates.
insert into public.role_permissions (tenant_id, role_id, permission_key, scope)
select r.tenant_id, r.id, t.permission_key, t.scope
from public.roles r
join platform.role_template_permissions t on t.role_template_key = r.template_key
where r.is_system and t.permission_key like 'salon.commission.%'
on conflict do nothing;

-- ── public.commission_rules ────────────────────────────────────────────────
create table public.commission_rules (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  -- null: everyone.
  staff_id    uuid,
  -- service · category · services (all of them) · memberships (selling one) ·
  -- other (items typed in on a bill)
  applies_to  text not null,
  category_id uuid,
  service_id  uuid,
  -- percent (of the line, before GST) · amount (for each one done or sold)
  rate_type   text not null,
  rate        numeric(12, 2) not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete set null,
  updated_by  uuid references auth.users (id) on delete set null,

  constraint commission_rules_tenant_id_id_key unique (tenant_id, id),
  -- One rule for each person (or everyone) and thing.
  constraint commission_rules_target_key
    unique nulls not distinct (tenant_id, staff_id, applies_to, category_id, service_id),
  constraint commission_rules_staff_fkey foreign key (tenant_id, staff_id)
    references public.staff (tenant_id, id) on delete restrict,
  constraint commission_rules_category_fkey foreign key (tenant_id, category_id)
    references public.service_categories (tenant_id, id) on delete restrict,
  constraint commission_rules_service_fkey foreign key (tenant_id, service_id)
    references public.services (tenant_id, id) on delete restrict,
  constraint commission_rules_applies_to_check check (
    applies_to in ('service', 'category', 'services', 'memberships', 'other')
    and (applies_to = 'service') = (service_id is not null)
    and (applies_to = 'category') = (category_id is not null)
  ),
  constraint commission_rules_rate_check check (
    (rate_type = 'percent' and rate between 0 and 100)
    or (rate_type = 'amount' and rate between 0 and 100000)
  )
);

create index commission_rules_category_idx on public.commission_rules (tenant_id, category_id)
  where category_id is not null;
create index commission_rules_service_idx on public.commission_rules (tenant_id, service_id)
  where service_id is not null;

create trigger set_updated_at before update on public.commission_rules
  for each row execute function app_private.set_updated_at();

comment on table public.commission_rules is
  'What staff earn on what they do and sell (FR-SAL-04). The most specific rule applies. Written only by its RPCs.';

-- ── public.commission_entries ──────────────────────────────────────────────
create table public.commission_entries (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete restrict,
  branch_id       uuid not null,
  staff_id        uuid not null,
  invoice_id      uuid not null,
  invoice_item_id uuid not null,
  entry           text not null,
  -- The business's day it was earned or taken back: what the report goes by.
  entry_date      date not null,
  -- What the rate applied to; below 0 when taken back, like amount.
  base            numeric(12, 2) not null,
  -- The rate then.
  rate_type       text not null,
  rate            numeric(12, 2) not null,
  amount          numeric(12, 2) not null,
  -- reversed: the entry taken back.
  reverses_id     uuid,
  created_at      timestamptz not null default now(),
  created_by      uuid references auth.users (id) on delete set null,

  constraint commission_entries_tenant_id_id_key unique (tenant_id, id),
  -- Taken back at most once.
  constraint commission_entries_reverses_key unique (tenant_id, reverses_id),
  constraint commission_entries_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete restrict,
  constraint commission_entries_staff_fkey foreign key (tenant_id, staff_id)
    references public.staff (tenant_id, id) on delete restrict,
  constraint commission_entries_invoice_fkey foreign key (tenant_id, invoice_id)
    references public.invoices (tenant_id, id) on delete restrict,
  constraint commission_entries_invoice_item_fkey foreign key (tenant_id, invoice_item_id)
    references public.invoice_items (tenant_id, id) on delete restrict,
  constraint commission_entries_reverses_fkey foreign key (tenant_id, reverses_id)
    references public.commission_entries (tenant_id, id) on delete restrict,
  constraint commission_entries_rate_type_check check (rate_type in ('percent', 'amount')),
  constraint commission_entries_entry_check check (
    (entry = 'earned' and amount > 0 and base >= 0 and reverses_id is null)
    or (entry = 'reversed' and amount < 0 and base <= 0 and reverses_id is not null)
  )
);

create index commission_entries_branch_day_idx on public.commission_entries (tenant_id, branch_id, entry_date);
create index commission_entries_staff_day_idx on public.commission_entries (tenant_id, staff_id, entry_date);
create index commission_entries_invoice_idx on public.commission_entries (tenant_id, invoice_id);
create index commission_entries_invoice_item_idx on public.commission_entries (tenant_id, invoice_item_id);

comment on table public.commission_entries is
  'Commission earned and taken back, per invoice line (FR-SAL-04). Append-only; written when an invoice becomes, or stops being, paid.';

-- ── Access ─────────────────────────────────────────────────────────────────
alter table public.commission_rules enable row level security;
alter table public.commission_entries enable row level security;

revoke all on public.commission_rules, public.commission_entries from anon, authenticated;
grant select on public.commission_rules, public.commission_entries to authenticated;
grant select, insert, update, delete on public.commission_rules, public.commission_entries to service_role;

-- The caller's own staff profiles where they hold the permission, in any scope.
create or replace function app_private.own_staff_ids_with_permission(p_permission text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.id from public.staff s
  where s.tenant_user_id in (select app_private.current_user_membership_ids())
    and s.tenant_id in (select app_private.tenant_ids_with_permission(p_permission))
$$;

revoke all on function app_private.own_staff_ids_with_permission(text) from public;
grant execute on function app_private.own_staff_ids_with_permission(text) to authenticated;

-- Rules name other people's pay: not for scope own.
create policy commission_rules_select_permitted on public.commission_rules
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission_all('salon.commission.view')));

create policy commission_entries_select_permitted on public.commission_entries
  for select to authenticated
  using (
    tenant_id in (select app_private.tenant_ids_with_permission('salon.commission.view'))
    and (
      staff_id in (select app_private.own_staff_ids_with_permission('salon.commission.view'))
      or (tenant_id in (select app_private.tenant_ids_with_permission_all('salon.commission.view'))
          and branch_id in (select app_private.branch_ids_with_permission('salon.commission.view')))
    )
  );

-- ── The Salon module, without raising ──────────────────────────────────────
create or replace function app_private.has_salon_module(p_tenant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.tenant_entitlements te
                 where te.tenant_id = p_tenant_id and te.module_key = 'salon'
                   and (te.valid_until is null or te.valid_until > now()))
     and exists (select 1 from public.tenant_modules tm
                 where tm.tenant_id = p_tenant_id and tm.module_key = 'salon' and tm.is_enabled)
$$;

revoke all on function app_private.has_salon_module(uuid) from public;

-- As in 20270103090000, using it.
create or replace function app_private.require_salon_module(p_tenant_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.has_salon_module(p_tenant_id) then
    raise exception 'this needs the Salon Management module' using errcode = '22023';
  end if;
end;
$$;

-- ── Rules ──────────────────────────────────────────────────────────────────
-- A rate from json: { rate_type, rate }.
create or replace function app_private.commission_rate_problem(p_rate_type text, p_rate numeric)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_rate_type is null or p_rate_type not in ('percent', 'amount') then 'rate_type: choose percent or amount'
    when p_rate is null or p_rate < 0 then 'rate: enter 0 or more'
    when p_rate_type = 'percent' and p_rate > 100 then 'rate: use at most 100%'
    when p_rate > 100000 then 'rate: use at most 1,00,000'
  end
$$;

revoke all on function app_private.commission_rate_problem(text, numeric) from public;

-- p_data: { staff_id? (none: everyone), applies_to, category_id?, service_id?,
-- rate_type, rate }. Returns its id. A second rule for the same person and
-- thing: 23505.
create or replace function public.create_commission_rule(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_row     public.commission_rules;
  v_problem text;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'salon.commission.manage');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.require_salon_module(p_tenant_id);
  perform app_private.reject_unknown_keys(p_data, array[
    'staff_id', 'applies_to', 'category_id', 'service_id', 'rate_type', 'rate']);

  v_row.tenant_id := p_tenant_id;
  v_row.applies_to := p_data ->> 'applies_to';
  v_row.rate_type := p_data ->> 'rate_type';
  v_row.rate := app_private.json_money(p_data -> 'rate');
  v_problem := app_private.commission_rate_problem(v_row.rate_type, v_row.rate);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = '22023';
  end if;
  if v_row.applies_to is null
     or v_row.applies_to not in ('service', 'category', 'services', 'memberships', 'other') then
    raise exception 'applies_to: choose what it is for' using errcode = '22023';
  end if;

  if coalesce(p_data ->> 'staff_id', '') <> '' then
    select s.id into v_row.staff_id from public.staff s
    where s.tenant_id = p_tenant_id and s.id = app_private.json_uuid(p_data -> 'staff_id') and s.is_active;
    if not found then
      raise exception 'staff_id: choose an active staff member' using errcode = '22023';
    end if;
  end if;
  if v_row.applies_to = 'service' then
    select s.id into v_row.service_id from public.services s
    where s.tenant_id = p_tenant_id and s.id = app_private.json_uuid(p_data -> 'service_id') and s.deleted_at is null;
    if not found then
      raise exception 'service_id: choose a service of this business' using errcode = '22023';
    end if;
  elsif coalesce(p_data ->> 'service_id', '') <> '' then
    raise exception 'service_id: only a rule for one service names it' using errcode = '22023';
  end if;
  if v_row.applies_to = 'category' then
    select c.id into v_row.category_id from public.service_categories c
    where c.tenant_id = p_tenant_id and c.id = app_private.json_uuid(p_data -> 'category_id')
      and c.deleted_at is null;
    if not found then
      raise exception 'category_id: choose a category of this business' using errcode = '22023';
    end if;
  elsif coalesce(p_data ->> 'category_id', '') <> '' then
    raise exception 'category_id: only a rule for one category names it' using errcode = '22023';
  end if;
  if (select count(*) from public.commission_rules where tenant_id = p_tenant_id) >= 1000 then
    raise exception 'a business has at most 1000 commission rules' using errcode = '22023';
  end if;

  insert into public.commission_rules (tenant_id, staff_id, applies_to, category_id, service_id, rate_type, rate,
                                       created_by, updated_by)
  values (p_tenant_id, v_row.staff_id, v_row.applies_to, v_row.category_id, v_row.service_id, v_row.rate_type,
          v_row.rate, v_user, v_user)
  returning * into v_row;
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'commission_rule.created', 'commission_rule',
    v_row.id::text, jsonb_build_object('after', to_jsonb(v_row)));
  return v_row.id;
end;
$$;

-- p_changes: { rate_type?, rate? }. Who and what it is for don't change: remove
-- it and add another.
create or replace function public.update_commission_rule(p_rule_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_before  public.commission_rules;
  v_after   public.commission_rules;
  v_problem text;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_before from public.commission_rules where id = p_rule_id for update;
  if not found then
    raise exception 'commission rule not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_before.tenant_id, 'salon.commission.manage');
  perform app_private.require_active_tenant(v_before.tenant_id);
  perform app_private.require_salon_module(v_before.tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array['rate_type', 'rate']);

  v_after := v_before;
  if p_changes ? 'rate_type' then
    v_after.rate_type := p_changes ->> 'rate_type';
  end if;
  if p_changes ? 'rate' then
    v_after.rate := app_private.json_money(p_changes -> 'rate');
  end if;
  v_problem := app_private.commission_rate_problem(v_after.rate_type, v_after.rate);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = '22023';
  end if;
  if v_after is not distinct from v_before then
    return;
  end if;

  update public.commission_rules set rate_type = v_after.rate_type, rate = v_after.rate, updated_by = v_user
  where id = p_rule_id returning * into v_after;
  perform app_private.record_audit(v_before.tenant_id, 'user', v_user, 'commission_rule.updated', 'commission_rule',
    p_rule_id::text, jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
end;
$$;

-- For good: entries keep the rate they were earned at.
create or replace function public.delete_commission_rule(p_rule_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_row  public.commission_rules;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select * into v_row from public.commission_rules where id = p_rule_id for update;
  if not found then
    raise exception 'commission rule not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_row.tenant_id, 'salon.commission.manage');
  perform app_private.require_active_tenant(v_row.tenant_id);
  delete from public.commission_rules where id = p_rule_id;
  perform app_private.record_audit(v_row.tenant_id, 'user', v_user, 'commission_rule.deleted', 'commission_rule',
    p_rule_id::text, jsonb_build_object('before', to_jsonb(v_row)));
end;
$$;

-- ── Earning ────────────────────────────────────────────────────────────────
-- What one session a line used is worth: its share, by the services' prices
-- now, of what the membership was sold for (after discounts, before GST). null
-- when the line used none.
create or replace function app_private.membership_session_value(p_tenant_id uuid, p_invoice_item_id uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  with used as (
    select r.customer_membership_id, r.service_id, sale.taxable_value
    from public.membership_redemptions r
    join public.customer_memberships cm on cm.tenant_id = r.tenant_id and cm.id = r.customer_membership_id
    join public.invoice_items sale on sale.tenant_id = cm.tenant_id and sale.id = cm.invoice_item_id
    where r.tenant_id = p_tenant_id and r.invoice_item_id = p_invoice_item_id and r.entry = 'redeemed'
    limit 1
  ),
  parts as (
    select cs.service_id, cs.sessions, s.price, sum(cs.sessions * s.price) over () as all_prices,
           sum(cs.sessions) over () as all_sessions
    from used u
    join public.customer_membership_services cs
      on cs.tenant_id = p_tenant_id and cs.customer_membership_id = u.customer_membership_id
    join public.services s on s.tenant_id = cs.tenant_id and s.id = cs.service_id
  )
  select case when p.all_prices > 0 then u.taxable_value * p.price / p.all_prices
              else u.taxable_value / p.all_sessions end
  from used u join parts p on p.service_id = u.service_id
$$;

-- An invoice that is now paid: each line with someone on it earns by the rule
-- that fits it best.
create or replace function app_private.earn_commissions(p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.invoices;
begin
  select * into v_invoice from public.invoices where id = p_invoice_id;
  if not app_private.has_salon_module(v_invoice.tenant_id) then
    return;
  end if;

  insert into public.commission_entries (tenant_id, branch_id, staff_id, invoice_id, invoice_item_id, entry,
                                         entry_date, base, rate_type, rate, amount, created_by)
  select v_invoice.tenant_id, v_invoice.branch_id, e.staff_id, v_invoice.id, e.id, 'earned',
         app_private.business_today(v_invoice.tenant_id), e.base, e.rate_type, e.rate, e.amount, (select auth.uid())
  from (
    select it.id, it.position, it.staff_id, b.base, r.rate_type, r.rate,
           case r.rate_type when 'percent' then round(b.base * r.rate / 100, 2)
                            else round(r.rate * it.qty, 2) end as amount
    from public.invoice_items it
    left join public.services s on s.tenant_id = it.tenant_id and s.id = it.item_id
    cross join lateral (
      select round(coalesce(app_private.membership_session_value(it.tenant_id, it.id) * it.qty,
                            it.taxable_value), 2) as base
    ) b
    cross join lateral (
      select cr.rate_type, cr.rate
      from public.commission_rules cr
      where cr.tenant_id = it.tenant_id
        and (cr.staff_id is null or cr.staff_id = it.staff_id)
        and case it.item_type
              when 'service' then cr.applies_to = 'services'
                                  or (cr.applies_to = 'service' and cr.service_id = it.item_id)
                                  or (cr.applies_to = 'category' and cr.category_id = s.category_id)
              when 'membership' then cr.applies_to = 'memberships'
              else cr.applies_to = 'other'
            end
      order by cr.staff_id is null,
               case cr.applies_to when 'service' then 1 when 'category' then 2 else 3 end
      limit 1
    ) r
    where it.tenant_id = v_invoice.tenant_id and it.invoice_id = v_invoice.id and it.staff_id is not null
  ) e
  where e.amount > 0
  order by e.position;
end;
$$;

-- An invoice that is no longer paid: takes back what its lines earned, once.
create or replace function app_private.reverse_commissions(p_tenant_id uuid, p_invoice_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.commission_entries (tenant_id, branch_id, staff_id, invoice_id, invoice_item_id, entry,
                                         entry_date, base, rate_type, rate, amount, reverses_id, created_by)
  select c.tenant_id, c.branch_id, c.staff_id, c.invoice_id, c.invoice_item_id, 'reversed',
         app_private.business_today(c.tenant_id), -c.base, c.rate_type, c.rate, -c.amount, c.id, (select auth.uid())
  from public.commission_entries c
  where c.tenant_id = p_tenant_id and c.invoice_id = p_invoice_id and c.entry = 'earned'
    and not exists (select 1 from public.commission_entries b
                    where b.tenant_id = c.tenant_id and b.reverses_id = c.id)
$$;

create or replace function app_private.commissions_on_invoice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'paid' and old.status <> 'paid' then
    perform app_private.earn_commissions(new.id);
  elsif old.status = 'paid' and new.status <> 'paid' then
    perform app_private.reverse_commissions(new.tenant_id, new.id);
  end if;
  return null;
end;
$$;

create trigger commissions after update of status on public.invoices
  for each row execute function app_private.commissions_on_invoice();

revoke all on function app_private.membership_session_value(uuid, uuid) from public;
revoke all on function app_private.earn_commissions(uuid) from public;
revoke all on function app_private.reverse_commissions(uuid, uuid) from public;
revoke all on function app_private.commissions_on_invoice() from public;

-- As in 20270103090000, plus the end: a bill of 0 is paid as soon as it is
-- made, so the trigger never sees it become paid. create_invoice calls this
-- last, for every bill.
create or replace function app_private.apply_membership_lines(p_invoice_id uuid, p_meta jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_invoice public.invoices;
  v_line    jsonb;
  v_ord     bigint;
  v_item    public.invoice_items;
  v_plan    public.memberships;
  v_id      uuid;
  v_name    text;
  v_left    integer;
begin
  select * into v_invoice from public.invoices where id = p_invoice_id;
  for v_line, v_ord in
    select t.e, t.o from jsonb_array_elements(p_meta) with ordinality as t (e, o)
    where t.e ->> 'membership_id' is not null or t.e ->> 'customer_membership_id' is not null
    order by t.o
  loop
    select * into v_item from public.invoice_items where invoice_id = p_invoice_id and position = v_ord;

    if v_line ->> 'membership_id' is not null then
      select * into v_plan from public.memberships
      where tenant_id = v_invoice.tenant_id and id = (v_line ->> 'membership_id')::uuid;
      insert into public.customer_memberships (tenant_id, membership_id, customer_id, invoice_id, invoice_item_id,
                                               name, kind, credit, balance, starts_on, expires_on)
      values (v_invoice.tenant_id, v_plan.id, v_invoice.customer_id, v_invoice.id, v_item.id,
              v_plan.name, v_plan.kind, v_plan.credit, v_plan.credit, v_invoice.invoice_date,
              v_invoice.invoice_date + v_plan.validity_days)
      returning id into v_id;
      insert into public.customer_membership_services
        (tenant_id, customer_membership_id, service_id, position, sessions)
      select s.tenant_id, v_id, s.service_id, s.position, s.sessions
      from public.membership_services s
      where s.tenant_id = v_invoice.tenant_id and s.membership_id = v_plan.id;
      perform app_private.record_audit(v_invoice.tenant_id, 'user', v_user, 'membership.sold',
        'customer_membership', v_id::text, jsonb_build_object('membership_id', v_plan.id, 'name', v_plan.name,
          'customer_id', v_invoice.customer_id, 'invoice_id', v_invoice.id,
          'invoice_number', v_invoice.invoice_number));
    else
      v_id := (v_line ->> 'customer_membership_id')::uuid;
      update public.customer_membership_services
      set used = used + v_item.qty::integer
      where tenant_id = v_invoice.tenant_id and customer_membership_id = v_id and service_id = v_item.item_id
        and sessions - used >= v_item.qty;
      if not found then
        select cm.name, coalesce(cs.sessions - cs.used, 0) into v_name, v_left
        from public.customer_memberships cm
        left join public.customer_membership_services cs
          on cs.tenant_id = cm.tenant_id and cs.customer_membership_id = cm.id and cs.service_id = v_item.item_id
        where cm.id = v_id;
        raise exception 'line %: % has % left of this service', v_ord, v_name,
          case v_left when 0 then 'no sessions' when 1 then '1 session' else v_left || ' sessions' end
          using errcode = '22023';
      end if;
      insert into public.membership_redemptions (tenant_id, customer_membership_id, branch_id, entry, service_id,
                                                 sessions, invoice_id, invoice_item_id, created_by)
      values (v_invoice.tenant_id, v_id, v_invoice.branch_id, 'redeemed', v_item.item_id,
              v_item.qty::integer, v_invoice.id, v_item.id, v_user);
    end if;
  end loop;

  if v_invoice.status = 'paid' then
    perform app_private.earn_commissions(p_invoice_id);
  end if;
end;
$$;

-- ── The report ─────────────────────────────────────────────────────────────
-- What staff earned on the business's days p_from..p_to (at most 366), less
-- what was taken back on them:
-- { from, to,
--   rows: [{ staff_id, name, is_active, items, base, earned, reversed, amount }],  (most first)
--   totals: { items, base, earned, reversed, amount },
--   lines: [{ id, date, entry, staff_id, name, invoice_id, invoice_number, description, qty,
--             base, rate_type, rate, amount }] }                                   (newest first)
-- Branches and people the caller may see (scope own: themselves, at any
-- branch); p_branch_id and p_staff_id narrow to one. items: lines earned on
-- less those taken back. base, amount: net of what was taken back; reversed: as
-- a positive number. lines: the first p_limit (0-10000, none).
create or replace function public.report_commissions(
  p_tenant_id uuid, p_from date, p_to date, p_branch_id uuid default null, p_staff_id uuid default null,
  p_limit integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_all    boolean;
  v_result jsonb;
begin
  perform app_private.require_permission(p_tenant_id, 'salon.commission.view');
  if p_from is null or p_to is null then
    raise exception 'from, to: give both dates' using errcode = '22023';
  end if;
  if p_to < p_from then
    raise exception 'to: on or after from' using errcode = '22023';
  end if;
  if p_to - p_from + 1 > 366 then
    raise exception 'to: at most 366 days from from' using errcode = '22023';
  end if;
  v_all := p_tenant_id in (select app_private.tenant_ids_with_permission_all('salon.commission.view'));
  if v_all and p_branch_id is not null
     and p_branch_id not in (select app_private.branch_ids_with_permission('salon.commission.view')) then
    raise exception 'you may not see commissions for that branch' using errcode = '42501';
  end if;

  with e as (
    select c.*
    from public.commission_entries c
    where c.tenant_id = p_tenant_id and c.entry_date between p_from and p_to
      and (p_branch_id is null or c.branch_id = p_branch_id)
      and (p_staff_id is null or c.staff_id = p_staff_id)
      and (c.staff_id in (select app_private.own_staff_ids_with_permission('salon.commission.view'))
           or (v_all and c.branch_id in (select app_private.branch_ids_with_permission('salon.commission.view'))))
  ),
  per_staff as (
    select grouping(e.staff_id) = 1 as is_total, e.staff_id,
           coalesce(sum(case e.entry when 'earned' then 1 else -1 end), 0) as items,
           coalesce(sum(e.base), 0) as base,
           coalesce(sum(e.amount) filter (where e.entry = 'earned'), 0) as earned,
           coalesce(-sum(e.amount) filter (where e.entry = 'reversed'), 0) as reversed,
           coalesce(sum(e.amount), 0) as amount
    from e group by grouping sets ((e.staff_id), ())
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'staff_id', s.id, 'name', s.display_name, 'is_active', s.is_active, 'items', p.items,
               'base', p.base, 'earned', p.earned, 'reversed', p.reversed, 'amount', p.amount)
             order by p.amount desc, s.display_name, s.id)
      from per_staff p join public.staff s on s.tenant_id = p_tenant_id and s.id = p.staff_id
      where not p.is_total), '[]'),
    'totals', (
      select jsonb_build_object('items', p.items, 'base', p.base, 'earned', p.earned, 'reversed', p.reversed,
                                'amount', p.amount)
      from per_staff p where p.is_total),
    'lines', coalesce((
      select jsonb_agg(l.line order by l.o)
      from (
        select row_number() over (order by e.entry_date desc, e.created_at desc, it.position, e.id) as o,
               jsonb_build_object(
                 'id', e.id, 'date', e.entry_date, 'entry', e.entry, 'staff_id', e.staff_id, 'name', s.display_name,
                 'invoice_id', e.invoice_id, 'invoice_number', i.invoice_number, 'description', it.description,
                 'qty', it.qty, 'base', e.base, 'rate_type', e.rate_type, 'rate', e.rate, 'amount', e.amount) as line
        from e
        join public.staff s on s.tenant_id = p_tenant_id and s.id = e.staff_id
        join public.invoices i on i.tenant_id = p_tenant_id and i.id = e.invoice_id
        join public.invoice_items it on it.tenant_id = p_tenant_id and it.id = e.invoice_item_id
        order by 1
        limit least(greatest(coalesce(p_limit, 0), 0), 10000)
      ) l), '[]'))
  into v_result;
  return v_result;
end;
$$;

-- Audits a download: salon.commission.export.
create or replace function public.record_commission_export(
  p_tenant_id uuid, p_format text, p_from date, p_to date, p_rows integer, p_branch_id uuid default null,
  p_staff_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.require_permission(p_tenant_id, 'salon.commission.export');
  if p_format is null or p_format not in ('csv', 'xlsx') then
    raise exception 'format: csv or xlsx' using errcode = '22023';
  end if;
  perform app_private.record_audit(p_tenant_id, 'user', (select auth.uid()), 'report.exported', 'report',
    'commissions', jsonb_build_object('format', p_format, 'from', p_from, 'to', p_to, 'branch_id', p_branch_id,
                                      'staff_id', p_staff_id, 'rows', p_rows));
end;
$$;

revoke all on function public.create_commission_rule(uuid, jsonb) from public, anon;
revoke all on function public.update_commission_rule(uuid, jsonb) from public, anon;
revoke all on function public.delete_commission_rule(uuid) from public, anon;
revoke all on function public.report_commissions(uuid, date, date, uuid, uuid, integer) from public, anon;
revoke all on function public.record_commission_export(uuid, text, date, date, integer, uuid, uuid) from public, anon;
grant execute on function public.create_commission_rule(uuid, jsonb) to authenticated;
grant execute on function public.update_commission_rule(uuid, jsonb) to authenticated;
grant execute on function public.delete_commission_rule(uuid) to authenticated;
grant execute on function public.report_commissions(uuid, date, date, uuid, uuid, integer) to authenticated;
grant execute on function public.record_commission_export(uuid, text, date, date, integer, uuid, uuid) to authenticated;
