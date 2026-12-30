-- Task 12.2: support ticket attachments (migration 20270113090000).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(37);

-- P Super Admin · A owns T1 · S and R are staff of T1 · B owns T2 · N is nobody.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000009401', 'p@example.com', now()),
  ('00000000-0000-0000-0000-000000009403', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000009404', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000009405', 'r@example.com', now()),
  ('00000000-0000-0000-0000-000000009406', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000009407', 'n@example.com', now());
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000009401', 'super_admin');
update public.profiles set full_name = 'Sam Staff' where user_id = '00000000-0000-0000-0000-000000009404';

create function pg_temp.login(p_user uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

create temp table ids (name text primary key, id uuid, path text);
grant select, insert, update on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;
create function pg_temp.path(p_name text) returns text language sql stable as $$
  select path from ids where name = p_name
$$;
grant execute on function pg_temp.path(text) to authenticated;
create function pg_temp.as_s() returns void language sql as $$
  select pg_temp.login('00000000-0000-0000-0000-000000009404')
$$;
create function pg_temp.as_admin() returns void language sql as $$
  select pg_temp.login('00000000-0000-0000-0000-000000009401', 'aal2')
$$;
grant execute on function pg_temp.as_s() to authenticated;
grant execute on function pg_temp.as_admin() to authenticated;
-- What Storage would have recorded for an upload.
create function pg_temp.stored(p_path text, p_mime text, p_size bigint) returns void language sql as $$
  insert into storage.objects (bucket_id, name, metadata)
  values ('tenant-files', p_path, jsonb_build_object('mimetype', p_mime, 'size', p_size))
$$;
-- The attachments of the ticket as S sees them.
create function pg_temp.seen(p_ticket text) returns jsonb language sql as $$
  select public.support_ticket(pg_temp.id('t1'), pg_temp.id(p_ticket)) -> 'attachments'
$$;
grant execute on function pg_temp.seen(text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009403'); end $$;
insert into ids (name, id) values ('t1', public.provision_tenant('attach-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009406'); end $$;
insert into ids (name, id) values ('t2', public.provision_tenant('attach-two', 'Two', 'Two', 'salon'));
reset role;
insert into public.tenant_users (tenant_id, user_id, all_branches, joined_at)
select pg_temp.id('t1'), u, true, now()
from unnest(array['00000000-0000-0000-0000-000000009404', '00000000-0000-0000-0000-000000009405']::uuid[]) u;
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select tu.tenant_id, tu.id, r.id
from public.tenant_users tu join public.roles r on r.tenant_id = tu.tenant_id and r.key = 'staff'
where tu.tenant_id = pg_temp.id('t1') and tu.user_id in ('00000000-0000-0000-0000-000000009404',
                                                          '00000000-0000-0000-0000-000000009405');

do $$ begin perform pg_temp.as_s(); end $$;
insert into ids (name, id) values ('ticket', public.create_support_ticket(pg_temp.id('t1'),
  '{"category": "technical", "subject": "Calendar is blank", "body": "See the screenshot."}'));
reset role;

-- ── Privileges ─────────────────────────────────────────────────────────────
select ok(not has_table_privilege('authenticated', 'public.support_ticket_attachments', 'select, insert, update, delete')
  and not has_table_privilege('anon', 'public.support_ticket_attachments', 'select'),
  'attachments are only reached through the functions');

-- ── Preparing an upload ────────────────────────────────────────────────────
do $$ begin perform pg_temp.as_s(); end $$;
select throws_ok($$select public.prepare_support_attachment(pg_temp.id('t1'), pg_temp.id('ticket'),
  '{"mime": "application/zip", "size": 100}')$$, '22023', 'file: use a PDF, PNG, JPEG or WebP file',
  'a PDF or an image');
select throws_ok($$select public.prepare_support_attachment(pg_temp.id('t1'), pg_temp.id('ticket'),
  '{"mime": "image/png", "size": 10485761}')$$, '22023', 'file: the file must be at most 10 MB',
  'up to 10 MB');
select throws_ok($$select public.prepare_support_attachment(pg_temp.id('t1'), pg_temp.id('ticket'),
  '{"mime": "image/png", "size": 0}')$$, '22023', 'file: the file is empty', 'not empty');
select throws_ok($$select public.prepare_support_attachment(pg_temp.id('t1'), pg_temp.id('ticket'),
  '{"mime": "image/png", "size": 10, "path": "x"}')$$, '22023', null, 'nothing else');
insert into ids (name, path) values ('shot', public.prepare_support_attachment(pg_temp.id('t1'), pg_temp.id('ticket'),
  '{"mime": "image/png", "size": 2048}') ->> 'path');
select matches(pg_temp.path('shot'),
  '^' || pg_temp.id('t1') || '/support/' || pg_temp.id('ticket') || '/[0-9a-f-]{36}\.png$',
  'in the ticket''s folder of the business');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009405'); end $$;
select throws_ok($$select public.prepare_support_attachment(pg_temp.id('t1'), pg_temp.id('ticket'),
  '{"mime": "image/png", "size": 10}')$$, 'P0002', 'ticket not found', 'not on someone else''s ticket');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009406'); end $$;
select throws_ok($$select public.prepare_support_attachment(pg_temp.id('t1'), pg_temp.id('ticket'),
  '{"mime": "image/png", "size": 10}')$$, '42501', null, 'nor in another business');
reset role;

-- ── Recording it ───────────────────────────────────────────────────────────
do $$ begin perform pg_temp.as_s(); end $$;
select throws_ok($$select public.add_support_attachment(pg_temp.id('t1'), pg_temp.id('ticket'),
  jsonb_build_object('path', pg_temp.path('shot')))$$, 'P0002', 'the uploaded file was not found',
  'once it is uploaded');
select throws_ok($$select public.add_support_attachment(pg_temp.id('t1'), pg_temp.id('ticket'),
  jsonb_build_object('path', pg_temp.id('t1') || '/support/' || gen_random_uuid() || '/' || gen_random_uuid() || '.png'))$$,
  '22023', 'path: upload the file to the path you were given', 'to this ticket''s folder');
reset role;
select pg_temp.stored(pg_temp.path('shot'), 'image/gif', 2048);
do $$ begin perform pg_temp.as_s(); end $$;
select throws_ok($$select public.add_support_attachment(pg_temp.id('t1'), pg_temp.id('ticket'),
  jsonb_build_object('path', pg_temp.path('shot')))$$, '22023', 'file: use a PDF, PNG, JPEG or WebP file',
  'as what Storage saw, not what the caller said');
reset role;
update storage.objects set metadata = '{"mimetype": "image/png", "size": 2048}' where name = pg_temp.path('shot');
do $$ begin perform pg_temp.as_s(); end $$;
update ids set id = public.add_support_attachment(pg_temp.id('t1'), pg_temp.id('ticket'),
  jsonb_build_object('path', pg_temp.path('shot'), 'name', 'C:\Users\sam\blank calendar.png'))
where name = 'shot';
select is(public.add_support_attachment(pg_temp.id('t1'), pg_temp.id('ticket'),
  jsonb_build_object('path', pg_temp.path('shot'))), pg_temp.id('shot'), 'recording it twice gives the same file');
select is((pg_temp.seen('ticket') -> 0) - 'id' - 'created_at',
  '{"name": "blank calendar.png", "mime": "image/png", "size_bytes": 2048, "author_type": "member",
    "author_name": "Sam Staff", "is_internal": false}'::jsonb, 'it is on the ticket, named without folders');
select is(public.support_attachment_file(pg_temp.id('t1'), pg_temp.id('ticket'), pg_temp.id('shot')),
  jsonb_build_object('path', pg_temp.path('shot'), 'mime', 'image/png', 'name', 'blank calendar.png'),
  'the one who opened the ticket may download it');
reset role;
select is((select count(*)::int from audit.logs where action = 'support.attachment_added'
           and entity_id = pg_temp.id('ticket')::text), 1, 'audited');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009403'); end $$;
select is(public.support_attachment_file(pg_temp.id('t1'), pg_temp.id('ticket'), pg_temp.id('shot')) ->> 'name', 'blank calendar.png',
  'so may the owner');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009405'); end $$;
select throws_ok($$select public.support_attachment_file(pg_temp.id('t1'), pg_temp.id('ticket'), pg_temp.id('shot'))$$, 'P0002',
  null, 'other staff may not');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009406'); end $$;
select throws_ok($$select public.support_attachment_file(pg_temp.id('t2'), pg_temp.id('ticket'), pg_temp.id('shot'))$$, 'P0002',
  'file not found', 'nor another business');
reset role;

-- ── Platform support ───────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009407', 'aal2'); end $$;
select throws_ok($$select public.admin_support_attachment_file(pg_temp.id('ticket'), pg_temp.id('shot'))$$, '42501', null,
  'only platform admins');
select throws_ok($$select public.admin_prepare_support_attachment(pg_temp.id('ticket'), '{"mime": "image/png", "size": 1}')$$,
  '42501', null, 'add files as support');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009401', 'aal1'); end $$;
select throws_ok($$select public.admin_support_attachment_file(pg_temp.id('ticket'), pg_temp.id('shot'))$$, '42501', null,
  'with MFA');
reset role;

do $$ begin perform pg_temp.as_admin(); end $$;
select is(public.admin_support_attachment_file(pg_temp.id('ticket'), pg_temp.id('shot')) ->> 'path', pg_temp.path('shot'),
  'support downloads any');
select throws_ok($$select public.admin_support_attachment_file(gen_random_uuid(), pg_temp.id('shot'))$$, 'P0002',
  'file not found', 'from the ticket it is on');
insert into ids (name, path) values ('log', public.admin_prepare_support_attachment(pg_temp.id('ticket'),
  '{"mime": "application/pdf", "size": 500}') ->> 'path');
insert into ids (name, path) values ('fix', public.admin_prepare_support_attachment(pg_temp.id('ticket'),
  '{"mime": "image/jpeg", "size": 700}') ->> 'path');
reset role;
select pg_temp.stored(pg_temp.path('log'), 'application/pdf', 500);
select pg_temp.stored(pg_temp.path('fix'), 'image/jpeg', 700);
do $$ begin perform pg_temp.as_admin(); end $$;
select throws_ok($$select public.admin_add_support_attachment(pg_temp.id('ticket'),
  jsonb_build_object('path', pg_temp.path('log'), 'internal', 'yes'))$$, '22023', 'internal: expected true or false',
  'internal is true or false');
update ids set id = public.admin_add_support_attachment(pg_temp.id('ticket'),
  jsonb_build_object('path', pg_temp.path('log'), 'name', 'server log.pdf', 'internal', true)) where name = 'log';
update ids set id = public.admin_add_support_attachment(pg_temp.id('ticket'),
  jsonb_build_object('path', pg_temp.path('fix'), 'name', 'fixed.jpg')) where name = 'fix';
select is((select array_agg(a ->> 'name' order by a ->> 'name')
           from jsonb_array_elements(public.admin_support_ticket(pg_temp.id('ticket')) -> 'attachments') a),
  array['blank calendar.png', 'fixed.jpg', 'server log.pdf'], 'support sees every file');
reset role;

do $$ begin perform pg_temp.as_s(); end $$;
select is((select array_agg(a ->> 'name' || ' by ' || (a ->> 'author_name') order by a ->> 'name')
           from jsonb_array_elements(pg_temp.seen('ticket')) a),
  array['blank calendar.png by Sam Staff', 'fixed.jpg by MakerZone support'],
  'the business sees support''s files as MakerZone support, never the internal ones');
select throws_ok($$select public.support_attachment_file(pg_temp.id('t1'), pg_temp.id('ticket'), pg_temp.id('log'))$$, 'P0002',
  'file not found', 'nor downloads them');
select throws_ok($$select public.add_support_attachment(pg_temp.id('t1'), pg_temp.id('ticket'),
  jsonb_build_object('path', pg_temp.path('fix'), 'internal', true))$$, '22023', null,
  'and can''t mark its own as internal');
reset role;

-- ── Limits ─────────────────────────────────────────────────────────────────
insert into public.support_ticket_attachments (tenant_id, ticket_id, path, mime, size_bytes, author_type)
select pg_temp.id('t1'), pg_temp.id('ticket'), pg_temp.id('t1') || '/support/' || pg_temp.id('ticket') || '/' || gen_random_uuid() || '.pdf',
       'application/pdf', 10, 'member'
from generate_series(1, 17);
do $$ begin perform pg_temp.as_s(); end $$;
select throws_ok($$select public.prepare_support_attachment(pg_temp.id('t1'), pg_temp.id('ticket'),
  '{"mime": "image/png", "size": 10}')$$, '22023', 'file: a ticket takes at most 20 files', 'at most 20 a ticket');
reset role;
delete from public.support_ticket_attachments where original_name is null and author_type = 'member'
  and path <> pg_temp.path('shot');
select throws_ok($$insert into public.support_ticket_attachments (tenant_id, ticket_id, path, mime, size_bytes, author_type)
  values (pg_temp.id('t1'), pg_temp.id('ticket'), 'x', 'text/html', 10, 'member')$$, '23514', null,
  'the table takes only the allowed types');
select throws_ok($$insert into public.support_ticket_attachments (tenant_id, ticket_id, path, mime, size_bytes, author_type, is_internal)
  values (pg_temp.id('t1'), pg_temp.id('ticket'), 'y', 'image/png', 10, 'member', true)$$, '23514', null,
  'and internal files only from support');
select throws_ok($$insert into public.support_ticket_attachments (tenant_id, ticket_id, path, mime, size_bytes, author_type)
  values (pg_temp.id('t2'), pg_temp.id('ticket'), 'z', 'image/png', 10, 'member')$$, '23503', null,
  'and only on a ticket of the same business');

do $$ begin perform pg_temp.as_s(); end $$;
select public.close_support_ticket(pg_temp.id('t1'), pg_temp.id('ticket'));
select throws_ok($$select public.prepare_support_attachment(pg_temp.id('t1'), pg_temp.id('ticket'),
  '{"mime": "image/png", "size": 10}')$$, 'MZ031', 'this ticket is closed; open a new one',
  'a closed ticket takes no files');
select is(public.support_attachment_file(pg_temp.id('t1'), pg_temp.id('ticket'), pg_temp.id('shot')) ->> 'name', 'blank calendar.png',
  'but its files can still be downloaded');
reset role;
do $$ begin perform pg_temp.as_admin(); end $$;
select throws_ok($$select public.admin_prepare_support_attachment(pg_temp.id('ticket'), '{"mime": "image/png", "size": 1}')$$,
  'MZ031', null, 'from either side');
reset role;

-- ── Not in the business's storage ──────────────────────────────────────────
select is((select count(*)::int from public.files where tenant_id = pg_temp.id('t1')), 0,
  'ticket files are not the business''s files: they don''t use its storage');
select is((app_private.current_usage(pg_temp.id('t1')) ->> 'storage_bytes')::bigint, 0::bigint,
  'nor count towards it');

select * from finish();
rollback;
