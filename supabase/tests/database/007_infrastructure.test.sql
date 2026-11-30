-- Task 2.7: tenant_domains, files, audit.logs, audit.auth_events, outbox_events,
-- webhook_events, idempotency_keys, document_sequences
-- (migration 20261130065710_create_infrastructure_tables).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(36);

-- ── Tables, RLS, privileges ────────────────────────────────────────────────
create temp table expected_tables (oid regclass);
insert into expected_tables values
  ('public.tenant_domains'), ('public.files'), ('audit.logs'), ('audit.auth_events'),
  ('public.outbox_events'), ('public.webhook_events'), ('public.idempotency_keys'), ('public.document_sequences');

select is((select count(*)::int from expected_tables), 8, 'all eight tables exist');
select ok((select bool_and(c.relrowsecurity) from pg_class c join expected_tables e on e.oid = c.oid),
  'RLS on all eight tables');
select is(
  (select count(*)::int from information_schema.role_table_grants g
   join expected_tables e on e.oid = (quote_ident(g.table_schema) || '.' || quote_ident(g.table_name))::regclass
   where g.grantee in ('anon', 'authenticated', 'service_role')),
  0, 'API roles have no privileges yet (granted with policies in 2.8)'
);

-- ── Fixtures ───────────────────────────────────────────────────────────────
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000701', 'owner@example.com');
insert into public.tenants (id, slug, legal_name, display_name, business_type, owner_user_id) values
  ('00000000-0000-0000-0000-00000000f701', 'infra-one', 'One', 'One', 'salon', '00000000-0000-0000-0000-000000000701'),
  ('00000000-0000-0000-0000-00000000f702', 'infra-two', 'Two', 'Two', 'salon', '00000000-0000-0000-0000-000000000701');
insert into public.tenant_branches (id, tenant_id, name, code, is_default) values
  ('00000000-0000-0000-0000-00000000b701', '00000000-0000-0000-0000-00000000f701', 'Main', 'BLR', true);
insert into public.tenant_branding (tenant_id) values
  ('00000000-0000-0000-0000-00000000f701'), ('00000000-0000-0000-0000-00000000f702');

-- ── tenant_domains ─────────────────────────────────────────────────────────
select lives_ok(
  $$ insert into public.tenant_domains (tenant_id, hostname, type, status, verified_at, is_primary)
     values ('00000000-0000-0000-0000-00000000f701', 'infra-one.makerzone.app', 'subdomain', 'active', now(), true) $$,
  'an active platform subdomain is accepted'
);
select throws_ok(
  $$ insert into public.tenant_domains (tenant_id, hostname, type, verification_token)
     values ('00000000-0000-0000-0000-00000000f702', 'Bad_Host.example.com', 'custom', 'tok') $$,
  '23514', null, 'hostnames must be normalised (lowercase, valid labels)'
);
select throws_ok(
  $$ insert into public.tenant_domains (tenant_id, hostname, type, status, verified_at)
     values ('00000000-0000-0000-0000-00000000f702', 'infra-one.makerzone.app', 'subdomain', 'active', now()) $$,
  '23505', null, 'a hostname belongs to one tenant at a time'
);
update public.tenant_domains set status = 'removed', removed_at = now(), is_primary = false
  where hostname = 'infra-one.makerzone.app';
select lives_ok(
  $$ insert into public.tenant_domains (tenant_id, hostname, type, verification_token)
     values ('00000000-0000-0000-0000-00000000f702', 'infra-one.makerzone.app', 'custom', 'tok-123') $$,
  'a removed hostname can be claimed again'
);
select throws_ok(
  $$ insert into public.tenant_domains (tenant_id, hostname, type)
     values ('00000000-0000-0000-0000-00000000f702', 'shop.example.com', 'custom') $$,
  '23514', null, 'custom domains need a verification token'
);
select throws_ok(
  $$ insert into public.tenant_domains (tenant_id, hostname, type, verification_token, is_primary)
     values ('00000000-0000-0000-0000-00000000f702', 'book.example.com', 'custom', 'tok', true) $$,
  '23514', null, 'only an active domain can be primary'
);
insert into public.tenant_domains (tenant_id, hostname, type, status, verified_at, is_primary) values
  ('00000000-0000-0000-0000-00000000f702', 'infra-two.makerzone.app', 'subdomain', 'active', now(), true);
