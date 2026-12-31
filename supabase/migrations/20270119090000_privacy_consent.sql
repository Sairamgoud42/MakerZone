-- Phase 12 · Task 12.8: privacy policy, terms and consent management
-- (§26.2, NFR-13, A11).
--
-- Two relationships, two kinds of record:
--
--   MakerZone and the people who use it (it is the data fiduciary for their
--   account data). platform.legal_documents lists the versions of the Terms
--   of Service and the Privacy Policy; the latest of each is current.
--   legal_acceptances records who accepted which version, when, and where:
--   at sign-up (the form's checkbox, carried in the sign-up metadata to
--   app_private.handle_new_user) or when asked again in the workspace after a
--   new version (accept_legal_documents). Append-only.
--
--   A business and its customers (the business is the fiduciary; MakerZone
--   processes the data for it). customer_consent_events is the consent
--   record: every change of a customer's marketing consent and of the
--   channels they accept, with what it was, who or what changed it (staff,
--   import, booking, portal, link, reply) and when. Kept by triggers, so
--   every path records it. Append-only. customers.marketing_consent_source
--   says where the latest marketing choice came from (null: before 12.8).
--
-- Withdrawing marketing consent cancels the customer's queued marketing
-- messages (app_private.marketing_event: birthday, anniversary, re-visit).
--
-- Unsubscribe links: each marketing message carries a link token
-- (customer_consent_links, 192 bits, only its hash kept, 400 days). The
-- email shows <site>/unsubscribe/<token> and has List-Unsubscribe headers
-- for one-click unsubscribe (RFC 8058). The page shows the customer's
-- choices and changes them (consent_preferences / set_consent_preferences,
-- service role only: the customer has no account). Online booking can record
-- marketing consent too (record_booking_marketing_consent).
--
-- The public pages read site_privacy_notice (a business's notice) and
-- platform_legal_details (the platform's grievance contact; new settings
-- legal.grievance_officer and legal.grievance_email).
--
-- Error codes: 22023 invalid input · 42501 not allowed · P0002 not found ·
-- MZ042 not the current version of the documents.

-- ── Legal documents ────────────────────────────────────────────────────────
create table platform.legal_documents (
  kind    text not null,
  -- The date it takes effect, YYYY-MM-DD; the latest is current.
  version text not null,
  title   text not null,

  constraint legal_documents_pkey primary key (kind, version),
  constraint legal_documents_kind_check check (kind in ('terms', 'privacy')),
  constraint legal_documents_version_format check (version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  constraint legal_documents_title_length check (char_length(title) between 1 and 100)
);

comment on table platform.legal_documents is
  'Versions of the Terms of Service and the Privacy Policy (Task 12.8). The text is in the app; add a row with each new version.';

alter table platform.legal_documents enable row level security;
revoke all on platform.legal_documents from anon, authenticated;
grant select, insert, update, delete on platform.legal_documents to service_role;

-- Keep in step with LEGAL_DOCUMENTS in src/modules/privacy/legal.ts.
insert into platform.legal_documents (kind, version, title) values
  ('terms', '2026-12-31', 'Terms of Service'),
  ('privacy', '2026-12-31', 'Privacy Policy');

create or replace function app_private.current_legal_version(p_kind text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select max(d.version) from platform.legal_documents d where d.kind = p_kind
$$;

revoke all on function app_private.current_legal_version(text) from public;

-- ── legal_acceptances ──────────────────────────────────────────────────────
create table public.legal_acceptances (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  document    text not null,
  version     text not null,
  -- signup: the sign-up form · prompt: asked again in the workspace
  source      text not null,
  accepted_at timestamptz not null default clock_timestamp(),

  constraint legal_acceptances_document_fkey foreign key (document, version)
    references platform.legal_documents (kind, version) on delete restrict,
  constraint legal_acceptances_once unique (user_id, document, version),
  constraint legal_acceptances_source_check check (source in ('signup', 'prompt'))
);

create index legal_acceptances_document_idx on public.legal_acceptances (document, version);

comment on table public.legal_acceptances is
  'Who accepted which version of the Terms and the Privacy Policy, when and where (Task 12.8). Append-only; goes with the account.';

-- Append-only: no change, no truncate. (Deleting the account removes them.)
create trigger legal_acceptances_append_only before update on public.legal_acceptances
  for each row execute function app_private.prevent_mutation();
create trigger legal_acceptances_no_truncate before truncate on public.legal_acceptances
  for each statement execute function app_private.prevent_mutation();

alter table public.legal_acceptances enable row level security;
revoke all on public.legal_acceptances from anon, authenticated;
grant select, insert, update, delete on public.legal_acceptances to service_role;

-- The sign-up trigger also records what the sign-up form's checkbox accepted:
-- raw_user_meta_data.accepted_legal = { terms: version, privacy: version }.
-- A version that doesn't exist is ignored (the workspace asks again).
create or replace function app_private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, full_name)
  values (
    new.id,
    nullif(left(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), 200), '')
  )
  on conflict (user_id) do nothing;

  if jsonb_typeof(new.raw_user_meta_data -> 'accepted_legal') = 'object' then
    insert into public.legal_acceptances (user_id, document, version, source)
    select new.id, d.kind, d.version, 'signup'
    from platform.legal_documents d
    where d.version = new.raw_user_meta_data -> 'accepted_legal' ->> d.kind
    on conflict do nothing;
  end if;
  return new;
end;
$$;

-- { documents: [{ kind, title, version, accepted_version, accepted_at }],
--   needs_acceptance }: the current documents and the latest version the
-- signed-in user accepted.
create or replace function public.legal_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_docs jsonb;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  select jsonb_agg(jsonb_build_object(
           'kind', d.kind, 'title', d.title, 'version', d.version,
           'accepted_version', a.version, 'accepted_at', a.accepted_at) order by d.kind)
    into v_docs
  from platform.legal_documents d
  left join lateral (
    select l.version, l.accepted_at from public.legal_acceptances l
    where l.user_id = v_user and l.document = d.kind
    order by l.version desc
    limit 1
  ) a on true
  where d.version = app_private.current_legal_version(d.kind);

  return jsonb_build_object(
    'documents', coalesce(v_docs, '[]'::jsonb),
    'needs_acceptance', exists (
      select 1 from jsonb_array_elements(coalesce(v_docs, '[]'::jsonb)) e
      where (e ->> 'accepted_version') is distinct from (e ->> 'version')));
end;
$$;

-- p_versions: { terms, privacy }, the versions the user was shown. Both must
-- be current (MZ042 otherwise: the page is out of date). Accepting again is
-- harmless. Returns legal_status().
create or replace function public.accept_legal_documents(p_versions jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_kind text;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if p_versions is null or jsonb_typeof(p_versions) <> 'object' then
    raise exception 'versions: give the terms and privacy versions' using errcode = '22023';
  end if;
  foreach v_kind in array array['privacy', 'terms'] loop
    if (p_versions ->> v_kind) is distinct from app_private.current_legal_version(v_kind) then
      raise exception 'These aren''t the latest Terms and Privacy Policy. Reload the page to see them.'
        using errcode = 'MZ042';
    end if;
  end loop;

  insert into public.legal_acceptances (user_id, document, version, source)
  select v_user, k, app_private.current_legal_version(k), 'prompt'
  from unnest(array['privacy', 'terms']) k
  on conflict do nothing;
  return public.legal_status();
end;
$$;

-- ── Platform details for the legal pages ───────────────────────────────────
insert into platform.platform_settings (key, value, description) values
  ('legal.grievance_officer', 'null'::jsonb,
   'Privacy Policy: the grievance officer (name and title) people can write to about their data (DPDP Act).'),
  ('legal.grievance_email', 'null'::jsonb,
   'Privacy Policy: where to write about personal data. Without it, the support email.')
on conflict (key) do nothing;

-- Checks a value for a known setting; raises MZ011 when it does not fit.
-- (12.8 adds legal.grievance_officer and legal.grievance_email.)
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
    when 'legal.grievance_officer' then
      jsonb_typeof(p_value) = 'null'
      or (jsonb_typeof(p_value) = 'string' and char_length(btrim(p_value #>> '{}')) between 1 and 200
          and (p_value #>> '{}') !~ '[\r\n]')
    when 'legal.grievance_email' then
      jsonb_typeof(p_value) = 'null'
      or (jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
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

-- { company, address, grievance_officer, grievance_email, support_email,
--   support_phone }: who runs MakerZone and whom to write to, for the
-- Privacy Policy and Terms pages. Null where not set. Service role.
create or replace function public.platform_legal_details()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'company', max(nullif(btrim(s.value #>> '{}'), '')) filter (where s.key = 'billing.seller_legal_name'),
    'address', max(nullif(btrim(s.value #>> '{}'), '')) filter (where s.key = 'billing.seller_address'),
    'grievance_officer', max(nullif(btrim(s.value #>> '{}'), '')) filter (where s.key = 'legal.grievance_officer'),
    'grievance_email', coalesce(
      max(nullif(btrim(s.value #>> '{}'), '')) filter (where s.key = 'legal.grievance_email'),
      max(nullif(btrim(s.value #>> '{}'), '')) filter (where s.key = 'support.email')),
    'support_email', max(nullif(btrim(s.value #>> '{}'), '')) filter (where s.key = 'support.email'),
    'support_phone', max(nullif(btrim(s.value #>> '{}'), '')) filter (where s.key = 'support.phone'))
  from platform.platform_settings s
  where s.key in ('billing.seller_legal_name', 'billing.seller_address', 'legal.grievance_officer',
                  'legal.grievance_email', 'support.email', 'support.phone')
    and jsonb_typeof(s.value) = 'string'
$$;

-- ── Customers' consent ─────────────────────────────────────────────────────
-- Where a consent change came from. The functions that change consent for a
-- customer themselves (links, booking) say so for their transaction; any
-- other change is the business's team (staff).
create or replace function app_private.consent_source()
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when current_setting('app.consent_source', true) in ('staff', 'import', 'booking', 'portal', 'link', 'reply')
      then current_setting('app.consent_source', true)
  end
$$;

revoke all on function app_private.consent_source() from public;

-- The customer messages that are marketing: sent only with marketing consent,
-- with an unsubscribe link, cancelled when it is withdrawn.
create or replace function app_private.marketing_event(p_event_key text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_event_key in ('customer.birthday', 'customer.anniversary', 'customer.revisit')
$$;

revoke all on function app_private.marketing_event(text) from public;

alter table public.customers add column marketing_consent_source text;
alter table public.customers add constraint customers_marketing_consent_source_check check (
  marketing_consent_source is null
  or marketing_consent_source in ('staff', 'import', 'booking', 'portal', 'link', 'reply'));

comment on column public.customers.marketing_consent_source is
  'Where the latest marketing choice came from (Task 12.8): staff, import, booking, portal, link or reply. Null: recorded before.';

-- notification_preferences.source gains link (the preferences page).
alter table public.notification_preferences drop constraint notification_preferences_source_check;
alter table public.notification_preferences add constraint notification_preferences_source_check
  check (source in ('self', 'staff', 'booking', 'customer', 'reply', 'link'));

create table public.customer_consent_events (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  customer_id uuid not null,
  -- marketing · email · sms · whatsapp
  purpose     text not null,
  granted     boolean not null,
  -- staff · import · booking · portal · link · reply
  source      text not null,
  -- The team member, when it was one.
  recorded_by uuid references auth.users (id) on delete set null,
  recorded_at timestamptz not null default clock_timestamp(),

  constraint customer_consent_events_tenant_id_id_key unique (tenant_id, id),
  constraint customer_consent_events_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete restrict,
  constraint customer_consent_events_purpose_check check (purpose in ('marketing', 'email', 'sms', 'whatsapp')),
  constraint customer_consent_events_source_check check (
    source in ('staff', 'import', 'booking', 'portal', 'link', 'reply'))
);

create index customer_consent_events_customer_idx
  on public.customer_consent_events (tenant_id, customer_id, recorded_at desc);
create index customer_consent_events_recorded_by_idx on public.customer_consent_events (recorded_by);

comment on table public.customer_consent_events is
  'The consent record (Task 12.8): each change of a customer''s marketing consent and accepted channels, its source and when. Append-only; kept by triggers.';

create trigger customer_consent_events_append_only before update on public.customer_consent_events
  for each row execute function app_private.prevent_mutation();
create trigger customer_consent_events_no_truncate before truncate on public.customer_consent_events
  for each statement execute function app_private.prevent_mutation();

alter table public.customer_consent_events enable row level security;
revoke all on public.customer_consent_events from anon, authenticated;
grant select, insert, update, delete on public.customer_consent_events to service_role;

-- Before: the row says where a marketing change came from. (Security
-- definer: the service role, which inserts customers too, can't use
-- app_private.)
create or replace function app_private.customer_consent_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.marketing_consent then
      new.marketing_consent_source := coalesce(app_private.consent_source(),
        case new.source when 'import' then 'import' when 'booking' then 'booking' else 'staff' end);
    end if;
  elsif new.marketing_consent is distinct from old.marketing_consent then
    new.marketing_consent_source := coalesce(app_private.consent_source(), 'staff');
  end if;
  return new;
end;
$$;

-- After: the consent record, and no more marketing once it is withdrawn.
create or replace function app_private.record_customer_consent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' and new.marketing_consent)
     or (tg_op = 'UPDATE' and new.marketing_consent is distinct from old.marketing_consent) then
    insert into public.customer_consent_events (tenant_id, customer_id, purpose, granted, source, recorded_by)
    values (new.tenant_id, new.id, 'marketing', new.marketing_consent, new.marketing_consent_source,
            case when new.marketing_consent_source in ('staff', 'import') then (select auth.uid()) end);
  end if;
  if tg_op = 'UPDATE' and old.marketing_consent and not new.marketing_consent then
    with cancelled as (
      update public.notifications n
         set status = 'cancelled', locked_until = null
       where n.tenant_id = new.tenant_id and n.customer_id = new.id and n.status = 'queued'
         and app_private.marketing_event(n.event_key)
      returning n.tenant_id, n.id
    )
    insert into public.notification_logs (tenant_id, notification_id, status, detail)
    select tenant_id, id, 'cancelled', 'the customer withdrew marketing consent' from cancelled;
  end if;
  return null;
end;
$$;

revoke all on function app_private.customer_consent_source() from public;
revoke all on function app_private.record_customer_consent() from public;

create trigger customer_consent_source before insert or update of marketing_consent on public.customers
  for each row execute function app_private.customer_consent_source();
create trigger record_customer_consent after insert or update of marketing_consent on public.customers
  for each row execute function app_private.record_customer_consent();

-- A customer's channel choices (notification_preferences with customer_id).
create or replace function app_private.record_channel_consent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.customer_id is not null and new.event_key is null
     and (tg_op = 'INSERT' or new.enabled is distinct from old.enabled) then
    insert into public.customer_consent_events (tenant_id, customer_id, purpose, granted, source, recorded_by)
    values (new.tenant_id, new.customer_id, new.channel, new.enabled,
            case new.source when 'customer' then 'portal' when 'self' then 'staff' else new.source end,
            new.updated_by);
  end if;
  return null;
end;
$$;

revoke all on function app_private.record_channel_consent() from public;

create trigger record_channel_consent after insert or update of enabled on public.notification_preferences
  for each row execute function app_private.record_channel_consent();

-- The customer page: { marketing: { granted, source, since }, events: [{
-- purpose, granted, source, recorded_by, recorded_at }] } (latest 100).
create or replace function public.customer_consent_history(p_tenant_id uuid, p_customer_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_customer public.customers;
begin
  perform app_private.require_permission(p_tenant_id, 'core.customer.view');
  select * into v_customer from public.customers
  where tenant_id = p_tenant_id and id = p_customer_id and deleted_at is null;
  if not found then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'marketing', jsonb_build_object('granted', v_customer.marketing_consent,
                                    'source', v_customer.marketing_consent_source,
                                    'since', v_customer.consent_at),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
               'purpose', e.purpose, 'granted', e.granted, 'source', e.source,
               'recorded_by', (select p.full_name from public.profiles p where p.user_id = e.recorded_by),
               'recorded_at', e.recorded_at) order by e.recorded_at desc, e.id)
      from (select * from public.customer_consent_events e
            where e.tenant_id = p_tenant_id and e.customer_id = p_customer_id
            order by e.recorded_at desc, e.id
            limit 100) e), '[]'::jsonb));
end;
$$;

-- ── Unsubscribe links ──────────────────────────────────────────────────────
create table public.customer_consent_links (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  customer_id uuid not null,
  token_hash  text not null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz,

  constraint customer_consent_links_tenant_id_id_key unique (tenant_id, id),
  constraint customer_consent_links_token_key unique (token_hash),
  constraint customer_consent_links_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete restrict
);

create index customer_consent_links_customer_idx on public.customer_consent_links (tenant_id, customer_id);
create index customer_consent_links_expiry_idx on public.customer_consent_links (tenant_id, expires_at);

comment on table public.customer_consent_links is
  'The links in marketing messages to a customer''s message choices (Task 12.8). Only the token''s hash; 400 days.';

alter table public.customer_consent_links enable row level security;
revoke all on public.customer_consent_links from anon, authenticated;
grant select, insert, update, delete on public.customer_consent_links to service_role;

-- Queues the event's message to the customer: by email, and by WhatsApp else
-- SMS. p_key makes it once only (the dedupe key is event:key:channel).
-- Whether anything was queued. (12.8: a marketing message carries an
-- unsubscribe link token, unsubscribe_token.)
create or replace function app_private.queue_customer_message(
  p_customer public.customers, p_event_key text, p_key text, p_payload jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone   text;
  v_sent    boolean := false;
  v_token   text;
  v_link    uuid;
  v_payload jsonb := p_payload;
begin
  if app_private.marketing_event(p_event_key) then
    delete from public.customer_consent_links
    where tenant_id = p_customer.tenant_id and expires_at < now();
    -- 24 random bytes, base64url: 32 characters.
    v_token := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_');
    insert into public.customer_consent_links (tenant_id, customer_id, token_hash, expires_at)
    values (p_customer.tenant_id, p_customer.id, app_private.customer_secret_hash(v_token), now() + interval '400 days')
    returning id into v_link;
    v_payload := v_payload || jsonb_build_object('unsubscribe_token', v_token);
  end if;

  if p_customer.email is not null
     and app_private.customer_message_ready(p_customer.tenant_id, p_customer.id, p_event_key, 'email') then
    v_sent := app_private.enqueue_notification(p_customer.tenant_id, p_event_key, 'email', null,
                p_customer.email::text, v_payload, now(),
                p_dedupe_key => p_event_key || ':' || p_key || ':email') is not null;
  end if;
  v_phone := case
    when p_customer.phone_e164 is null then null
    when app_private.customer_message_ready(p_customer.tenant_id, p_customer.id, p_event_key, 'whatsapp') then 'whatsapp'
    when app_private.customer_message_ready(p_customer.tenant_id, p_customer.id, p_event_key, 'sms') then 'sms'
  end;
  if v_phone is not null then
    v_sent := (app_private.enqueue_notification(p_customer.tenant_id, p_event_key, v_phone, null,
                 null, v_payload, now(), p_dedupe_key => p_event_key || ':' || p_key || ':' || v_phone,
                 p_recipient_phone => p_customer.phone_e164) is not null) or v_sent;
  end if;
  if not v_sent and v_link is not null then
    delete from public.customer_consent_links where id = v_link;
  end if;
  return v_sent;
end;
$$;

-- The customer behind a link of this business; P0002 for any other, an
-- expired link or a deleted customer.
create or replace function app_private.consent_link_customer(p_tenant_id uuid, p_token text, p_lock boolean)
returns public.customers
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer public.customers;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{32}$' then
    raise exception 'link not found' using errcode = 'P0002';
  end if;
  if p_lock then
    select c.* into v_customer
    from public.customer_consent_links l
    join public.customers c on c.tenant_id = l.tenant_id and c.id = l.customer_id and c.deleted_at is null
    where l.tenant_id = p_tenant_id and l.token_hash = app_private.customer_secret_hash(p_token)
      and l.expires_at > now()
    for update of c;
  else
    select c.* into v_customer
    from public.customer_consent_links l
    join public.customers c on c.tenant_id = l.tenant_id and c.id = l.customer_id and c.deleted_at is null
    where l.tenant_id = p_tenant_id and l.token_hash = app_private.customer_secret_hash(p_token)
      and l.expires_at > now();
  end if;
  if v_customer.id is null then
    raise exception 'link not found' using errcode = 'P0002';
  end if;
  return v_customer;
end;
$$;

revoke all on function app_private.consent_link_customer(uuid, text, boolean) from public;

-- { business_name, customer_name, marketing, channels: [{ channel, accepted }] }:
-- what the customer of a link receives. channels: those the business uses
-- and the customer can be reached on (email: an address; SMS, WhatsApp: a
-- phone number). customer_name: the first name only. Service role.
create or replace function public.consent_preferences(p_tenant_id uuid, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_customer public.customers := app_private.consent_link_customer(p_tenant_id, p_token, false);
begin
  return jsonb_build_object(
    'business_name', (select t.display_name from public.tenants t where t.id = p_tenant_id),
    'customer_name', split_part(btrim(v_customer.full_name), ' ', 1),
    'marketing', v_customer.marketing_consent,
    'channels', coalesce((
      select jsonb_agg(jsonb_build_object(
               'channel', c, 'accepted', app_private.customer_accepts(p_tenant_id, v_customer.id, c))
               order by array_position(array['email', 'sms', 'whatsapp'], c))
      from unnest(array['email', 'sms', 'whatsapp']) c
      where app_private.notification_channel_enabled(p_tenant_id, c)
        and case c when 'email' then v_customer.email is not null else v_customer.phone_e164 is not null end
    ), '[]'::jsonb));
end;
$$;

-- p_choices: { marketing?, email?, sms?, whatsapp? } (booleans): the
-- customer's choices from a link; only what changes is recorded (source
-- link, audited). A channel the business doesn't use or can't reach them on
-- is refused (22023). Returns consent_preferences(). Service role.
create or replace function public.set_consent_preferences(p_tenant_id uuid, p_token text, p_choices jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer public.customers := app_private.consent_link_customer(p_tenant_id, p_token, true);
  v_channel  text;
  v_before   boolean;
  v_after    boolean;
  v_changed  boolean := false;
begin
  if p_choices is null or jsonb_typeof(p_choices) <> 'object'
     or exists (select 1 from jsonb_each(p_choices) e
                where e.key not in ('marketing', 'email', 'sms', 'whatsapp') or jsonb_typeof(e.value) <> 'boolean') then
    raise exception 'choices: say true or false for marketing, email, sms or whatsapp' using errcode = '22023';
  end if;
  perform set_config('app.consent_source', 'link', true);

  if p_choices ? 'marketing' and (p_choices ->> 'marketing')::boolean is distinct from v_customer.marketing_consent then
    v_after := (p_choices ->> 'marketing')::boolean;
    update public.customers
       set marketing_consent = v_after,
           consent_at = case when v_after then now() else consent_at end
     where tenant_id = p_tenant_id and id = v_customer.id;
    perform app_private.record_audit(p_tenant_id, 'system', null, 'customer.consent_changed', 'customer',
      v_customer.id::text, jsonb_build_object('purpose', 'marketing', 'before', not v_after, 'after', v_after,
                                              'source', 'link'));
  end if;

  foreach v_channel in array array['email', 'sms', 'whatsapp'] loop
    continue when not p_choices ? v_channel;
    v_after := (p_choices ->> v_channel)::boolean;
    if not app_private.notification_channel_enabled(p_tenant_id, v_channel)
       or (v_channel = 'email' and v_customer.email is null)
       or (v_channel <> 'email' and v_customer.phone_e164 is null) then
      raise exception 'channel: % isn''t one this business can reach you on', v_channel using errcode = '22023';
    end if;
    v_before := app_private.customer_accepts(p_tenant_id, v_customer.id, v_channel);
    continue when v_before = v_after;
    update public.notification_preferences
       set enabled = v_after, source = 'link', updated_by = null
     where tenant_id = p_tenant_id and customer_id = v_customer.id and channel = v_channel and event_key is null;
    if not found then
      insert into public.notification_preferences (tenant_id, customer_id, channel, enabled, source)
      values (p_tenant_id, v_customer.id, v_channel, v_after, 'link');
    end if;
    perform app_private.record_audit(p_tenant_id, 'system', null, 'customer.channel_changed', 'customer',
      v_customer.id::text, jsonb_build_object('channel', v_channel, 'before', v_before, 'after', v_after,
                                              'source', 'link'));
    v_changed := true;
  end loop;
  if v_changed then
    perform app_private.sync_customer_reminders(p_tenant_id, v_customer.id);
  end if;

  update public.customer_consent_links set used_at = now()
  where tenant_id = p_tenant_id and token_hash = app_private.customer_secret_hash(p_token);
  perform set_config('app.consent_source', '', true);
  return public.consent_preferences(p_tenant_id, p_token);
end;
$$;

-- An online booking whose customer ticked "send me offers": marketing
-- consent from the booking (source booking), within 10 minutes of booking.
-- Whether it changed. Service role.
create or replace function public.record_booking_marketing_consent(p_tenant_id uuid, p_appointment_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer uuid;
  v_changed  integer;
begin
  select a.customer_id into v_customer
  from public.appointments a
  where a.tenant_id = p_tenant_id and a.id = p_appointment_id and a.source = 'online'
    and a.created_at > now() - interval '10 minutes';
  if v_customer is null then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;

  perform set_config('app.consent_source', 'booking', true);
  update public.customers
     set marketing_consent = true, consent_at = now()
   where tenant_id = p_tenant_id and id = v_customer and deleted_at is null and not marketing_consent;
  get diagnostics v_changed = row_count;
  perform set_config('app.consent_source', '', true);
  return v_changed > 0;
end;
$$;

-- ── A business's privacy notice ────────────────────────────────────────────
-- { legal_name, display_name, email, phone, address, sends_offers,
--   asks_feedback }: what a business's privacy notice on its own site says
-- about it. Service role.
create or replace function public.site_privacy_notice(p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'legal_name', t.legal_name,
    'display_name', t.display_name,
    'email', t.email,
    'phone', t.phone,
    'address', t.address,
    'sends_offers', coalesce((select s.birthday_enabled or s.anniversary_enabled or s.revisit_enabled
                              from public.customer_reminder_settings s where s.tenant_id = t.id), false),
    'asks_feedback', coalesce((select f.is_enabled from public.feedback_settings f where f.tenant_id = t.id), false))
  from public.tenants t
  where t.id = p_tenant_id and t.status = 'active'
$$;

-- ── The data export and account deletion ───────────────────────────────────
insert into app_private.data_export_tables (table_name, included, drop_columns, row_filter, note) values
  ('customer_consent_events', true, '{}', null, 'customers'' consent record'),
  ('customer_consent_links', false, '{}', null, 'unsubscribe link tokens (secrets)');

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.legal_status() from public, anon;
revoke all on function public.accept_legal_documents(jsonb) from public, anon;
revoke all on function public.platform_legal_details() from public, anon, authenticated;
revoke all on function public.customer_consent_history(uuid, uuid) from public, anon;
revoke all on function public.consent_preferences(uuid, text) from public, anon, authenticated;
revoke all on function public.set_consent_preferences(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.record_booking_marketing_consent(uuid, uuid) from public, anon, authenticated;
revoke all on function public.site_privacy_notice(uuid) from public, anon, authenticated;
grant execute on function public.legal_status() to authenticated;
grant execute on function public.accept_legal_documents(jsonb) to authenticated;
grant execute on function public.platform_legal_details() to service_role;
grant execute on function public.customer_consent_history(uuid, uuid) to authenticated;
grant execute on function public.consent_preferences(uuid, text) to service_role;
grant execute on function public.set_consent_preferences(uuid, text, jsonb) to service_role;
grant execute on function public.record_booking_marketing_consent(uuid, uuid) to service_role;
grant execute on function public.site_privacy_notice(uuid) to service_role;
