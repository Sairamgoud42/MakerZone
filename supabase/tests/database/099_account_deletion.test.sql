-- Task 12.7: account deletion (migration 20270118090000).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(71);

-- A and C own T1 · M is a member of T1 · B owns T2 · N is a member of T2 ·
-- P is a Super Admin.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000009901', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000009902', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000009903', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000009904', 'n@example.com', now()),
  ('00000000-0000-0000-0000-000000009905', 'c@example.com', now()),
  ('00000000-0000-0000-0000-000000009906', 'p@example.com', now());
insert into platform.platform_admins (user_id, role) values ('00000000-0000-0000-0000-000000009906', 'super_admin');

create function pg_temp.login(p_user uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;
create function pg_temp.as_a() returns void language sql as $$
  select pg_temp.login('00000000-0000-0000-0000-000000009901')
$$;
create function pg_temp.as_c() returns void language sql as $$
  select pg_temp.login('00000000-0000-0000-0000-000000009905')
$$;
create function pg_temp.as_m() returns void language sql as $$
  select pg_temp.login('00000000-0000-0000-0000-000000009902')
$$;
create function pg_temp.as_admin() returns void language sql as $$
  select pg_temp.login('00000000-0000-0000-0000-000000009906', 'aal2')
$$;
grant execute on function pg_temp.as_a() to authenticated;
grant execute on function pg_temp.as_c() to authenticated;
grant execute on function pg_temp.as_m() to authenticated;
grant execute on function pg_temp.as_admin() to authenticated;
create function pg_temp.t1() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000000ab01'::uuid $$;
create function pg_temp.t2() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000000ab02'::uuid $$;
grant execute on function pg_temp.t1() to authenticated;
grant execute on function pg_temp.t2() to authenticated;
-- T1's deletion: the open one, or else one cancelled (all are asked for at
-- the same now()).
create function pg_temp.deletion() returns public.data_requests language sql stable as $$
  select * from public.data_requests where tenant_id = pg_temp.t1() and type = 'deletion'
  order by status = 'cancelled' limit 1
$$;
create function pg_temp.notified(p_event text) returns integer language sql stable as $$
  select count(*)::int from public.notifications where tenant_id = pg_temp.t1() and event_key = p_event
$$;
-- Rows per table of the business (every table it has rows in).
create function pg_temp.counts(p_tenant uuid) returns jsonb language plpgsql stable as $$
declare
  v_table  text;
  v_n      bigint;
  v_counts jsonb := '{}';
begin
  for v_table in select table_name from app_private.data_export_tables order by 1 loop
    execute format('select count(*) from public.%I where tenant_id = $1', v_table) into v_n using p_tenant;
    if v_n > 0 then
      v_counts := v_counts || jsonb_build_object(v_table, v_n);
    end if;
  end loop;
  return v_counts;
end;
$$;
-- Erases as the job does, p_limit rows a call, until the stage changes.
create function pg_temp.erase(p_limit integer) returns text language plpgsql as $$
declare
  v_stage text;
  v_calls integer := 0;
begin
  loop
    v_calls := v_calls + 1;
    if v_calls > 1000 then
      raise exception 'erase did not finish';
    end if;
    v_stage := public.erase_account_data((pg_temp.deletion()).id, p_limit) ->> 'stage';
    exit when v_stage <> 'erase';
  end loop;
  return v_stage;
end;
$$;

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
  cross join (select case p_slug when 'gone-one' then 1 else 2 end as seq) n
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

-- What 010 doesn't seed (tables members can't read), and details to anonymise.
create function pg_temp.seed_more(p_tenant uuid, p_slug text, p_owner uuid) returns void language plpgsql as $$
declare
  v_customer uuid := (select id from public.customers where tenant_id = p_tenant limit 1);
  v_branch   uuid := (select id from public.tenant_branches where tenant_id = p_tenant and is_default);
  v_sub      uuid := (select id from public.subscriptions where tenant_id = p_tenant);
  v_ticket   uuid := gen_random_uuid();
