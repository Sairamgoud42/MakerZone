-- "RLS everywhere" (§13.4 rules 1, 2, 9): runs on every PR and covers every
-- table that exists, including tables added by later migrations. Failures name
-- the offending tables.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(9);

-- Tables that only service_role may touch: RLS on, deliberately without policies.
create temp table service_only (name text);
insert into service_only values ('public.outbox_events'), ('public.webhook_events'), ('public.idempotency_keys'),
  -- Discount approval codes (6.8): issued and used through functions only.
  ('public.discount_approval_codes'),
  -- Daily summaries (8.4): kept by triggers, read through report functions.
  ('public.daily_sales_summary'), ('public.daily_payment_summary'), ('public.daily_appointment_summary'),
  ('public.daily_customer_summary'),
  -- The payment provider's plans (9.1): through provider_plan() / save_provider_plan().
  ('platform.provider_plans'),
  -- Reconciliation checks (9.6): through provider_subscriptions_to_check() / record_provider_subscription_check().
  ('platform.provider_subscription_checks'),
  -- Customer portal sign-in (10.8): through customer_login_start() / customer_session().
  ('public.customer_login_codes'), ('public.customer_sessions'),
  -- Patient numbers given out (11.4): through register_patient().
  ('public.clinic_patient_counters'),
  -- Logged calls and contacts (11.6): through customer_communications() / log_customer_contact().
  ('public.customer_contacts'),
  -- Feedback (11.7): through get_feedback_settings() / list_feedback() / feedback_request().
  ('public.feedback_settings'), ('public.appointment_feedback'),
  -- Customer reminders (11.10): through get_customer_reminder_settings() / queue_customer_reminders().
  ('public.customer_reminder_settings'),
  -- Support tickets (12.1): through create_support_ticket() / admin_list_support_tickets() and the rest.
  ('public.support_tickets'), ('public.support_ticket_messages'), ('public.support_ticket_events'),
  -- Ticket attachments (12.2): through prepare_support_attachment() / support_attachment_file() and the rest.
  ('public.support_ticket_attachments'),
  -- The help centre (12.3): through help_articles() / admin_save_help_article() and the rest.
  ('platform.help_categories'), ('platform.help_articles'), ('platform.faqs'),
  -- Data exports (12.6): through request_data_export() / list_data_exports() and the job functions.
  ('public.data_requests'),
  -- The deletion audit (12.7): through admin_account_deletion() and the job functions.
  ('audit.deletion_audit'),
  -- Terms and consent (12.8): through legal_status() / customer_consent_history() / consent_preferences().
  ('platform.legal_documents'), ('public.legal_acceptances'), ('public.customer_consent_events'),
  ('public.customer_consent_links');

create temp table app_tables as
select c.oid, n.nspname || '.' || c.relname as name, c.relrowsecurity
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public', 'platform', 'audit') and c.relkind in ('r', 'p');

select is(
  array(select name from app_tables where not relrowsecurity order by 1),
  array[]::text[],
  'every table in public, platform and audit has RLS enabled'
);

select is(
  array(
    select t.name from app_tables t
    where t.name not in (select name from service_only)
      and not exists (select 1 from pg_policy p where p.polrelid = t.oid and p.polpermissive)
    order by 1
  ),
  array[]::text[],
  'every table has at least one permissive policy (service-only tables excepted)'
);

select is(
  array(
    select distinct g.table_schema || '.' || g.table_name
    from information_schema.role_table_grants g
    where g.table_schema in ('public', 'platform', 'audit') and g.grantee = 'anon'
    order by 1
  ),
  array[]::text[],
  'no table is granted to anon (public access goes through functions only)'
);

select is(
  array(
    select distinct g.table_schema || '.' || g.table_name
    from information_schema.role_table_grants g
    where g.table_schema || '.' || g.table_name in (select name from service_only)
      and g.grantee in ('anon', 'authenticated')
    order by 1
  ),
  array[]::text[],
  'service-only tables are not granted to anon or authenticated'
);

-- §13.4 rule 2: auth.uid() wrapped in a scalar sub-select so it runs once per statement.
select is(
  array(
    select p.schemaname || '.' || p.tablename || ':' || p.policyname
    from pg_policies p
    where p.schemaname in ('public', 'platform', 'audit', 'storage')
      -- Stored policies print (select auth.uid()) as "( SELECT auth.uid() AS uid)".
      and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')) ~ '(?<!SELECT )auth\.uid\(\)'
    order by 1
  ),
  array[]::text[],
  'policies call auth.uid() as (select auth.uid())'
);

select is(
  array(
    select g.table_schema || '.' || g.table_name
    from information_schema.role_table_grants g
    join app_tables t on t.name = g.table_schema || '.' || g.table_name
    where g.grantee = 'authenticated'
      and not exists (
        select 1 from pg_policy p
        where p.polrelid = t.oid and p.polpermissive
          and (p.polroles = '{0}' or 'authenticated'::regrole = any (p.polroles))
      )
    group by 1
    order by 1
  ),
  array[]::text[],
  'every table granted to authenticated has a policy for authenticated'
);

-- Task 11.9: a member with an authenticator reaches nothing on a password alone.
-- New tables need the same policy as migration 20270110090000 gave the rest:
--   create policy mfa_verified on <table> as restrictive for all to authenticated
--     using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()));
select is(
  array(
    select t.name from app_tables t
    where has_table_privilege('authenticated', t.oid, 'select, insert, update, delete')
      and not exists (
        select 1 from pg_policy p
        where p.polrelid = t.oid and p.polname = 'mfa_verified' and not p.polpermissive
          and pg_get_expr(p.polqual, p.polrelid) like '%mfa_satisfied()%'
          and pg_get_expr(p.polwithcheck, p.polrelid) like '%mfa_satisfied()%')
    order by 1
  ),
  array[]::text[],
  'every table granted to authenticated needs a passed authenticator (restrictive mfa_verified)'
);

select is(
  (select count(*)::int from storage.buckets where id in ('tenant-files', 'user-files') and not public),
  2,
  'the tenant-files and user-files buckets exist and are private'
);

-- service_role (webhooks, cron, worker) bypasses RLS but needs table privileges
-- on every public table, including ones added after Task 2.8 (found in 3.10).
select is(
  array(
    select c.relname::text from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
      and not (has_table_privilege('service_role', c.oid, 'select')
               and has_table_privilege('service_role', c.oid, 'insert')
               and has_table_privilege('service_role', c.oid, 'update')
               and has_table_privilege('service_role', c.oid, 'delete'))
    order by 1
  ),
  array[]::text[],
  'service_role has select, insert, update and delete on every public table'
);

select * from finish();
rollback;
