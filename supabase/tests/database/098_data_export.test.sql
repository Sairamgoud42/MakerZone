-- Task 12.6: tenant data export (migration 20270117090000).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(59);

-- A owns T1 · S is staff of T1 · B owns T2 · M owns T3 and has an authenticator.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000009801', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000009802', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000009803', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000009804', 'm@example.com', now());

create function pg_temp.login(p_user uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert, update on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;
create function pg_temp.as_a() returns void language sql as $$
  select pg_temp.login('00000000-0000-0000-0000-000000009801')
$$;
create function pg_temp.as_b() returns void language sql as $$
  select pg_temp.login('00000000-0000-0000-0000-000000009803')
$$;
grant execute on function pg_temp.as_a() to authenticated;
grant execute on function pg_temp.as_b() to authenticated;
create function pg_temp.request(p_name text) returns public.data_requests language sql stable as $$
  select * from public.data_requests where id = pg_temp.id(p_name)
$$;
-- A page of a table's rows in T1's export.
create function pg_temp.rows(p_table text, p_after jsonb default null, p_limit integer default 1000)
returns jsonb language sql as $$
  select public.data_export_rows(pg_temp.id('x1'), p_table, p_after, p_limit)
$$;

do $$ begin perform pg_temp.as_a(); end $$;
insert into ids (name, id) values ('t1', public.provision_tenant('export-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.as_b(); end $$;
insert into ids (name, id) values ('t2', public.provision_tenant('export-two', 'Two', 'Two', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009804'); end $$;
insert into ids (name, id) values ('t3', public.provision_tenant('export-three', 'Three', 'Three', 'salon'));
reset role;
insert into auth.mfa_factors (id, user_id, status, factor_type, created_at, updated_at) values
  (gen_random_uuid(), '00000000-0000-0000-0000-000000009804', 'verified', 'totp', now(), now());
insert into public.tenant_users (tenant_id, user_id, all_branches, joined_at)
values (pg_temp.id('t1'), '00000000-0000-0000-0000-000000009802', true, now());
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select tu.tenant_id, tu.id, r.id
from public.tenant_users tu join public.roles r on r.tenant_id = tu.tenant_id and r.key = 'staff'
where tu.tenant_id = pg_temp.id('t1') and tu.user_id = '00000000-0000-0000-0000-000000009802';
update public.profiles set full_name = 'Asha Owner' where user_id = '00000000-0000-0000-0000-000000009801';

-- T1's data: two customers, an invitation, a support ticket with an internal
-- note, and files (one deleted). T2 has a customer of its own.
insert into public.customers (tenant_id, full_name) values
  (pg_temp.id('t1'), 'Ravi'), (pg_temp.id('t1'), 'Meena'), (pg_temp.id('t2'), 'Other business''s');
insert into public.invitations (tenant_id, email, token_hash) values (pg_temp.id('t1'), 'new@example.com', repeat('ab', 32));
insert into public.support_tickets (id, tenant_id, category, subject, sla_due_at)
values ('00000000-0000-0000-0000-00000000a801', pg_temp.id('t1'), 'technical', 'Printer', now() + interval '1 day');
insert into public.support_ticket_messages (tenant_id, ticket_id, author_type, body, is_internal) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000a801', 'member', 'It jams', false),
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000a801', 'support', 'Internal note', true);
insert into public.support_ticket_events (tenant_id, ticket_id, actor_type, event) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000a801', 'member', 'created'),
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000a801', 'support', 'assigned');
-- Attachments are stamped with the clock: c.png comes after the request.
insert into public.support_ticket_attachments
  (tenant_id, ticket_id, author_type, path, original_name, mime, size_bytes, is_internal, created_at)
values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000a801', 'member', pg_temp.id('t1') || '/support/a.png', 'a.png',
   'image/png', 10, false, now() - interval '1 hour'),
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000a801', 'support', pg_temp.id('t1') || '/support/b.png', 'b.png',
   'image/png', 10, true, now() - interval '1 hour'),
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000a801', 'member', pg_temp.id('t1') || '/support/c.png', 'c.png',
   'image/png', 10, false, default);
insert into public.files (tenant_id, bucket, path, original_name, mime, size_bytes, created_at, deleted_at) values
  (pg_temp.id('t1'), 'tenant-files', pg_temp.id('t1') || '/core/kept.pdf', 'kept.pdf', 'application/pdf', 100, now() - interval '1 hour', null),
  (pg_temp.id('t1'), 'tenant-files', pg_temp.id('t1') || '/core/gone.pdf', 'gone.pdf', 'application/pdf', 100, now() - interval '1 hour', now());

-- ── Privileges ─────────────────────────────────────────────────────────────
select ok(not has_table_privilege('authenticated', 'public.data_requests', 'select')
  and not has_table_privilege('anon', 'public.data_requests', 'select'),
  'requests are reached through functions only');
select ok(not has_function_privilege('authenticated', 'public.claim_data_export(integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.data_export_rows(uuid, text, jsonb, integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.complete_data_export(uuid, jsonb, jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.data_export_rows(uuid, text, jsonb, integer)', 'execute'),
  'only the job reads the data');
select ok(not has_function_privilege('anon', 'public.request_data_export(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.data_export_download(uuid, uuid, integer)', 'execute'),
  'signed-out visitors export nothing');
select ok((select not public and file_size_limit = 52428800 and allowed_mime_types = array['application/zip']
           from storage.buckets where id = 'data-exports'),
  'a private bucket for the ZIP files');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects'
             and (coalesce(qual, '') || coalesce(with_check, '')) like '%data-exports%'), 0,
  'with no policies: only the service role reaches it');