select throws_ok(
  $$ insert into public.tenant_domains (tenant_id, hostname, type, status, verified_at, verification_token, is_primary)
     values ('00000000-0000-0000-0000-00000000f702', 'www.example.com', 'custom', 'active', now(), 'tok', true) $$,
  '23505', null, 'a tenant has one primary domain'
);

-- ── files ──────────────────────────────────────────────────────────────────
select lives_ok(
  $$ insert into public.files (id, tenant_id, bucket, path, mime, size_bytes)
     values ('00000000-0000-0000-0000-00000000e701', '00000000-0000-0000-0000-00000000f701', 'tenant-files',
             '00000000-0000-0000-0000-00000000f701/business_admin/branding/logo.png', 'image/png', 2048) $$,
  'a file under the tenant''s own path is accepted'
);
select throws_ok(
  $$ insert into public.files (tenant_id, bucket, path, mime, size_bytes)
     values ('00000000-0000-0000-0000-00000000f702', 'tenant-files',
             '00000000-0000-0000-0000-00000000f701/core/x.pdf', 'application/pdf', 10) $$,
  '23514', null, 'file paths must start with the owning tenant id'
);
select throws_ok(
  $$ insert into public.files (tenant_id, bucket, path, mime, size_bytes)
     values ('00000000-0000-0000-0000-00000000f701', 'tenant-files',
             '00000000-0000-0000-0000-00000000f701/../00000000-0000-0000-0000-00000000f702/x.pdf', 'application/pdf', 10) $$,
  '23514', null, 'path traversal segments are rejected'
);
select lives_ok(
  $$ insert into public.files (tenant_id, bucket, path, mime, size_bytes)
     values (null, 'avatars', 'users/00000000-0000-0000-0000-000000000701/avatar.webp', 'image/webp', 512) $$,
  'user-level files (avatars) live under users/<user_id>/'
);
select throws_ok(
  $$ update public.tenant_branding set logo_file_id = '00000000-0000-0000-0000-00000000e701'
     where tenant_id = '00000000-0000-0000-0000-00000000f702' $$,
  '23503', null, 'a tenant cannot use another tenant''s file as its logo'
);
select lives_ok(
  $$ update public.tenant_branding set logo_file_id = '00000000-0000-0000-0000-00000000e701'
     where tenant_id = '00000000-0000-0000-0000-00000000f701' $$,
  'a tenant can use its own file as its logo'
);

-- ── audit.logs ─────────────────────────────────────────────────────────────
create temp table audit_row as
select app_private.record_audit(
  '00000000-0000-0000-0000-00000000f701', 'user', '00000000-0000-0000-0000-000000000701',
  'tenant.updated', 'tenant', '00000000-0000-0000-0000-00000000f701',
  '{"before": {"display_name": "Old", "api_key": "k1"},
    "after": {"display_name": "New", "smtp": {"password": "p"}, "login_otp": "123456",
              "shipping_address": "MG Road", "items": [{"token": "t"}]}}'::jsonb
) as id;

select is(
  (select changes from audit.logs where id = (select id from audit_row)),
  '{"before": {"display_name": "Old", "api_key": "[REDACTED]"},
    "after": {"display_name": "New", "smtp": {"password": "[REDACTED]"}, "login_otp": "[REDACTED]",
              "shipping_address": "MG Road", "items": [{"token": "[REDACTED]"}]}}'::jsonb,
  'record_audit redacts sensitive keys at any depth and keeps the rest'
);
select ok(
  (select actor_type = 'user' and action = 'tenant.updated' from audit.logs where id = (select id from audit_row)),
  'record_audit stores the actor and action'
);
select throws_ok($$ update audit.logs set action = 'tenant.deleted' $$, '23514', null, 'audit logs cannot be updated');
select throws_ok($$ delete from audit.logs $$, '23514', null, 'audit logs cannot be deleted');
select throws_ok($$ truncate audit.logs $$, '23514', null, 'audit logs cannot be truncated');
select throws_ok(
  $$ insert into audit.logs (actor_type, action, entity_type) values ('user', 'tenant.viewed', 'tenant') $$,
  '23514', null, 'non-system actions must record who acted'
);

-- ── audit.auth_events ──────────────────────────────────────────────────────
select throws_ok(
  $$ insert into audit.auth_events (event) values ('login_failed') $$,
  '23514', null, 'an auth event needs a user or an email'
);
insert into audit.auth_events (email, event) values ('someone@example.com', 'login_failed');
select throws_ok($$ delete from audit.auth_events $$, '23514', null, 'auth events cannot be deleted');