begin
  insert into public.support_tickets (id, tenant_id, category, subject, sla_due_at)
  values (v_ticket, p_tenant, 'technical', 'Printer', now() + interval '1 day');
  insert into public.support_ticket_messages (tenant_id, ticket_id, author_type, body, is_internal)
  values (p_tenant, v_ticket, 'member', 'It jams', false);
  insert into public.support_ticket_events (tenant_id, ticket_id, actor_type, event)
  values (p_tenant, v_ticket, 'member', 'created');
  insert into public.support_ticket_attachments (tenant_id, ticket_id, author_type, path, original_name, mime,
                                                 size_bytes, is_internal)
  values (p_tenant, v_ticket, 'member', p_tenant || '/support/a.png', 'a.png', 'image/png', 10, false);
  insert into public.customer_contacts (tenant_id, customer_id, channel) values (p_tenant, v_customer, 'call');
  insert into public.feedback_settings (tenant_id, is_enabled, delay_hours) values (p_tenant, true, 0);
  insert into public.appointment_feedback (tenant_id, customer_id, appointment_id, token_hash, requested_at, expires_at)
  values (p_tenant, v_customer, p_tenant, md5('f' || p_slug) || md5('f' || p_slug), now(), now() + interval '7 days');
  insert into public.customer_reminder_settings (tenant_id, birthday_enabled) values (p_tenant, true);
  -- Consent (12.8): the unsubscribe link of a marketing message.
  insert into public.customer_consent_links (tenant_id, customer_id, token_hash, expires_at)
  values (p_tenant, v_customer, md5('u' || p_slug), now() + interval '400 days');
  insert into public.customer_login_codes (tenant_id, phone_e164, customer_id, channel, code_hash, expires_at)
  values (p_tenant, '+919800000001', v_customer, 'sms', 'x', now() + interval '5 minutes');
  insert into public.customer_sessions (tenant_id, customer_id, token_hash, expires_at)
  values (p_tenant, v_customer, md5('s' || p_slug) || md5('s' || p_slug), now() + interval '1 day');
  insert into public.discount_approval_codes (tenant_id, branch_id, code_hash, max_percent, created_by, expires_at)
  values (p_tenant, v_branch, md5('d' || p_slug), 20, p_owner, now() + interval '1 hour');

  -- An export being prepared, the files stored, a custom domain, a flag,
  -- sign-ins and audit.
  insert into public.data_requests (tenant_id, type, status, requested_by) values (p_tenant, 'export', 'requested', p_owner);
  insert into storage.objects (bucket_id, name) values
    ('tenant-files', p_tenant || '/branding/logo/a.png'), ('tenant-files', p_tenant || '/support/a.png'),
    ('data-exports', p_tenant || '/x/part-1.zip');
  insert into public.tenant_domains (tenant_id, hostname, type, status, verification_token, verified_at)
  values (p_tenant, 'www.' || p_slug || '.example', 'custom', 'verified', 'tok', now());
  insert into platform.feature_flag_rules (flag_key, scope, enabled, tenant_id)
  values ('deletion.test', 'tenant', true, p_tenant);
  insert into audit.auth_events (tenant_id, user_id, event) values (p_tenant, p_owner, 'login');
  perform app_private.record_audit(p_tenant, 'user', p_owner, 'test.seeded', 'tenant', p_tenant::text);

  -- The finance records kept: a walk-in's bill and a registered business's,
  -- a line for a service someone did, a payment from a membership.
  update public.invoices
     set customer_id = v_customer, notes = 'Likes tea', patient_number = 'P-00001', created_by = p_owner,
         bill_to = '{"name": "Priya", "phone": "9876543210", "email": "p@example.com"}'
   where tenant_id = p_tenant;
  insert into public.invoices (tenant_id, branch_id, customer_id, invoice_number, financial_year, invoice_date,
                               doc_type, currency, tax_rounding, subtotal, grand_total, buyer_gstin, bill_to)
  values (p_tenant, v_branch, v_customer, 'INV-2', '2026-27', current_date, 'bill_of_supply', 'INR', 'line', 100, 100,
          '29ABCDE1234F1Z5', '{"name": "Acme Traders", "phone": "9876543210"}');
  update public.invoice_items
     set item_type = 'service', item_id = p_tenant, staff_id = p_tenant,
         tax_rate_id = (select id from public.tax_rates where tenant_id = p_tenant limit 1)
   where tenant_id = p_tenant;
  insert into public.payments (tenant_id, branch_id, invoice_id, batch_id, method, amount, received_on, customer_id,
                               customer_membership_id, notes, received_by)
  values (p_tenant, v_branch, p_tenant, gen_random_uuid(), 'membership', 5, current_date, v_customer, p_tenant,
          'From the card', p_owner);
  update public.tenant_branches set phone = '9876543210', email = 'main@example.com' where id = v_branch;
  update public.tenants set email = 'hello@example.com', phone = '9876500000', pan = 'ABCDE1234F' where id = p_tenant;
  -- Paid through Razorpay; the owner changed it.
  update public.subscriptions
     set provider = 'razorpay', provider_subscription_id = 'sub_' || replace(p_slug, '-', ''), status = 'active',
         current_period_end = now() + interval '20 days', created_by = p_owner
   where id = v_sub;
  insert into public.subscription_events (tenant_id, subscription_id, event_type, payload, actor_id)
  values (p_tenant, v_sub, 'plan.changed', '{}', p_owner);
