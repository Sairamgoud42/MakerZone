-- Task 2.10: tenant isolation on EVERY tenant table (§13.4 rule 9), generically.
-- Both tenants get rows in every tenant table; then real users scan every table
-- they may read. A new tenant table without seed rows here fails the coverage check.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(6);

-- ── Users: A owns T1, M1 is a member of T1, B owns T2, M2 is a member of T2, X has nothing ──
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000001001', 'a@example.com'),
  ('00000000-0000-0000-0000-000000001002', 'm1@example.com'),
  ('00000000-0000-0000-0000-000000001003', 'b@example.com'),
  ('00000000-0000-0000-0000-000000001004', 'm2@example.com'),
  ('00000000-0000-0000-0000-000000001005', 'x@example.com');

-- Fills every tenant table for one tenant (what provisioning + normal use would create).
create function pg_temp.seed_tenant(p_tenant uuid, p_slug text, p_owner uuid, p_member uuid)
returns void language plpgsql as $$
declare
  v_branch  uuid := gen_random_uuid();
  v_owner_m uuid := gen_random_uuid();
  v_member  uuid := gen_random_uuid();
  v_role    uuid := gen_random_uuid();
  v_sub     uuid := gen_random_uuid();
begin
  insert into public.tenants (id, slug, legal_name, display_name, business_type, owner_user_id)
  values (p_tenant, p_slug, p_slug, p_slug, 'salon', p_owner);
  insert into public.tenant_settings (tenant_id) values (p_tenant);
  insert into public.tenant_branding (tenant_id) values (p_tenant);
  insert into public.onboarding_progress (tenant_id) values (p_tenant);
  insert into public.tenant_branches (id, tenant_id, name, code, is_default) values (v_branch, p_tenant, 'Main', 'MAIN', true);

  insert into public.tenant_users (id, tenant_id, user_id, is_owner, all_branches, joined_at) values
    (v_owner_m, p_tenant, p_owner, true, true, now()),
    (v_member, p_tenant, p_member, false, false, now());
  insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values (p_tenant, v_member, v_branch);

  insert into public.roles (id, tenant_id, key, name, is_system, is_locked, template_key)
  values (v_role, p_tenant, 'owner', 'Owner', true, true, 'owner');
  insert into public.role_permissions (tenant_id, role_id, permission_key, scope)
  select p_tenant, v_role, permission_key, scope from platform.role_template_permissions where role_template_key = 'owner';
  insert into public.user_roles (tenant_id, tenant_user_id, role_id) values (p_tenant, v_owner_m, v_role);

  insert into public.subscriptions (id, tenant_id, plan_id, status, trial_ends_at, current_period_end)
  select v_sub, p_tenant, id, 'trialing', now() + interval '14 days', now() + interval '14 days'
  from platform.plans where key = 'starter';
  insert into public.subscription_items (tenant_id, subscription_id, item_type, ref_key) values (p_tenant, v_sub, 'module', 'crm');
  insert into public.tenant_limit_overrides (tenant_id, metric_key, hard_limit, reason) values (p_tenant, 'users', 5, 'test');
  perform app_private.recompute_entitlements(p_tenant);
  insert into public.usage_counters (tenant_id, metric_key, period, used) values (p_tenant, 'users', 'all', 2);
  -- Usage alerts (9.7).
  insert into public.usage_alerts (tenant_id, metric_key, level, period, used, threshold)
  values (p_tenant, 'customers', 'warning', 'all', 800, 800);

  insert into public.invitations (tenant_id, email, token_hash) values (p_tenant, 'new@' || p_slug || '.example', md5(p_slug) || md5(p_slug));
  insert into public.tenant_domains (tenant_id, hostname, type, status, verified_at, is_primary)
  values (p_tenant, p_slug || '.makerzone.app', 'subdomain', 'active', now(), true);
  -- Files are read per record type (6.11): branding images by every member.
  insert into public.files (tenant_id, bucket, path, mime, size_bytes, uploaded_by, entity_type, entity_id)
  values (p_tenant, 'tenant-files', p_tenant::text || '/branding/logo/a.png', 'image/png', 1, p_owner,
          'tenant_branding', p_tenant);
  insert into public.document_sequences (tenant_id, branch_id, doc_type, financial_year) values (p_tenant, v_branch, 'invoice', '2026-27');
  insert into public.outbox_events (tenant_id, event_type) values (p_tenant, 'tenant.seeded');
  insert into public.idempotency_keys (tenant_id, key, resource, request_hash)
  values (p_tenant, 'seed-' || p_slug, 'POST /seed', md5(p_slug) || md5(p_slug));
  -- Notifications (3.9): the owner row above queued tenant.welcome (notifications + logs).
  insert into public.notification_templates (tenant_id, event_key, channel, subject, body)
  values (p_tenant, 'tenant.welcome', 'email', 'Hi', 'Hello');
  insert into public.in_app_notifications (tenant_id, user_id, title, body)
  values (p_tenant, p_owner, 'Hi', 'Hello');
  -- Customers (6.1).
  insert into public.customers (tenant_id, full_name) values (p_tenant, 'Customer of ' || p_slug);
  -- Imports (6.12).
  insert into public.import_jobs (tenant_id, entity, rows_total) values (p_tenant, 'customers', 0);
  -- Staff (6.2).
  insert into public.staff (id, tenant_id, display_name) values (p_tenant, p_tenant, 'Staff of ' || p_slug);
  insert into public.staff_branches (tenant_id, staff_id, branch_id) values (p_tenant, p_tenant, v_branch);
  -- Invoices (6.6).
  insert into public.invoices (id, tenant_id, branch_id, invoice_number, financial_year, invoice_date,
                               doc_type, currency, tax_rounding, subtotal, grand_total)
  values (p_tenant, p_tenant, v_branch, 'INV-1', '2026-27', current_date, 'bill_of_supply', 'INR', 'line', 100, 100);
  insert into public.invoice_items (tenant_id, invoice_id, position, item_type, description, qty, unit_price,
                                    gross, taxable_value, price_includes_tax, line_total)
  values (p_tenant, p_tenant, 1, 'custom', 'Item', 1, 100, 100, 100, false, 100);
  -- Payments (6.7).
  insert into public.payments (tenant_id, branch_id, invoice_id, batch_id, method, amount, received_on)
  values (p_tenant, v_branch, p_tenant, gen_random_uuid(), 'cash', 10, current_date);
  -- Document numbering (6.5).
  insert into public.document_series (tenant_id, branch_id, doc_type, prefix)
  values (p_tenant, v_branch, 'invoice', 'INV/');
  -- Tax rates (6.4).
  insert into public.tax_rates (tenant_id, name, rate) values (p_tenant, 'GST 18%', 18);
  -- Services catalogue (6.3).
  insert into public.service_categories (id, tenant_id, name) values (p_tenant, p_tenant, 'Hair');
  insert into public.services (id, tenant_id, category_id, name, duration_min, price)
  values (p_tenant, p_tenant, p_tenant, 'Haircut', 30, 300);
  insert into public.service_branches (tenant_id, service_id, branch_id, is_offered)
  values (p_tenant, p_tenant, v_branch, false);
  -- Staff ↔ services (7.1).
  insert into public.staff_services (tenant_id, staff_id, service_id) values (p_tenant, p_tenant, p_tenant);
  -- Working hours, breaks, leave and holidays (7.2).
  insert into public.staff_availability (tenant_id, staff_id, branch_id, weekday, start_time, end_time)
  values (p_tenant, p_tenant, v_branch, 1, '09:00', '17:00');
  insert into public.staff_breaks (tenant_id, staff_id, break_type, weekday, start_time, end_time)
  values (p_tenant, p_tenant, 'recurring', 1, '13:00', '14:00');
  insert into public.staff_leaves (tenant_id, staff_id, start_at, end_at, leave_type)
  values (p_tenant, p_tenant, '2026-12-24 00:00', '2026-12-25 00:00', 'casual');
  insert into public.holidays (tenant_id, holiday_date, name) values (p_tenant, '2027-01-26', 'Republic Day');
  -- Rooms and equipment (7.3).
  insert into public.resources (id, tenant_id, branch_id, name, resource_type)
  values (p_tenant, p_tenant, v_branch, 'Room 1', 'room');
  insert into public.service_resources (tenant_id, service_id, resource_id) values (p_tenant, p_tenant, p_tenant);
  -- Booking rules (7.4).
  insert into public.booking_policies (tenant_id, version, min_advance_min, max_advance_days, cancel_cutoff_hours,
                                       reschedule_cutoff_hours, max_reschedules, slot_interval_min)
  values (p_tenant, 1, 60, 60, 24, 24, 2, 15);
  -- Appointments (7.6).
  insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at)
  select p_tenant, p_tenant, v_branch, c.id, p_tenant, '2027-01-04 04:30+00', '2027-01-04 05:00+00'
  from public.customers c where c.tenant_id = p_tenant limit 1;
  insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id, start_at,
                                           end_at, price)
  values (p_tenant, p_tenant, 1, p_tenant, p_tenant, '2027-01-04 04:30+00', '2027-01-04 05:00+00', 300);
  -- Reminders (7.10).
  insert into public.appointment_reminders (tenant_id, appointment_id, hours_before, send_at)
  values (p_tenant, p_tenant, 24, '2027-01-03 04:30+00');
  -- Notes and tags (8.1).
  insert into public.customer_notes (tenant_id, customer_id, body)
  select p_tenant, c.id, 'Prefers mornings' from public.customers c where c.tenant_id = p_tenant limit 1;
  insert into public.tags (id, tenant_id, name) values (p_tenant, p_tenant, 'Regular');
  insert into public.customer_tags (tenant_id, customer_id, tag_id)
  select p_tenant, c.id, p_tenant from public.customers c where c.tenant_id = p_tenant limit 1;
  -- Subscription checkout and payments (9.2).
  insert into public.subscription_changes (id, tenant_id, plan_id, billing_cycle, lines, subtotal, tax_rate,
                                           tax_amount, total)
  select p_tenant, p_tenant, id, 'monthly', '[]', 499, 18, 89.82, 588.82 from platform.plans where key = 'starter';
  insert into public.subscription_payments (tenant_id, subscription_id, change_id, provider, provider_payment_id,
                                            amount, currency, paid_at)
  values (p_tenant, v_sub, p_tenant, 'razorpay', 'pay_' || p_slug, 588.82, 'INR', now());
  -- Upgrade credits refunded (9.4).
  insert into public.subscription_refunds (tenant_id, payment_id, change_id, amount, currency, provider)
  select p_tenant, sp.id, p_tenant, 100, 'INR', 'razorpay'
  from public.subscription_payments sp where sp.tenant_id = p_tenant;
  -- GST invoices for them (9.5).
  insert into public.subscription_invoices (tenant_id, kind, number, financial_year, sequence, issue_date,
                                            payment_id, seller, buyer, place_of_supply, supply, sac_code, lines,
                                            currency, subtotal, tax_rate, cgst, sgst, tax_total, total)
  select p_tenant, 'invoice', 'MZ/26-27/0000' || n.seq, '2026-27', n.seq, current_date, sp.id, '{}', '{}', '29',
         'intra', '998315', '[{"description": "Starter plan, monthly subscription", "amount": 499}]', 'INR',
         499, 18, 44.91, 44.91, 89.82, 588.82
  from public.subscription_payments sp
  cross join (select case p_slug when 'iso-one' then 1 else 2 end as seq) n
  where sp.tenant_id = p_tenant;
  -- Channels, preferences and consent (10.2): the member's own, and a customer's.
  insert into public.tenant_notification_channels (tenant_id, channel, is_enabled) values (p_tenant, 'sms', true);
  insert into public.notification_preferences (tenant_id, user_id, event_key, channel, enabled, source)
  values (p_tenant, p_member, 'booking.online', 'in_app', false, 'self');
  insert into public.notification_preferences (tenant_id, customer_id, channel, enabled, source)
  select p_tenant, c.id, 'whatsapp', true, 'staff' from public.customers c where c.tenant_id = p_tenant limit 1;
  -- SMS credits added by MakerZone (10.5).
  insert into public.messaging_credits (tenant_id, channel, balance) values (p_tenant, 'sms', 10);
  insert into public.messaging_credit_entries (tenant_id, channel, kind, amount, balance_after, reason)
  values (p_tenant, 'sms', 'granted', 10, 10, 'Seed top-up');
  -- The business's Razorpay account, and a deposit paid for the appointment (10.6).
  insert into public.tenant_payment_accounts (tenant_id, key_id, key_secret_id)
  values (p_tenant, 'rzp_test_' || replace(p_slug, '-', ''), gen_random_uuid());
  insert into public.appointment_deposits (tenant_id, appointment_id, amount, status, order_id, payment_id,
                                           expires_at, paid_at, contact_name)
  values (p_tenant, p_tenant, 100, 'paid', 'order_' || p_slug, 'pay_dep_' || p_slug, '2027-01-03 05:00+00',
          '2027-01-03 04:50+00', 'Seed');
  -- Packages (11.1).
  insert into public.packages (id, tenant_id, name, price) values (p_tenant, p_tenant, 'Glow', 500);
  insert into public.package_items (tenant_id, package_id, service_id, position, qty)
  values (p_tenant, p_tenant, p_tenant, 1, 2);
  -- Memberships (11.2): one on sale; one sold, with a session used.
  insert into public.memberships (id, tenant_id, name, kind, price, validity_days)
  values (p_tenant, p_tenant, 'Ten', 'sessions', 500, 30);
  insert into public.membership_services (tenant_id, membership_id, service_id, position, sessions)
  values (p_tenant, p_tenant, p_tenant, 1, 10);
  insert into public.customer_memberships (id, tenant_id, membership_id, customer_id, invoice_id, invoice_item_id,
                                           name, kind, starts_on, expires_on)
  select p_tenant, p_tenant, p_tenant, c.id, it.invoice_id, it.id, 'Ten', 'sessions', '2027-01-01', '2027-01-31'
  from (select id from public.customers where tenant_id = p_tenant limit 1) c
  cross join (select id, invoice_id from public.invoice_items where tenant_id = p_tenant limit 1) it;
  insert into public.customer_membership_services (tenant_id, customer_membership_id, service_id, position, sessions,
                                                   used)
  values (p_tenant, p_tenant, p_tenant, 1, 10, 1);
  insert into public.membership_redemptions (tenant_id, customer_membership_id, branch_id, entry, service_id, sessions,
                                             invoice_id, invoice_item_id)
  select p_tenant, p_tenant, i.branch_id, 'redeemed', p_tenant, 1, i.id, cm.invoice_item_id
  from public.customer_memberships cm join public.invoices i on i.id = cm.invoice_id where cm.id = p_tenant;
  -- Commissions (11.3): a rule, and what it earned.
  insert into public.commission_rules (tenant_id, applies_to, rate_type, rate) values (p_tenant, 'services', 'percent', 10);
  insert into public.commission_entries (tenant_id, branch_id, staff_id, invoice_id, invoice_item_id, entry, entry_date,
                                         base, rate_type, rate, amount)
  select p_tenant, v_branch, p_tenant, it.invoice_id, it.id, 'earned', '2027-01-04', 100, 'percent', 10, 10
  from public.invoice_items it where it.tenant_id = p_tenant limit 1;
  -- Clinic (11.4): a kind of consultation, a patient and the counter.
  insert into public.consultation_types (tenant_id, service_id, kind) values (p_tenant, p_tenant, 'new');
  insert into public.clinic_patients (tenant_id, customer_id, patient_number)
  select p_tenant, c.id, 'P-00001' from public.customers c where c.tenant_id = p_tenant limit 1;
  insert into public.clinic_patient_counters (tenant_id, last_number) values (p_tenant, 1);
  -- Customer groups and follow-ups (11.5).
  insert into public.customer_groups (id, tenant_id, name) values (p_tenant, p_tenant, 'Brides');
  insert into public.customer_group_members (tenant_id, group_id, customer_id)
  select p_tenant, p_tenant, c.id from public.customers c where c.tenant_id = p_tenant limit 1;
  insert into public.follow_ups (tenant_id, customer_id, assigned_to, due_at, note)
  select p_tenant, c.id, (select id from public.tenant_users where tenant_id = p_tenant limit 1), '2027-01-10', 'Call'
  from public.customers c where c.tenant_id = p_tenant limit 1;
  -- Product catalogue (13.1): a category, a subcategory, a product and its variant.
  insert into public.product_categories (id, tenant_id, name) values (p_tenant, p_tenant, 'Hair care');
  insert into public.product_categories (tenant_id, parent_id, name) values (p_tenant, p_tenant, 'Shampoo');
  insert into public.products (id, tenant_id, category_id, name, hsn_code) values (p_tenant, p_tenant, p_tenant, 'Argan shampoo', '3305');
  insert into public.product_variants (id, tenant_id, product_id, sku, selling_price) values (p_tenant, p_tenant, p_tenant, 'ARG-250', 450);
  -- Warehouses and the stock ledger (13.2): a warehouse, its opening stock and the balance.
  insert into public.warehouses (id, tenant_id, branch_id, name, code, is_default) values (p_tenant, p_tenant, v_branch, 'Main store', 'MAIN', true);
  insert into public.stock_balances (tenant_id, variant_id, warehouse_id, qty_on_hand, avg_cost) values (p_tenant, p_tenant, p_tenant, 12, 300);
  insert into public.inventory_transactions (tenant_id, variant_id, warehouse_id, txn_type, qty_in, unit_cost, balance_after)
  values (p_tenant, p_tenant, p_tenant, 'opening', 12, 300, 12);
  -- Suppliers (13.4).
  insert into public.suppliers (id, tenant_id, code, name, gstin, state_code)
  values (p_tenant, p_tenant, 'SUP-1', 'Kerala Oils', '32ABCDE1234F1Z5', '32');
  -- Purchase orders (13.5): a draft with one line.
  insert into public.purchase_orders (id, tenant_id, branch_id, warehouse_id, supplier_id, po_number, financial_year,
    order_date, subtotal, total)
  values (p_tenant, p_tenant, v_branch, p_tenant, p_tenant, 'PO/26-27/0001', '2026-27', date '2027-01-01', 2500, 2500);
  insert into public.purchase_order_items (tenant_id, purchase_order_id, variant_id, sort, quantity, unit_cost, amount, total)
  values (p_tenant, p_tenant, p_tenant, 0, 10, 250, 2500, 2500);
  -- Goods receipts (13.6): a direct receipt with one line.
  insert into public.goods_receipts (id, tenant_id, branch_id, warehouse_id, supplier_id, grn_number, financial_year,
    received_date, subtotal)
  values (p_tenant, p_tenant, v_branch, p_tenant, p_tenant, 'GRN/26-27/0001', '2026-27', date '2027-01-02', 500);
  insert into public.goods_receipt_items (tenant_id, goods_receipt_id, variant_id, sort, quantity, unit_cost, amount)
  values (p_tenant, p_tenant, p_tenant, 0, 2, 250, 500);