-- ── outbox, webhooks, idempotency ──────────────────────────────────────────
select throws_ok(
  $$ insert into public.outbox_events (event_type) values ('AppointmentBooked') $$,
  '23514', null, 'outbox event types are entity.verb'
);
select throws_ok(
  $$ insert into public.outbox_events (event_type, status) values ('appointment.booked', 'done') $$,
  '23514', null, 'a delivered event records when it was processed'
);
insert into public.webhook_events (provider, event_id, payload) values ('razorpay', 'evt_1', '{}');
select throws_ok(
  $$ insert into public.webhook_events (provider, event_id, payload) values ('razorpay', 'evt_1', '{}') $$,
  '23505', null, 'a webhook event is stored once per provider and event id'
);
select throws_ok(
  $$ insert into public.idempotency_keys (tenant_id, key, resource, request_hash)
     values ('00000000-0000-0000-0000-00000000f701', 'key-12345678', 'POST /api/v1/x', 'not-a-hash') $$,
  '23514', null, 'the request hash is a SHA-256 hex digest'
);
select throws_ok(
  $$ insert into public.idempotency_keys (tenant_id, key, resource, request_hash, status)
     values ('00000000-0000-0000-0000-00000000f701', 'key-12345678', 'POST /api/v1/x', repeat('a', 64), 'completed') $$,
  '23514', null, 'a completed key stores the response status'
);

-- ── document_sequences ─────────────────────────────────────────────────────
insert into public.document_sequences (tenant_id, branch_id, doc_type, financial_year, prefix, padding) values
  ('00000000-0000-0000-0000-00000000f701', '00000000-0000-0000-0000-00000000b701', 'invoice', '2026-27', 'BLR/26-27/', 4),
  ('00000000-0000-0000-0000-00000000f701', '00000000-0000-0000-0000-00000000b701', 'receipt', '2026-27', 'R', 3);

select results_eq(
  $$ select app_private.next_document_number('00000000-0000-0000-0000-00000000f701',
       '00000000-0000-0000-0000-00000000b701', 'invoice', '2026-27')
     from generate_series(1, 2) $$,
  $$ values ('BLR/26-27/0001'), ('BLR/26-27/0002') $$,
  'numbers are handed out in sequence, without gaps'
);
update public.document_sequences set next_value = 123456 where doc_type = 'receipt';
select is(
  app_private.next_document_number('00000000-0000-0000-0000-00000000f701',
    '00000000-0000-0000-0000-00000000b701', 'receipt', '2026-27'),
  'R123456', 'values longer than the padding are not truncated'
);
update public.document_sequences set next_value = 1000000 where doc_type = 'invoice';
select throws_ok(
  $$ select app_private.next_document_number('00000000-0000-0000-0000-00000000f701',
       '00000000-0000-0000-0000-00000000b701', 'invoice', '2026-27') $$,
  '23514', null, 'numbers longer than 16 characters are refused (GST rule)'
);
select throws_ok(
  $$ select app_private.next_document_number('00000000-0000-0000-0000-00000000f701',
       '00000000-0000-0000-0000-00000000b701', 'credit_note', '2026-27') $$,
  'P0002', null, 'an unconfigured sequence raises an error'
);
select throws_ok(
  $$ insert into public.document_sequences (tenant_id, branch_id, doc_type, financial_year)
     values ('00000000-0000-0000-0000-00000000f701', '00000000-0000-0000-0000-00000000b701', 'invoice', '2026-28') $$,
  '23514', null, 'financial years look like 2026-27'
);
select throws_ok(
  $$ insert into public.document_sequences (tenant_id, branch_id, doc_type, financial_year)
     values ('00000000-0000-0000-0000-00000000f702', '00000000-0000-0000-0000-00000000b701', 'invoice', '2026-27') $$,
  '23503', null, 'a sequence cannot use another tenant''s branch'
);

-- ── privileges ─────────────────────────────────────────────────────────────
select function_privs_are('app_private', 'record_audit',
  array['uuid', 'text', 'uuid', 'text', 'text', 'text', 'jsonb', 'inet', 'text', 'text'],
  'authenticated', array[]::text[], 'record_audit is not executable by authenticated');

select * from finish();
rollback;