end;
$$;

insert into platform.feature_flags (key, description) values ('deletion.test', 'A flag for the tests');
do $$ begin
  perform pg_temp.seed_tenant(pg_temp.t1(), 'gone-one', '00000000-0000-0000-0000-000000009901',
    '00000000-0000-0000-0000-000000009902');
  perform pg_temp.seed_tenant(pg_temp.t2(), 'stays-two', '00000000-0000-0000-0000-000000009903',
    '00000000-0000-0000-0000-000000009904');
  perform pg_temp.seed_more(pg_temp.t1(), 'gone-one', '00000000-0000-0000-0000-000000009901');
  perform pg_temp.seed_more(pg_temp.t2(), 'stays-two', '00000000-0000-0000-0000-000000009903');
end $$;
-- C owns T1 too.
insert into public.tenant_users (tenant_id, user_id, is_owner, all_branches, joined_at)
values (pg_temp.t1(), '00000000-0000-0000-0000-000000009905', true, true, now());
update public.profiles set full_name = 'Asha Owner' where user_id = '00000000-0000-0000-0000-000000009901';
update public.profiles set full_name = 'Chitra Owner' where user_id = '00000000-0000-0000-0000-000000009905';
create temp table t2_before as select pg_temp.counts(pg_temp.t2()) as counts;

-- ── The design ─────────────────────────────────────────────────────────────
select is(
  array(select t.table_name from app_private.data_export_tables t
        where not (pg_temp.counts(pg_temp.t1()) ? t.table_name) order by 1),
  array[]::text[],
  'the fixture has rows in every table of the business (seed new tables in pg_temp.seed_more)');
select is(
  array(select c.conrelid::regclass::text || ' (' || c.conname || ')'
        from pg_constraint c
        join app_private.data_export_tables k on k.kept_after_deletion and to_regclass('public.' || k.table_name) = c.conrelid
        join app_private.data_export_tables e on not e.kept_after_deletion and to_regclass('public.' || e.table_name) = c.confrelid
        where c.contype = 'f' and exists (
          select 1 from pg_attribute a
          where a.attrelid = c.conrelid and a.attnum = any (c.conkey) and a.attname <> 'tenant_id' and a.attnotnull)
        order by 1),
  array[]::text[],
  'the records kept never need a row that is deleted');
select is(cardinality(app_private.account_deletion_order(false)) + cardinality(app_private.account_deletion_order(true)),
  (select count(*)::int from app_private.data_export_tables), 'every table has its place in the order');
select ok(array_position(app_private.account_deletion_order(false), 'user_roles')
          < array_position(app_private.account_deletion_order(false), 'roles')
      and array_position(app_private.account_deletion_order(true), 'invoice_items')
          < array_position(app_private.account_deletion_order(true), 'invoices'),
  'children come before their parents');