-- ── What is exported ───────────────────────────────────────────────────────
select is(
  array(select c.relname::text from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
        where n.nspname = 'public' and c.relkind in ('r', 'p')
          and c.relname not in ('data_requests')
          and c.relname not in (select table_name from app_private.data_export_tables)
        order by 1),
  array[]::text[],
  'every table with a tenant_id is exported or left out on purpose (add new ones to app_private.data_export_tables)');
select is(
  array(select e.table_name from app_private.data_export_tables e
        where not exists (select 1 from information_schema.columns c
                          where c.table_schema = 'public' and c.table_name = e.table_name
                            and c.column_name = 'tenant_id')
        order by 1),
  array[]::text[],
  'every listed table exists and has a tenant_id');
select is(
  array(select e.table_name || '.' || d from app_private.data_export_tables e, unnest(e.drop_columns) d
        where not exists (select 1 from information_schema.columns c
                          where c.table_schema = 'public' and c.table_name = e.table_name and c.column_name = d)
        order by 1),
  array[]::text[],
  'every column left out exists');
select is(
  array(select e.table_name from app_private.data_export_tables e
        where e.included and not exists (
          select 1 from pg_index i where i.indrelid = format('public.%I', e.table_name)::regclass and i.indisprimary)
        order by 1),
  array[]::text[],
  'every exported table has a primary key (rows are read in its order)');
select is(
  array(select e.table_name || '.' || a.attname from app_private.data_export_tables e
        join pg_index i on i.indrelid = format('public.%I', e.table_name)::regclass and i.indisprimary
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
        where a.attname = any (e.drop_columns)
        order by 1),
  array[]::text[],
  'no key column is left out');
select ok((select bool_and(drop_columns @> case table_name
              when 'invitations' then array['token_hash']
              when 'appointment_feedback' then array['token_hash']
              when 'tenant_domains' then array['verification_token']
              else array['idempotency_key'] end)
           from app_private.data_export_tables
           where table_name in ('invitations', 'appointment_feedback', 'tenant_domains', 'appointments', 'invoices', 'payments')),
  'one-time tokens and idempotency keys are left out of the tables that have them');
select is(
  array(select table_name from app_private.data_export_tables
        where included and table_name in ('customer_login_codes', 'customer_sessions', 'discount_approval_codes',
                                          'idempotency_keys', 'tenant_payment_accounts', 'notifications')
        order by 1),
  array[]::text[],
  'sign-in codes, sessions, payment credentials and the message queue are not exported');

-- ── Asking ─────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009802'); end $$;
select throws_ok($$select public.request_data_export(pg_temp.id('t1'))$$, '42501',
  'Only the business''s owners can do this.', 'staff can''t export');
select throws_ok($$select public.list_data_exports(pg_temp.id('t1'))$$, '42501', null, 'or see exports');
reset role;
do $$ begin perform pg_temp.as_b(); end $$;
select throws_ok($$select public.request_data_export(pg_temp.id('t1'))$$, '42501', null,
  'an owner of another business can''t');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009804'); end $$;
select throws_ok($$select public.request_data_export(pg_temp.id('t3'))$$, 'MZ030', null,
  'an owner with an authenticator enters its code first');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009804', 'aal2'); end $$;
select lives_ok($$select public.list_data_exports(pg_temp.id('t3'))$$, 'and then can');
reset role;

do $$ begin perform pg_temp.as_a(); end $$;
insert into ids (name, id) values ('x1', public.request_data_export(pg_temp.id('t1')));
select throws_ok($$select public.request_data_export(pg_temp.id('t1'))$$, 'MZ035',
  'An export is already being prepared.', 'one at a time');
