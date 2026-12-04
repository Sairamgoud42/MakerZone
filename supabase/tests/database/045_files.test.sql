-- Task 6.11: file uploads (migration 20261204090000_file_uploads).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(37);

-- A owns T1 · S is staff in T1 (customer view/update) · N is a T1 member with
-- no role · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000004501', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000004502', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000004503', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000004504', 'n@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;
create temp table vals (name text primary key, v text);
grant select, insert on vals to authenticated;
create function pg_temp.val(p_name text) returns text language sql stable as $$
  select v from vals where name = p_name
$$;
grant execute on function pg_temp.val(text) to authenticated;

-- prepare_file_upload for a customer document in T1.
create function pg_temp.prepare(p_customer uuid, p_mime text default 'application/pdf', p_size bigint default 2048,
                                p_purpose text default 'customer_document')
returns jsonb language sql as $$
  select public.prepare_file_upload(pg_temp.id('t1'), jsonb_build_object(
    'purpose', p_purpose, 'entity_id', p_customer, 'mime', p_mime, 'size', p_size))
$$;
grant execute on function pg_temp.prepare(uuid, text, bigint, text) to authenticated;
create function pg_temp.register(p_path text, p_customer uuid default null, p_name text default null)
returns uuid language sql as $$
  select public.register_file(pg_temp.id('t1'), jsonb_strip_nulls(jsonb_build_object(
    'purpose', 'customer_document', 'entity_id', coalesce(p_customer, pg_temp.id('c1')),
    'path', p_path, 'name', p_name)))