end;
$$;

do $$ begin
  perform pg_temp.seed_tenant('00000000-0000-0000-0000-00000000aa01', 'iso-one',
    '00000000-0000-0000-0000-000000001001', '00000000-0000-0000-0000-000000001002');
  perform pg_temp.seed_tenant('00000000-0000-0000-0000-00000000aa02', 'iso-two',
    '00000000-0000-0000-0000-000000001003', '00000000-0000-0000-0000-000000001004');
end $$;

-- Every public table with tenant_id that authenticated may read (table or column grant).
create temp table iso_tables as
select c.relname::text as name
from pg_class c
join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
  and has_column_privilege('authenticated', c.oid, a.attnum, 'select');

create temp table iso_results (who text, name text, t1 bigint, t2 bigint);
grant select on iso_tables to authenticated;
grant insert, select on iso_results to authenticated;

-- Counts, per table, the rows of T1 and T2 the current role can see.
create function pg_temp.scan(p_who text) returns void language plpgsql as $$
declare
  r record;
  v_t1 bigint;
  v_t2 bigint;
begin
  for r in select name from iso_tables loop
    execute format(
      'select count(tenant_id) filter (where tenant_id = %L), count(tenant_id) filter (where tenant_id = %L) from public.%I',
      '00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-00000000aa02', r.name)
      into v_t1, v_t2;
    insert into iso_results values (p_who, r.name, v_t1, v_t2);
  end loop;