select is(public.list_data_exports(pg_temp.id('t1')) -> 0 ->> 'status', 'requested', 'listed as asked for');
select is(public.list_data_exports(pg_temp.id('t1')) -> 0 ->> 'requested_by', 'Asha Owner', 'with who asked');
select throws_ok($$select public.data_export_download(pg_temp.id('t1'), pg_temp.id('x1'), 1)$$, 'MZ037', null,
  'nothing to download yet');
reset role;
select is((select count(*)::int from audit.logs where action = 'data.export_requested'
             and entity_id = pg_temp.id('x1')::text and actor_id = '00000000-0000-0000-0000-000000009801'), 1,
  'audited');

-- ── The job ────────────────────────────────────────────────────────────────
select is(public.claim_data_export(600) ->> 'id', pg_temp.id('x1')::text, 'the job claims it');
select is(public.claim_data_export(600), null, 'and nobody else while it works');
select is((pg_temp.request('x1')).status, 'processing', 'being prepared');

select is(public.data_export_plan(pg_temp.id('x1')) -> 'business' ->> 'slug', 'export-one', 'the business');
select is(
  (select jsonb_agg(m ->> 'email' order by m ->> 'email') from jsonb_array_elements(public.data_export_plan(pg_temp.id('x1')) -> 'team') m),
  '["a@example.com", "s@example.com"]'::jsonb,
  'its team, with their emails');
select ok(public.data_export_plan(pg_temp.id('x1')) -> 'team' @> '[{"email": "s@example.com", "roles": ["Staff"]}]',
  'and their roles');
select is(
  (select (t ->> 'rows')::int from jsonb_array_elements(public.data_export_plan(pg_temp.id('x1')) -> 'tables') t
   where t ->> 'name' = 'customers'),
  2, 'the business''s own customers only');
select ok(public.data_export_plan(pg_temp.id('x1')) -> 'left_out' @> '[{"name": "customer_sessions"}]',
  'what is left out, and why');
select ok(
  (select t -> 'columns' ? 'email' and not t -> 'columns' ? 'token_hash'
   from jsonb_array_elements(public.data_export_plan(pg_temp.id('x1')) -> 'tables') t
   where t ->> 'name' = 'invitations'),
  'each table''s columns, without those left out');

select is(jsonb_array_length(pg_temp.rows('customers', null, 1) -> 'rows'), 1, 'a page of rows');
select ok(pg_temp.rows('customers', null, 1) -> 'after' ? 'id', 'with where the next page starts');
select isnt(
  pg_temp.rows('customers', pg_temp.rows('customers', null, 1) -> 'after', 1) -> 'rows' -> 0 ->> 'id',
  pg_temp.rows('customers', null, 1) -> 'rows' -> 0 ->> 'id',
  'the next page has the next row');
select is(pg_temp.rows('customers', pg_temp.rows('customers', null, 1) -> 'after', 5) -> 'after', 'null'::jsonb,
  'and no more after the last');
select is(
  (select jsonb_agg(r ->> 'full_name' order by r ->> 'full_name') from jsonb_array_elements(pg_temp.rows('customers') -> 'rows') r),
  '["Meena", "Ravi"]'::jsonb, 'never another business''s rows');
select ok(not (pg_temp.rows('invitations') -> 'rows' -> 0 ? 'token_hash')
  and pg_temp.rows('invitations') -> 'rows' -> 0 ->> 'email' = 'new@example.com',
  'without the columns left out');
select is(
  (select jsonb_agg(r ->> 'body') from jsonb_array_elements(pg_temp.rows('support_ticket_messages') -> 'rows') r),
  '["It jams"]'::jsonb, 'support''s internal notes are left out');
select is(
  (select jsonb_agg(r ->> 'event') from jsonb_array_elements(pg_temp.rows('support_ticket_events') -> 'rows') r),
  '["created"]'::jsonb, 'and its assignments');
select throws_ok($$select pg_temp.rows('customer_sessions')$$, '22023', 'That table is not exported.',
  'tables left out can''t be read');
select is(
  (select jsonb_agg(f ->> 'name' order by f ->> 'name')
   from jsonb_array_elements(public.data_export_files(pg_temp.id('x1'), null, null, 100)) f),
  '["a.png", "kept.pdf"]'::jsonb,
  'the files: uploads not deleted, and the business''s support attachments, kept when it asked');
select is(
  jsonb_array_length(public.data_export_files(pg_temp.id('x1'),
    (public.data_export_files(pg_temp.id('x1'), null, null, 1) -> 0 ->> 'created_at')::timestamptz,
    (public.data_export_files(pg_temp.id('x1'), null, null, 1) -> 0 ->> 'id')::uuid, 100)),
  1, 'a page at a time');

