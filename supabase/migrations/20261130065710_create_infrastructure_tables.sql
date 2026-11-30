-- Phase 2 · Task 2.7: tenant_domains, files, audit.logs, audit.auth_events,
-- outbox_events, idempotency_keys, webhook_events, document_sequences.
-- Requirements: §8.C (audit), §13 rule 7 (storage paths), §18 (domains), §20
-- (outbox), §22 (gap-free numbering, idempotency), §24.
--
-- As in 2.2–2.6: RLS on, no grants or policies until Task 2.8. The private
-- storage bucket and its policies also come with 2.8 (they need the membership
-- helper). outbox / webhook / idempotency tables are service-only: no API role
-- will ever get access to them.

-- ── public.tenant_domains (§18) ────────────────────────────────────────────
create table public.tenant_domains (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete restrict,
  -- Normalised: lowercase, no port, punycode for IDNs (§18.1).
  hostname           extensions.citext not null,
  -- subdomain: <slug>.<platform-domain> · custom: the tenant's own domain
  type               text not null,
  -- pending_verification → verified → ssl_pending → active → removing → removed (§18.2);
  -- inactive: failed periodic re-verification.
  status             text not null default 'pending_verification',
  -- DNS TXT value for _makerzone-verify.<hostname> (custom domains).
  verification_token text,
  verified_at        timestamptz,
  ssl_status         text,
  is_primary         boolean not null default false,
  last_checked_at    timestamptz,
  removed_at         timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  created_by         uuid references auth.users (id) on delete set null,

  constraint tenant_domains_hostname_format check (
    char_length(hostname::text) <= 253
    and hostname::text ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'
  ),
  constraint tenant_domains_type_check check (type in ('subdomain', 'custom')),
  constraint tenant_domains_status_check check (
    status in ('pending_verification', 'verified', 'ssl_pending', 'active', 'inactive', 'removing', 'removed')
  ),
  constraint tenant_domains_ssl_status_check check (ssl_status is null or ssl_status in ('pending', 'issued', 'failed')),
  constraint tenant_domains_custom_has_token check (type <> 'custom' or verification_token is not null),
  constraint tenant_domains_active_is_verified check (status <> 'active' or verified_at is not null),
  constraint tenant_domains_primary_is_active check (not is_primary or status = 'active'),
  constraint tenant_domains_removed_has_time check (status <> 'removed' or removed_at is not null)
);

-- A hostname belongs to one tenant at a time; after removal it can be claimed again.
create unique index tenant_domains_hostname_idx
  on public.tenant_domains (hostname) where status <> 'removed';
create unique index tenant_domains_one_primary_idx
  on public.tenant_domains (tenant_id) where is_primary;
create index tenant_domains_tenant_idx on public.tenant_domains (tenant_id);

comment on table public.tenant_domains is
  'Subdomains and custom domains (§18). A Host header is only trusted when it matches an active row.';

-- ── public.files ───────────────────────────────────────────────────────────
create table public.files (
  id            uuid primary key default gen_random_uuid(),
  -- NULL only for user-level files (profile avatars), stored under users/<user_id>/.
  tenant_id     uuid references public.tenants (id) on delete restrict,
  bucket        text not null,
  -- {tenant_id}/{module}/{entity}/{uuid}.{ext} (§13 rule 7)
  path          text not null,
  original_name text,
  mime          text not null,
  size_bytes    bigint not null,
  -- SHA-256 (hex) of the content, when known.
  checksum      text,
  entity_type   text,
  entity_id     uuid,
  uploaded_by   uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  -- Soft delete; a cleanup job removes the storage object (§24).
  deleted_at    timestamptz,

  constraint files_bucket_path_key unique (bucket, path),
  constraint files_tenant_id_id_key unique (tenant_id, id),
  constraint files_bucket_format check (bucket ~ '^[a-z0-9][a-z0-9_-]{1,62}$'),
  constraint files_path_safe check (
    path !~ '^/' and path !~ '(^|/)\.\.?(/|$)' and path !~ '//' and char_length(path) <= 1024
  ),
  constraint files_path_owner check (
    (tenant_id is not null and split_part(path, '/', 1) = tenant_id::text)
    or (tenant_id is null and path ~ '^users/[0-9a-f-]{36}/')
  ),
  constraint files_mime_format check (mime ~ '^[a-z]+/[a-z0-9][a-z0-9.+-]*$'),
  constraint files_size_positive check (size_bytes > 0),
  constraint files_checksum_format check (checksum is null or checksum ~ '^[0-9a-f]{64}$'),
  constraint files_entity_type_format check (entity_type is null or entity_type ~ '^[a-z][a-z0-9_]*$')
);