$$;
grant execute on function pg_temp.register(text, uuid, text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004501'); end $$;
insert into ids values ('t1', public.provision_tenant('fl-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004502'); end $$;
insert into ids values ('t2', public.provision_tenant('fl-two', 'Two', 'Two', 'clinic'));
reset role;

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f503', pg_temp.id('t1'), '00000000-0000-0000-0000-000000004503', true, now()),
  ('00000000-0000-0000-0000-00000000f504', pg_temp.id('t1'), '00000000-0000-0000-0000-000000004504', true, now());
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000f503', r.id
from public.roles r where r.tenant_id = pg_temp.id('t1') and r.key = 'staff';

insert into ids values ('c1', gen_random_uuid()), ('c2', gen_random_uuid()), ('c3', gen_random_uuid()),
  ('cx', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name, deleted_at) values
  (pg_temp.id('c1'), pg_temp.id('t1'), 'Asha', null),
  (pg_temp.id('c2'), pg_temp.id('t1'), 'Ravi', null),
  (pg_temp.id('c3'), pg_temp.id('t1'), 'Gone', now()),
  (pg_temp.id('cx'), pg_temp.id('t2'), 'Other', null);
-- A T1 logo: branding files stay readable by every member.
insert into ids values ('logo', gen_random_uuid());
insert into public.files (id, tenant_id, bucket, path, mime, size_bytes, entity_type, entity_id)
values (pg_temp.id('logo'), pg_temp.id('t1'), 'tenant-files',
        pg_temp.id('t1')::text || '/branding/logo/11111111-1111-4111-8111-111111111111.png',
        'image/png', 100, 'tenant_branding', pg_temp.id('t1'));
insert into storage.objects (bucket_id, name, metadata)
values ('tenant-files', pg_temp.id('t1')::text || '/branding/logo/11111111-1111-4111-8111-111111111111.png',
        '{"mimetype": "image/png", "size": 100}');

select function_privs_are('public', 'prepare_file_upload', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot prepare uploads');
select function_privs_are('public', 'register_file', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot record files');

-- ── Preparing ──────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004501'); end $$;
insert into vals values ('doc', pg_temp.prepare(pg_temp.id('c1')) ->> 'path');
insert into vals values ('png', pg_temp.prepare(pg_temp.id('c1'), 'image/png') ->> 'path');
insert into vals values ('fake', pg_temp.prepare(pg_temp.id('c1')) ->> 'path');
insert into vals values ('big', pg_temp.prepare(pg_temp.id('c1')) ->> 'path');
insert into vals values ('missing', pg_temp.prepare(pg_temp.id('c1')) ->> 'path');
insert into vals values ('ravi', pg_temp.prepare(pg_temp.id('c2')) ->> 'path');
select ok(
  pg_temp.val('doc') ~ ('^' || pg_temp.id('t1') || '/core/customers/' || pg_temp.id('c1')
                        || '/[0-9a-f-]{36}\.pdf$'),
  'the path is {tenant}/core/customers/{customer}/{uuid}.pdf');
select ok(pg_temp.val('png') ~ '\.png$' and pg_temp.val('png') <> pg_temp.val('doc'),
  'each upload gets its own path, with the extension of its type');
select is((pg_temp.prepare(pg_temp.id('c1')) ->> 'max_bytes')::bigint, 10485760::bigint,
  'documents may be up to 10 MB');
select throws_ok($$ select pg_temp.prepare(pg_temp.id('cx')) $$, '22023', 'choose a customer of this business',
  'a customer of another business is refused');
select throws_ok($$ select pg_temp.prepare(pg_temp.id('c3')) $$, '22023', null,
  'a deleted customer is refused');
select throws_ok($$ select pg_temp.prepare(pg_temp.id('c1'), 'image/svg+xml') $$, '22023',
  'use a PDF, PNG, JPEG or WebP file', 'SVG is refused');
select throws_ok($$ select pg_temp.prepare(pg_temp.id('c1'), 'application/pdf', 10485761) $$, '22023',
  'the file must be at most 10 MB', 'over 10 MB is refused');
select throws_ok($$ select pg_temp.prepare(pg_temp.id('c1'), 'application/pdf', 2048, 'anything') $$, '22023',
  null, 'an unknown purpose is refused');
select throws_ok(
  $$ select public.prepare_file_upload(pg_temp.id('t1'), jsonb_build_object(
       'purpose', 'customer_document', 'entity_id', pg_temp.id('c1'), 'mime', 'application/pdf',
       'size', 10, 'path', 'x')) $$,
  '22023', null, 'unknown keys are refused');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004504'); end $$;
select throws_ok($$ select pg_temp.prepare(pg_temp.id('c1')) $$, '42501', null,
  'a member without core.customer.update cannot upload');
reset role;

-- What the storage API records for the uploads.
insert into storage.objects (bucket_id, name, metadata)
select 'tenant-files', pg_temp.val(n), m::jsonb
from (values
  ('doc',  '{"mimetype": "application/pdf", "size": 2048}'),
  ('png',  '{"mimetype": "image/png", "size": 4096}'),
  ('fake', '{"mimetype": "text/html", "size": 2048}'),
  ('big',  '{"mimetype": "application/pdf", "size": 10485761}'),
  ('ravi', '{"mimetype": "application/pdf", "size": 2048}')
) as v (n, m);

-- ── Recording ──────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004503'); end $$;
select lives_ok(
  $$ insert into ids values ('f1', pg_temp.register(pg_temp.val('doc'), null, 'C:\docs\Aadhaar card.pdf')) $$,
  'staff record an uploaded document');
select is(pg_temp.register(pg_temp.val('doc')), pg_temp.id('f1'),
  'recording the same upload again returns the same file');
select throws_ok($$ select pg_temp.register(pg_temp.val('doc'), pg_temp.id('c2')) $$, '22023', null,
  'an upload is recorded only for the customer it was prepared for');
select throws_ok($$ select pg_temp.register(pg_temp.val('missing')) $$, 'P0002', null,
  'an upload that never reached storage is refused');
select throws_ok($$ select pg_temp.register(pg_temp.val('fake')) $$, '22023', null,
  'the type storage recorded decides (an HTML file named .pdf is refused)');
select throws_ok($$ select pg_temp.register(pg_temp.val('big')) $$, '22023', null,
  'the size storage recorded decides');
select throws_ok(
  $$ select pg_temp.register(pg_temp.id('t1') || '/branding/logo/11111111-1111-4111-8111-111111111111.png') $$,
  '22023', null, 'only paths prepare_file_upload gives are recorded');
reset role;
select ok(
  (select original_name = 'Aadhaar card.pdf' and mime = 'application/pdf' and size_bytes = 2048
          and purpose = 'customer_document' and entity_type = 'customer' and entity_id = pg_temp.id('c1')
          and uploaded_by = '00000000-0000-0000-0000-000000004503'
   from public.files where id = pg_temp.id('f1')),
  'the file is recorded with the type and size storage saw, and a clean name');
select is(
  (select count(*)::int from audit.logs where action = 'file.uploaded' and entity_id = pg_temp.id('f1')::text),
  1, 'the upload is audited once');

-- ── Reading ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004503'); end $$;
select results_eq($$ select id from public.files where entity_type = 'customer' $$,
  $$ values (pg_temp.id('f1')) $$, 'staff (core.customer.view) see customer documents');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004504'); end $$;
select is((select count(*)::int from public.files where entity_type = 'customer'), 0,
  'a member without core.customer.view sees no customer documents');
select is((select count(*)::int from public.files where id = pg_temp.id('logo')), 1,
  'every member sees the branding images');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004502'); end $$;
select is((select count(*)::int from public.files where tenant_id = pg_temp.id('t1')), 0,
  'another business sees none of T1''s files');
reset role;

-- ── Storage: own-session access is limited to the branding folder ──────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004501'); end $$;
select is((select count(*)::int from storage.objects where name = pg_temp.val('doc')), 0,
  'documents are not readable with the session (only through signed URLs)');
select is(
  (select count(*)::int from storage.objects
   where name = pg_temp.id('t1')::text || '/branding/logo/11111111-1111-4111-8111-111111111111.png'),
  1, 'branding images are');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name)
     values ('tenant-files', pg_temp.id('t1') || '/core/customers/' || pg_temp.id('c1') || '/x.pdf') $$,
  '42501', null, 'documents cannot be uploaded with the session');
select throws_ok(
  $$ insert into public.files (tenant_id, bucket, path, mime, size_bytes, uploaded_by)
     values (pg_temp.id('t1'), 'tenant-files', pg_temp.id('t1') || '/core/x.pdf', 'application/pdf', 1,
             '00000000-0000-0000-0000-000000004501') $$,
  '42501', null, 'files rows are written only by functions');
reset role;

-- ── Removing ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004504'); end $$;
select throws_ok($$ select public.remove_file(pg_temp.id('f1')) $$, '42501', null,
  'a member without core.customer.update cannot remove a document');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004502'); end $$;
select throws_ok($$ select public.remove_file(pg_temp.id('f1')) $$, 'P0002', null,
  'another business cannot remove it (not found)');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004501'); end $$;
select throws_ok($$ select public.remove_file(pg_temp.id('logo')) $$, '22023', null,
  'branding images are changed from the branding settings');
select lives_ok($$ select public.remove_file(pg_temp.id('f1')) $$, 'the owner removes the document');
select lives_ok($$ select public.remove_file(pg_temp.id('f1')) $$, 'removing again does nothing');
reset role;
select ok((select deleted_at is not null from public.files where id = pg_temp.id('f1')),
  'the document is soft-deleted (the cleanup job removes the object)');
select is(
  (select count(*)::int from audit.logs where action = 'file.deleted' and entity_id = pg_temp.id('f1')::text),
  1, 'the removal is audited once');

-- A business that is not active takes no uploads.
update public.tenants set status = 'suspended' where id = pg_temp.id('t1');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004501'); end $$;
select throws_ok($$ select pg_temp.prepare(pg_temp.id('c1')) $$, 'MZ005', null,
  'a suspended business takes no uploads');
reset role;

select * from finish();
rollback;