-- Handing over to the next run, and failing.
select lives_ok($$select public.save_data_export_progress(pg_temp.id('x1'), '{"stage": "files"}',
  '[{"path": "t/x/part-1.zip", "size_bytes": 1000}]', 0)$$, 'progress is saved');
select is((public.claim_data_export(600) ->> 'attempts')::int, 1, 'the next run carries on (a handover isn''t a failure)');
select is(public.fail_data_export(pg_temp.id('x1'), 'Storage was down'), 'processing', 'a failure is tried again');
update public.data_requests set locked_until = now() - interval '1 second' where id = pg_temp.id('x1');
select is(public.claim_data_export(600) -> 'progress' ->> 'stage', 'files', 'from where it got to');

select lives_ok($$select public.complete_data_export(pg_temp.id('x1'),
  '[{"path": "t/x/part-1.zip", "size_bytes": 1000}, {"path": "t/x/part-2.zip", "size_bytes": 500}]',
  '{"bytes": 1500}')$$, 'the export is finished');
select ok((pg_temp.request('x1')).status = 'ready'
  and (pg_temp.request('x1')).expires_at = now() + interval '7 days',
  'ready to download for 7 days');
select is((select array_agg(channel order by channel) from public.notifications
           where event_key = 'data_export.ready' and recipient_user_id = '00000000-0000-0000-0000-000000009801'),
  array['email', 'in_app'], 'the owner who asked is told');

-- ── Downloading ────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.as_a(); end $$;
select is(public.list_data_exports(pg_temp.id('t1')) -> 0 -> 'parts',
  '[{"number": 1, "size_bytes": 1000}, {"number": 2, "size_bytes": 500}]'::jsonb,
  'the parts, without where they are kept');
select is(public.data_export_download(pg_temp.id('t1'), pg_temp.id('x1'), 2) ->> 'path', 't/x/part-2.zip',
  'where a part is kept, for a short link');
select throws_ok($$select public.data_export_download(pg_temp.id('t1'), pg_temp.id('x1'), 3)$$, 'P0002', null,
  'only its parts');
reset role;
select is((select count(*)::int from audit.logs where action = 'data.export_downloaded'
             and entity_id = pg_temp.id('x1')::text), 1, 'downloads are audited');

-- 3 a day.
do $$ begin perform pg_temp.as_a(); end $$;
insert into ids (name, id) values ('x2', public.request_data_export(pg_temp.id('t1')));
reset role;
update public.data_requests set status = 'failed' where id = pg_temp.id('x2');
do $$ begin perform pg_temp.as_a(); end $$;
insert into ids (name, id) values ('x3', public.request_data_export(pg_temp.id('t1')));
reset role;
update public.data_requests set status = 'failed' where id = pg_temp.id('x3');
do $$ begin perform pg_temp.as_a(); end $$;
select throws_ok($$select public.request_data_export(pg_temp.id('t1'))$$, 'MZ036', null, 'at most 3 a day');
reset role;

-- Three runs that stop: failed, and the owner is told.
do $$ begin perform pg_temp.as_b(); end $$;
insert into ids (name, id) values ('y1', public.request_data_export(pg_temp.id('t2')));
reset role;
update public.data_requests set status = 'processing', attempts = 3, locked_until = now() - interval '1 second'
where id = pg_temp.id('y1');
select is(public.claim_data_export(600), null, 'a run that stopped three times isn''t tried again');
select ok((pg_temp.request('y1')).status = 'failed'
  and exists (select 1 from public.notifications where event_key = 'data_export.failed'
              and recipient_user_id = '00000000-0000-0000-0000-000000009803'),
  'it has failed, and its owner is told');

-- After 7 days.
update public.data_requests set expires_at = now() - interval '1 minute' where id = pg_temp.id('x1');
select is(public.expire_data_exports(20) -> 0 -> 'paths', '["t/x/part-1.zip", "t/x/part-2.zip"]'::jsonb,
  'expired exports give up their files');
do $$ begin perform pg_temp.as_a(); end $$;
select throws_ok($$select public.data_export_download(pg_temp.id('t1'), pg_temp.id('x1'), 1)$$, 'MZ037', null,
  'and can''t be downloaded');
reset role;

-- Suspended and closed businesses.
update public.tenants set status = 'suspended' where id = pg_temp.id('t2');
do $$ begin perform pg_temp.as_b(); end $$;
select throws_ok($$select public.list_data_exports(pg_temp.id('t2'))$$, '42501', null,
  'not while the business is suspended');
reset role;

select * from finish();
rollback;