-- ── Privileges ─────────────────────────────────────────────────────────────
select ok((select relrowsecurity from pg_class where oid = 'audit.deletion_audit'::regclass)
      and not has_table_privilege('authenticated', 'audit.deletion_audit', 'select')
      and not has_table_privilege('anon', 'audit.deletion_audit', 'select'),
  'the deletion audit is reached through functions only');
select ok(not has_function_privilege('authenticated', 'public.claim_account_deletion(integer)', 'execute')
      and not has_function_privilege('authenticated', 'public.erase_account_data(uuid, integer)', 'execute')
      and not has_function_privilege('authenticated', 'public.finish_account_deletion(uuid)', 'execute')
      and not has_function_privilege('authenticated', 'public.purge_account_deletions(integer)', 'execute')
      and has_function_privilege('service_role', 'public.erase_account_data(uuid, integer)', 'execute'),
  'only the job deletes');
select ok(not has_function_privilege('anon', 'public.request_account_deletion(uuid, text, text)', 'execute')
      and not has_function_privilege('anon', 'public.cancel_account_deletion(uuid)', 'execute')
      and not has_function_privilege('anon', 'public.admin_account_deletion(uuid)', 'execute'),
  'signed-out visitors delete nothing');

-- ── Asking ─────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.as_m(); end $$;
select throws_ok($$ select public.request_account_deletion(pg_temp.t1(), 'gone-one') $$,
  '42501', 'Only the business''s owners can do this.', 'members can''t delete the business');
reset role;
do $$ begin perform pg_temp.as_a(); end $$;
select throws_ok($$ select public.request_account_deletion(pg_temp.t1(), 'gone') $$,
  'MZ038', 'Type gone-one to confirm.', 'the owner types the web address name');
select throws_ok($$ select public.request_account_deletion(pg_temp.t1(), 'gone-one', repeat('x', 501)) $$,
  'MZ038', 'Keep the reason to 500 characters.', 'a short reason');
select lives_ok($$ select public.request_account_deletion(pg_temp.t1(), ' Gone-One ', ' Closing the shop ') $$,
  'any case, any spaces');
select results_eq(
  $$ select d ->> 'status', d ->> 'requested_by', d ->> 'reason', (d ->> 'scheduled_for')::timestamptz = now() + interval '30 days',
            a ->> 'confirm_with', (a ->> 'grace_days')::int
     from public.account_deletion(pg_temp.t1()) a, lateral (select a -> 'deletion' as d) x $$,
  $$ values ('scheduled', 'Asha Owner', 'Closing the shop', true, 'gone-one', 30) $$,
  'scheduled 30 days ahead');
select throws_ok($$ select public.request_account_deletion(pg_temp.t1(), 'gone-one') $$,
  'MZ039', 'This business is already set to be deleted.', 'one at a time');
reset role;
select is(pg_temp.notified('account_deletion.scheduled'), 4, 'both owners hear, in the app and by email');
select is((select payload ->> 'by' from public.notifications
           where tenant_id = pg_temp.t1() and event_key = 'account_deletion.scheduled' limit 1),
  'Asha Owner', 'with who asked');
select results_eq(
  $$ select event, actor_type, actor_id::text from audit.deletion_audit where tenant_id = pg_temp.t1() $$,
  $$ values ('requested', 'user', '00000000-0000-0000-0000-000000009901') $$, 'the deletion audit has it');
select is((select count(*)::int from audit.logs where tenant_id = pg_temp.t1() and action = 'account.deletion_requested'),
  1, 'and the business''s audit trail');
select ok(public.subscriptions_to_stop() @> '[{"provider_subscription_id": "sub_goneone"}]',
  'the payment provider is told not to renew the plan');
select ok(not public.subscriptions_to_stop() @> '[{"provider_subscription_id": "sub_staystwo"}]',
  'only that business''s plan');

-- ── Cancelling ─────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.as_m(); end $$;
select throws_ok($$ select public.cancel_account_deletion(pg_temp.t1()) $$,
  '42501', null, 'members can''t cancel it');
reset role;
do $$ begin perform pg_temp.as_c(); end $$;
select is(public.cancel_account_deletion(pg_temp.t1()) ->> 'cancelled_by', 'Chitra Owner', 'any owner can');
select throws_ok($$ select public.cancel_account_deletion(pg_temp.t1()) $$,
  'P0002', 'There is no deletion to cancel.', 'once');