end;
$$;
grant execute on function pg_temp.scan(text) to authenticated;

-- Coverage: as postgres every readable tenant table must hold rows of both tenants.
do $$ begin perform pg_temp.scan('postgres'); end $$;
select is(
  array(select name from iso_results where who = 'postgres' and (t1 = 0 or t2 = 0) order by 1),
  array[]::text[],
  'every readable tenant table has rows for both tenants (add a fixture for new tables)'
);

-- ── A (owner of T1, every Owner permission) ────────────────────────────────
do $$ begin
  perform set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-000000001001", "role": "authenticated"}', true);
  perform set_config('role', 'authenticated', true);
  perform pg_temp.scan('owner_t1');
end $$;
reset role;

select is(
  array(select name from iso_results where who = 'owner_t1' and t2 > 0 order by 1),
  array[]::text[],
  'the owner of T1 sees no T2 rows in any tenant table'
);
select is(
  array(select name from iso_results where who = 'owner_t1' and t1 = 0 order by 1),
  array[]::text[],
  'the owner of T1 sees T1 rows in every tenant table (policies are not simply empty)'
);

-- ── X (no membership) ──────────────────────────────────────────────────────
do $$ begin
  perform set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-000000001005", "role": "authenticated"}', true);
  perform set_config('role', 'authenticated', true);
  perform pg_temp.scan('outsider');