create index files_entity_idx on public.files (tenant_id, entity_type, entity_id) where deleted_at is null;

comment on table public.files is
  'Metadata of every stored object (FR-CORE-10). Paths start with the tenant id, matched by storage policies.';

-- FKs deferred from Task 2.2. Composite: a tenant can only use its own files.
alter table public.tenant_branding
  add constraint tenant_branding_logo_file_fkey foreign key (tenant_id, logo_file_id)
    references public.files (tenant_id, id) on delete restrict,
  add constraint tenant_branding_favicon_file_fkey foreign key (tenant_id, favicon_file_id)
    references public.files (tenant_id, id) on delete restrict;

alter table public.profiles
  add constraint profiles_avatar_file_fkey foreign key (avatar_file_id)
    references public.files (id) on delete set null;

-- ── audit (append-only, §8.C) ──────────────────────────────────────────────
create table audit.logs (
  id          uuid primary key default gen_random_uuid(),
  -- NULL for platform-level actions. No FKs: history outlives anonymised rows.
  tenant_id   uuid,
  actor_type  text not null,
  actor_id    uuid,
  -- entity.verb, e.g. tenant.updated, role.permission_granted
  action      text not null,
  entity_type text not null,
  entity_id   text,
  -- { "before": {…}, "after": {…} } with sensitive keys redacted
  changes     jsonb not null default '{}'::jsonb,
  ip          inet,
  user_agent  text,
  request_id  text,
  occurred_at timestamptz not null default now(),

  constraint logs_actor_type_check check (actor_type in ('user', 'platform_admin', 'system', 'api_key')),
  constraint logs_actor_required check (actor_type = 'system' or actor_id is not null),
  constraint logs_action_format check (action ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  constraint logs_entity_type_format check (entity_type ~ '^[a-z][a-z0-9_]*$'),
  constraint logs_changes_object check (jsonb_typeof(changes) = 'object')
);

create index logs_tenant_occurred_idx on audit.logs (tenant_id, occurred_at desc);
create index logs_entity_idx on audit.logs (entity_type, entity_id);

comment on table audit.logs is
  'Audit trail (§8.C). Append-only: written by app_private.record_audit(), never updated or deleted.';

create table audit.auth_events (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid,
  -- Kept for failed logins, where there may be no user.
  email       extensions.citext,
  tenant_id   uuid,
  event       text not null,
  ip          inet,
  user_agent  text,
  request_id  text,
  occurred_at timestamptz not null default now(),

  constraint auth_events_event_check check (
    event in ('login', 'logout', 'logout_all', 'login_failed', 'mfa_challenge', 'mfa_verified',
              'mfa_failed', 'password_reset_requested', 'password_changed', 'email_verified')
  ),
  constraint auth_events_subject_required check (user_id is not null or email is not null)
);

create index auth_events_user_occurred_idx on audit.auth_events (user_id, occurred_at desc);
create index auth_events_email_occurred_idx on audit.auth_events (email, occurred_at desc) where event = 'login_failed';

comment on table audit.auth_events is 'Authentication events (§8.C, §26 login monitoring). Append-only.';

create trigger logs_append_only before update or delete on audit.logs
  for each row execute function app_private.prevent_mutation();
create trigger logs_no_truncate before truncate on audit.logs
  for each statement execute function app_private.prevent_mutation();
create trigger auth_events_append_only before update or delete on audit.auth_events
  for each row execute function app_private.prevent_mutation();
create trigger auth_events_no_truncate before truncate on audit.auth_events
  for each statement execute function app_private.prevent_mutation();

-- Sensitive values never reach the audit trail (§8.C redaction list), at any depth.
create or replace function app_private.redact_sensitive(p_value jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  case jsonb_typeof(p_value)
    when 'object' then
      select coalesce(jsonb_object_agg(
               e.key,
               case
                 when e.key ~* '(password|passwd|passphrase|secret|token|api[-_]?key|authorization|cookie|card[-_]?number)'
                   or e.key ~* '(^|_)(otp|upi|cvv|pin)(_|$)'
                 then to_jsonb('[REDACTED]'::text)
                 else app_private.redact_sensitive(e.value)
               end), '{}'::jsonb)
        into v_result
        from jsonb_each(p_value) as e;
      return v_result;
    when 'array' then
      select coalesce(jsonb_agg(app_private.redact_sensitive(a.value) order by a.ord), '[]'::jsonb)
        into v_result
        from jsonb_array_elements(p_value) with ordinality as a (value, ord);
      return v_result;
    else
      return p_value;
  end case;
end;
$$;

revoke all on function app_private.redact_sensitive(jsonb) from public;

create or replace function app_private.record_audit(
  p_tenant_id   uuid,
  p_actor_type  text,
  p_actor_id    uuid,
  p_action      text,
  p_entity_type text,
  p_entity_id   text,
  p_changes     jsonb default '{}'::jsonb,
  p_ip          inet default null,
  p_user_agent  text default null,
  p_request_id  text default null
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  insert into audit.logs
    (tenant_id, actor_type, actor_id, action, entity_type, entity_id, changes, ip, user_agent, request_id)
  values
    (p_tenant_id, p_actor_type, p_actor_id, p_action, p_entity_type, p_entity_id,
     app_private.redact_sensitive(coalesce(p_changes, '{}'::jsonb)), p_ip, p_user_agent, p_request_id)
  returning id
$$;

comment on function app_private.record_audit(uuid, text, uuid, text, text, text, jsonb, inet, text, text) is
  'Writes one audit.logs row with sensitive keys redacted. Used by AuditService and database functions.';

revoke all on function app_private.record_audit(uuid, text, uuid, text, text, text, jsonb, inet, text, text) from public;

-- ── public.outbox_events (§20, service only) ───────────────────────────────
create table public.outbox_events (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid references public.tenants (id) on delete restrict,
  -- entity.verb, e.g. appointment.booked (§20 domain events)
  event_type   text not null,
  payload      jsonb not null default '{}'::jsonb,
  status       text not null default 'pending',
  attempts     integer not null default 0,
  max_attempts integer not null default 8,
  available_at timestamptz not null default now(),
  locked_until timestamptz,
  last_error   text,
  created_at   timestamptz not null default now(),
  processed_at timestamptz,

  constraint outbox_events_event_type_format check (event_type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  constraint outbox_events_payload_object check (jsonb_typeof(payload) = 'object'),
  constraint outbox_events_status_check check (status in ('pending', 'processing', 'done', 'failed', 'dead')),
  constraint outbox_events_attempts_range check (attempts >= 0 and max_attempts >= 1),
  constraint outbox_events_done_has_time check (status <> 'done' or processed_at is not null)
);

create index outbox_events_status_available_idx on public.outbox_events (status, available_at);

comment on table public.outbox_events is
  'Transactional outbox (§20): written in the same transaction as the change, delivered by the worker.';

-- ── public.webhook_events (service only) ───────────────────────────────────
create table public.webhook_events (
  id           uuid primary key default gen_random_uuid(),
  provider     text not null,
  event_id     text not null,
  event_type   text,
  -- Only stored after the signature was verified on the raw body (§16.3).
  payload      jsonb not null,
  status       text not null default 'received',
  attempts     integer not null default 0,
  last_error   text,
  received_at  timestamptz not null default now(),
  processed_at timestamptz,

  constraint webhook_events_provider_event_key unique (provider, event_id),
  constraint webhook_events_provider_check check (provider in ('razorpay', 'resend', 'sms', 'whatsapp', 'supabase')),
  constraint webhook_events_status_check check (status in ('received', 'processed', 'failed', 'ignored')),
  constraint webhook_events_processed_has_time check (status <> 'processed' or processed_at is not null)
);

create index webhook_events_status_received_idx on public.webhook_events (status, received_at);

comment on table public.webhook_events is
  'Incoming webhooks; unique (provider, event_id) makes handlers idempotent (§16.3).';

-- ── public.idempotency_keys (service only) ─────────────────────────────────
create table public.idempotency_keys (
  tenant_id       uuid not null references public.tenants (id) on delete restrict,
  -- Idempotency-Key header (§19.1)
  key             text not null,
  -- e.g. POST /api/v1/appointments; the same key on another endpoint is a conflict
  resource        text not null,
  -- SHA-256 (hex) of the canonical request body
  request_hash    text not null,
  status          text not null default 'in_progress',
  response_status integer,
  response        jsonb,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null default (now() + interval '24 hours'),

  primary key (tenant_id, key),
  constraint idempotency_keys_key_format check (key ~ '^[A-Za-z0-9._:-]{8,255}$'),
  constraint idempotency_keys_request_hash_format check (request_hash ~ '^[0-9a-f]{64}$'),
  constraint idempotency_keys_status_check check (status in ('in_progress', 'completed')),
  constraint idempotency_keys_completed_has_response check (status <> 'completed' or response_status is not null),
  constraint idempotency_keys_expiry_order check (expires_at > created_at)
);

create index idempotency_keys_expires_idx on public.idempotency_keys (expires_at);

comment on table public.idempotency_keys is
  'Replays the stored response for a repeated Idempotency-Key; expired rows are purged.';

-- ── public.document_sequences (gap-free numbering, §22 / D11) ──────────────
create table public.document_sequences (
  tenant_id      uuid not null,
  branch_id      uuid not null,
  -- invoice, credit_note, receipt, purchase_order, …
  doc_type       text not null,
  -- Indian financial year, e.g. 2026-27
  financial_year text not null,
  prefix         text not null default '',
  padding        smallint not null default 5,
  next_value     bigint not null default 1,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  primary key (tenant_id, branch_id, doc_type, financial_year),
  constraint document_sequences_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete restrict,
  constraint document_sequences_doc_type_format check (doc_type ~ '^[a-z][a-z0-9_]*$'),
  constraint document_sequences_financial_year_format check (
    financial_year ~ '^[0-9]{4}-[0-9]{2}$'
    and right(financial_year, 2)::int = (left(financial_year, 4)::int + 1) % 100
  ),
  -- GST invoice numbers: at most 16 characters, letters, digits, '/' and '-' (§8).
  constraint document_sequences_prefix_format check (prefix ~ '^[A-Z0-9/-]{0,12}$'),
  constraint document_sequences_padding_range check (padding between 1 and 10),
  constraint document_sequences_next_value_positive check (next_value >= 1)
);

comment on table public.document_sequences is
  'Gap-free document numbers per branch, type and financial year. Use app_private.next_document_number().';

-- Takes the next number inside the caller's transaction (row lock): if the
-- transaction rolls back, the number is not used, so there are no gaps.
create or replace function app_private.next_document_number(
  p_tenant_id      uuid,
  p_branch_id      uuid,
  p_doc_type       text,
  p_financial_year text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prefix  text;
  v_padding smallint;
  v_value   bigint;
  v_number  text;
begin
  update public.document_sequences
     set next_value = next_value + 1
   where tenant_id = p_tenant_id and branch_id = p_branch_id
     and doc_type = p_doc_type and financial_year = p_financial_year
  returning prefix, padding, next_value - 1 into v_prefix, v_padding, v_value;

  if not found then
    raise exception 'no % sequence for branch % in %', p_doc_type, p_branch_id, p_financial_year
      using errcode = 'no_data_found';
  end if;

  -- lpad would truncate a value longer than the padding, so only pad when shorter.
  v_number := v_prefix || case when length(v_value::text) >= v_padding then v_value::text
                               else lpad(v_value::text, v_padding, '0') end;
  if length(v_number) > 16 then
    raise exception 'document number % is longer than 16 characters', v_number
      using errcode = 'check_violation';
  end if;
  return v_number;
end;
$$;

revoke all on function app_private.next_document_number(uuid, uuid, text, text) from public;

-- ── updated_at triggers ────────────────────────────────────────────────────
create trigger set_updated_at before update on public.tenant_domains
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on public.document_sequences
  for each row execute function app_private.set_updated_at();

-- ── Row Level Security (grants and policies in Task 2.8) ───────────────────
alter table public.tenant_domains     enable row level security;
alter table public.files              enable row level security;
alter table audit.logs                enable row level security;
alter table audit.auth_events         enable row level security;
alter table public.outbox_events      enable row level security;
alter table public.webhook_events     enable row level security;
alter table public.idempotency_keys   enable row level security;
alter table public.document_sequences enable row level security;