reset role;
select is(pg_temp.notified('account_deletion.cancelled'), 4, 'the owners hear');
select is((pg_temp.deletion()).status, 'cancelled', 'it stays, cancelled');

-- Super Admin cancels when the owners can't.
do $$ begin perform pg_temp.as_a(); end $$;
select lives_ok($$ select public.request_account_deletion(pg_temp.t1(), 'gone-one') $$, 'asked again');
select throws_ok($$ select public.admin_account_deletion(pg_temp.t1()) $$, '42501', null, 'Super Admin only');
reset role;
do $$ begin perform pg_temp.as_admin(); end $$;
select throws_ok($$ select public.admin_cancel_account_deletion(pg_temp.t1(), 'x') $$,
  'MZ011', null, 'Super Admin gives a reason');
select lives_ok($$ select public.admin_cancel_account_deletion(pg_temp.t1(), 'The owner called') $$,
  'and cancels');
select results_eq(
  $$ select h ->> 'event', h ->> 'actor_type', h ->> 'actor'
     from jsonb_array_elements(public.admin_account_deletion(pg_temp.t1()) -> 'history') h $$,
  $$ values ('cancelled', 'platform_admin', null::text), ('requested', 'user', 'Asha Owner'),
            ('cancelled', 'user', 'Chitra Owner'), ('requested', 'user', 'Asha Owner') $$,
  'Super Admin sees every step, latest first');
reset role;
do $$ begin perform pg_temp.as_a(); end $$;
select lives_ok($$ select public.request_account_deletion(pg_temp.t1(), 'gone-one') $$, 'asked a third time');
reset role;

-- ── The wait ───────────────────────────────────────────────────────────────
select is(public.account_deletion_reminders(), 0, 'no reminder a month ahead');
update public.data_requests set scheduled_for = now() + interval '2 days' where id = (pg_temp.deletion()).id;
select is(public.account_deletion_reminders(), 1, 'a reminder 3 days before');
select is(public.account_deletion_reminders(), 0, 'once');
select is(pg_temp.notified('account_deletion.reminder'), 4, 'to both owners');
select is(public.claim_account_deletion(), null, 'nothing to delete before the day');

-- ── The day ────────────────────────────────────────────────────────────────
update public.data_requests set scheduled_for = now() - interval '1 minute' where id = (pg_temp.deletion()).id;
select results_eq(
  $$ select c ->> 'stage', (c ->> 'attempts')::int from public.claim_account_deletion() c $$,
  $$ values ('begin', 1) $$, 'the job claims it');
select is(public.claim_account_deletion(), null, 'and holds it');
do $$ begin perform pg_temp.as_a(); end $$;
select throws_ok($$ select public.cancel_account_deletion(pg_temp.t1()) $$,
  'MZ040', 'The deletion has started and can''t be stopped.', 'too late to cancel');
reset role;
select is(public.begin_account_deletion((pg_temp.deletion()).id) -> 'stop',
  '{"provider": "razorpay", "provider_subscription_id": "sub_goneone"}'::jsonb
    || jsonb_build_object('subscription_id', (select id from public.subscriptions where tenant_id = pg_temp.t1())),
  'first the payment provider stops renewing the plan');
do $$ begin
  perform public.mark_provider_cancel_requested((select id from public.subscriptions where tenant_id = pg_temp.t1()),
    'sub_goneone');
end $$;
select is(public.begin_account_deletion((pg_temp.deletion()).id), '{"stage": "files"}', 'then the business closes');
select results_eq(
  $$ select t.status, s.status, d.status, x.status
     from public.tenants t
     join public.subscriptions s on s.tenant_id = t.id
     join public.tenant_domains d on d.tenant_id = t.id and d.type = 'custom'
     join public.data_requests x on x.tenant_id = t.id and x.type = 'export'
     where t.id = pg_temp.t1() $$,
  $$ values ('closed', 'closed', 'removing', 'failed') $$,
  'closed, its plan closed, its domain being detached, its export stopped');