end $$;
reset role;

select is(
  array(select name from iso_results where who = 'outsider' and (t1 > 0 or t2 > 0) order by 1),
  array[]::text[],
  'a user without membership sees no rows in any tenant table'
);

-- ── tenants (keyed by id, not tenant_id) and anon ──────────────────────────
do $$
declare v_ids uuid[];
begin
  perform set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-000000001001", "role": "authenticated"}', true);
  perform set_config('role', 'authenticated', true);
  select array_agg(id) into v_ids from public.tenants;
  insert into iso_results values ('owner_t1', 'tenants', coalesce(array_length(v_ids, 1), 0),
    case when '00000000-0000-0000-0000-00000000aa02' = any (coalesce(v_ids, '{}')) then 1 else 0 end);
end $$;
reset role;
select is(
  (select t1::text || '/' || t2::text from iso_results where who = 'owner_t1' and name = 'tenants'),
  '1/0', 'the owner of T1 sees exactly one tenant row, not T2'
);

select is(
  array(
    select c.relname::text
    from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
      and (has_table_privilege('anon', c.oid, 'select')
           or exists (select 1 from pg_attribute a
                      where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                        and has_column_privilege('anon', c.oid, a.attnum, 'select')))
    order by 1
  ),
  array[]::text[],
  'anon can read no public table, not even single columns'
);

select * from finish();
rollback;