select is((select status from public.tenants where id = pg_temp.t2()), 'active', 'the other business is open');
do $$ begin perform pg_temp.as_admin(); end $$;
select throws_ok($$ select public.admin_set_tenant_status(pg_temp.t1(), 'active', 'Reopen it') $$,
  'MZ008', 'the business has been deleted', 'Super Admin can''t reopen it');
reset role;

-- Files: the job removes them through the storage API.
select is(
  array(select o ->> 'bucket' || ':' || replace(o ->> 'name', pg_temp.t1()::text, 't1')
        from jsonb_array_elements(public.account_deletion_objects((pg_temp.deletion()).id)) o),
  array['data-exports:t1/x/part-1.zip', 'tenant-files:t1/branding/logo/a.png', 'tenant-files:t1/support/a.png'],
  'the business''s files, not another''s');
select throws_ok(
  $$ select public.account_deletion_files_removed((pg_temp.deletion()).id, '{"tenant-files": 2}', true) $$,
  'MZ041', null, 'not done while files are left');
-- What the storage API does (Supabase refuses other deletes from storage.objects).
do $$ begin perform set_config('storage.allow_delete_query', 'true', true); end $$;
delete from storage.objects where name like pg_temp.t1()::text || '/%';
do $$ begin perform set_config('storage.allow_delete_query', 'false', true); end $$;
select is(public.account_deletion_files_removed((pg_temp.deletion()).id, '{"tenant-files": 2}', false),
  '{"stage": "files"}', 'counted as they go');
select is(public.account_deletion_files_removed((pg_temp.deletion()).id, '{"data-exports": 1}', true),
  '{"stage": "erase"}', 'then the data');

-- Data: 7 rows a call, so every step takes several.
select is(pg_temp.erase(7), 'finish', 'the data is erased');
select is(
  (select jsonb_object_agg(k, v) from jsonb_each(pg_temp.counts(pg_temp.t1())) x (k, v)
   where k not in (select table_name from app_private.data_export_tables where kept_after_deletion)),
  null, 'nothing is left but the records kept');
select is(pg_temp.counts(pg_temp.t2()), (select counts from t2_before), 'the other business keeps every row');
select results_eq(
  $$ select invoice_number, customer_id, notes, patient_number, created_by, bill_to
     from public.invoices where tenant_id = pg_temp.t1() order by invoice_number $$,
  $$ values ('INV-1', null::uuid, null::text, null::text, null::uuid, '{}'::jsonb),
            ('INV-2', null, null, null, null, '{"name": "Acme Traders"}') $$,
  'invoices keep only what the law asks: a registered buyer''s name');
select results_eq(
  $$ select item_type, item_id, staff_id, tax_rate_id, description, line_total
     from public.invoice_items where tenant_id = pg_temp.t1() $$,
  $$ values ('custom', null::uuid, null::uuid, null::uuid, 'Item', 100.00::numeric) $$,
  'lines keep what they say');
select results_eq(
  $$ select method, reference, customer_id, customer_membership_id, notes, received_by
     from public.payments where tenant_id = pg_temp.t1() order by amount $$,
  $$ values ('other', 'Paid from a membership', null::uuid, null::uuid, null::text, null::uuid),
            ('cash', null, null, null, null, null) $$,
  'payments, without the customer or who took them');
select results_eq(
  $$ select name, phone, email::text from public.tenant_branches where tenant_id = pg_temp.t1() $$,
  $$ values ('Main', null::text, null::text) $$, 'the branch named on them, without its contacts');
select is((select count(*)::int from public.subscription_events
           where tenant_id = pg_temp.t1() and actor_id is not null), 0,
  'MakerZone''s billing history stays, without who did what');
select is((select count(*)::int from public.invoices where tenant_id = pg_temp.t2() and customer_id is not null), 2,
  'the other business''s invoices are untouched');

-- Finish: the business's own trail goes; it loses its name.
select results_eq(
  $$ select f ->> 'stage', f ->> 'business_name', f -> 'notify'
     from public.finish_account_deletion((pg_temp.deletion()).id) f $$,
  $$ values ('done', 'gone-one', '["a@example.com", "c@example.com"]'::jsonb) $$,
  'done; the owners get the last email');
select results_eq(
  $$ select slug::text ~ '^deleted-[0-9a-f]{12}$', display_name, legal_name, email::text, phone, pan, address, status
     from public.tenants where id = pg_temp.t1() $$,
  $$ values (true, 'Deleted business', 'Deleted business', null::text, null::text, null::text, '{}'::jsonb, 'closed') $$,
  'the business keeps no name or contacts');
select is(public.slug_availability('gone-one'), 'available', 'its web address name is free again');
select results_eq(
  $$ select (select count(*)::int from audit.logs where tenant_id = pg_temp.t1()),
            (select count(*)::int from audit.auth_events where tenant_id = pg_temp.t1()),
            (select count(*)::int from platform.feature_flag_rules where tenant_id = pg_temp.t1()),
            (select count(*)::int from public.data_requests where tenant_id = pg_temp.t1() and type = 'export'),
            (select count(*)::int from audit.logs where tenant_id = pg_temp.t2()) > 0 $$,
  $$ values (0, 0, 0, 0, true) $$,
  'its audit trail, sign-ins, flags and exports go; the other business''s stay');
select results_eq(
  $$ select r.status, r.retain_until::date = (now() + interval '8 years')::date,
            (r.summary -> 'kept' ->> 'invoices')::int, (r.summary -> 'deleted' ->> 'customers')::int,
            (r.summary -> 'files' ->> 'tenant-files')::int, r.progress
     from public.data_requests r where r.id = (pg_temp.deletion()).id $$,
  $$ values ('deleted', true, 2, 1, 2, '{}'::jsonb) $$,
  'deleted; the records are kept 8 years');
select is(
  array(select distinct event from audit.deletion_audit
        where request_id = (pg_temp.deletion()).id order by 1),
  array['completed', 'files_removed', 'reminded', 'requested', 'rows_deleted', 'rows_kept', 'started'],
  'the deletion audit has every step');
select is((select row_count::int from audit.deletion_audit
           where request_id = (pg_temp.deletion()).id and event = 'rows_kept' and entity = 'payments'), 2,
  'with what is kept');

-- Nothing else may do this.
do $$ begin perform set_config('app.erasing_tenant', '', true); end $$;
select throws_ok($$ delete from audit.deletion_audit $$, '23514', null, 'the deletion audit is append-only');
select throws_ok($$ delete from audit.logs where tenant_id = pg_temp.t2() $$, '23514', null,
  'and so is every audit trail');
select throws_ok($$ delete from public.roles where tenant_id = pg_temp.t2() and is_system $$, '23514', null,
  'system roles stay');
do $$ begin perform set_config('app.erasing_tenant', pg_temp.t2()::text, true); end $$;
do $$ begin perform pg_temp.as_a(); end $$;
select throws_ok($$ delete from audit.logs where tenant_id = pg_temp.t2() $$, '42501', null,
  'members can''t, even with the setting');
reset role;
do $$ begin perform set_config('app.erasing_tenant', '', true); end $$;

-- ── After 8 years ──────────────────────────────────────────────────────────
update public.tenant_domains set status = 'removed', removed_at = now() where tenant_id = pg_temp.t1();
select is(public.purge_account_deletions() ->> 'domains', '1', 'detached domains go');
select is(public.purge_account_deletions() ->> 'rows', '0', 'the records wait 8 years');
update public.data_requests set retain_until = now() - interval '1 minute' where id = (pg_temp.deletion()).id;
do $$
declare
  v_calls integer := 0;
begin
  while (public.purge_account_deletions(3) ->> 'purged') = '0' loop
    v_calls := v_calls + 1;
    if v_calls > 100 then
      raise exception 'purge did not finish';
    end if;
  end loop;
end $$;
select results_eq(
  $$ select pg_temp.counts(pg_temp.t1()), (pg_temp.deletion()).status $$,
  $$ values ('{}'::jsonb, 'purged') $$, 'then they go too');
select is(pg_temp.counts(pg_temp.t2()), (select counts from t2_before), 'the other business still keeps every row');

select * from finish();
rollback;
