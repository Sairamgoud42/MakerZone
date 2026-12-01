-- Task 5.9: logo and favicon (migration 20261201170000_branding_files).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(23);

-- A owns T1 · S is staff in T1 · B owns T2
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000003601', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000003602', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000003603', 's@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
-- Storage paths of the uploaded objects, by name.
create temp table paths (name text primary key, path text);
grant select on paths to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003601'); end $$;
insert into ids values ('t1', public.provision_tenant('bf-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003602'); end $$;
insert into ids values ('t2', public.provision_tenant('bf-two', 'Two', 'Two', 'clinic'));
reset role;

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at)
select '00000000-0000-0000-0000-00000000a603'::uuid, id, '00000000-0000-0000-0000-000000003603'::uuid, true, now()
from ids where name = 't1';
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000a603'::uuid, r.id
from public.roles r where r.tenant_id = (select id from ids where name = 't1') and r.key = 'staff';

-- What the storage API records for uploads (type and size come from here).
insert into paths
select n, (select id from ids where name = 't1')::text || p
from (values
  ('logo1',     '/branding/logo/11111111-1111-4111-8111-111111111111.png'),
  ('logo2',     '/branding/logo/22222222-2222-4222-8222-222222222222.webp'),
  ('svg',       '/branding/logo/33333333-3333-4333-8333-333333333333.png'),
  ('big',       '/branding/logo/44444444-4444-4444-8444-444444444444.png'),
  ('favicon',   '/branding/favicon/55555555-5555-4555-8555-555555555555.ico'),
  ('missing',   '/branding/logo/66666666-6666-4666-8666-666666666666.png'),
  ('elsewhere', '/catalog/item/77777777-7777-4777-8777-777777777777.png')
) as v (n, p);
insert into paths
select 'other', (select id from ids where name = 't2')::text
  || '/branding/logo/88888888-8888-4888-8888-888888888888.png';

insert into storage.objects (bucket_id, name, metadata)
select 'tenant-files', p.path, m.metadata
from paths p
join (values
  ('logo1',     '{"mimetype": "image/png", "size": 20480}'::jsonb),
  ('logo2',     '{"mimetype": "image/webp", "size": 10240}'::jsonb),
  ('svg',       '{"mimetype": "image/svg+xml", "size": 2048}'::jsonb),
  ('big',       '{"mimetype": "image/png", "size": 2097152}'::jsonb),
  ('favicon',   '{"mimetype": "image/x-icon", "size": 4096}'::jsonb),
  ('elsewhere', '{"mimetype": "image/png", "size": 4096}'::jsonb),
  ('other',     '{"mimetype": "image/png", "size": 4096}'::jsonb)
) as m (name, metadata) on m.name = p.name;

select function_privs_are('public', 'set_branding_file', array['uuid', 'text', 'text'], 'anon', array[]::text[],
  'anon cannot attach branding files');
select function_privs_are('public', 'remove_branding_file', array['uuid', 'text'], 'anon', array[]::text[],
  'anon cannot remove branding files');

-- ── Attaching ──────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003601'); end $$;
select lives_ok(
  $$ select public.set_branding_file((select id from ids where name = 't1'), 'logo',
       (select path from paths where name = 'logo1')) $$,
  'the owner attaches an uploaded logo');
select ok(
  (select f.mime = 'image/png' and f.size_bytes = 20480 and f.entity_type = 'tenant_branding'
          and f.uploaded_by = '00000000-0000-0000-0000-000000003601' and f.deleted_at is null
   from public.tenant_branding b join public.files f on f.id = b.logo_file_id
   where b.tenant_id = (select id from ids where name = 't1')),
  'the logo is recorded with the type and size storage saw');
select lives_ok(
  $$ select public.set_branding_file((select id from ids where name = 't1'), 'favicon',
       (select path from paths where name = 'favicon')) $$,
  'an ICO favicon is accepted');
select lives_ok(
  $$ select public.set_branding_file((select id from ids where name = 't1'), 'logo',
       (select path from paths where name = 'logo2')) $$,
  'a new logo replaces the old one');
select ok(
  (select f.path = (select path from paths where name = 'logo2')
   from public.tenant_branding b join public.files f on f.id = b.logo_file_id
   where b.tenant_id = (select id from ids where name = 't1')),
  'the branding points at the new logo');
select ok(
  (select deleted_at is not null from public.files where path = (select path from paths where name = 'logo1')),
  'the replaced logo is soft-deleted');

-- ── Refused ────────────────────────────────────────────────────────────────
select throws_ok(
  $$ select public.set_branding_file((select id from ids where name = 't1'), 'logo',
       (select path from paths where name = 'svg')) $$,
  '22023', null, 'an SVG (stored type) is refused, whatever its extension');
select throws_ok(
  $$ select public.set_branding_file((select id from ids where name = 't1'), 'logo',
       (select path from paths where name = 'big')) $$,
  '22023', null, 'a logo over 1 MB is refused');
select throws_ok(
  $$ select public.set_branding_file((select id from ids where name = 't1'), 'logo',
       (select path from paths where name = 'missing')) $$,
  'P0002', null, 'a file that was never uploaded is refused');
select throws_ok(
  $$ select public.set_branding_file((select id from ids where name = 't1'), 'logo',
       (select path from paths where name = 'elsewhere')) $$,
  '22023', null, 'only files in the branding folder');
select throws_ok(
  $$ select public.set_branding_file((select id from ids where name = 't1'), 'favicon',
       (select path from paths where name = 'logo2')) $$,
  '22023', null, 'a logo upload cannot become the favicon');
select throws_ok(
  $$ select public.set_branding_file((select id from ids where name = 't1'), 'logo',
       (select path from paths where name = 'other')) $$,
  '22023', null, 'another business''s file cannot be attached');
select throws_ok(
  $$ select public.set_branding_file((select id from ids where name = 't1'), 'banner',
       (select path from paths where name = 'logo2')) $$,
  '22023', null, 'only logo and favicon');
select throws_ok(
  $$ select public.set_branding_file((select id from ids where name = 't2'), 'logo',
       (select path from paths where name = 'other')) $$,
  '42501', null, 'another business''s branding cannot be changed');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003603'); end $$;
select throws_ok(
  $$ select public.remove_branding_file((select id from ids where name = 't1'), 'logo') $$,
  '42501', null, 'staff (no settings.update) cannot change the logo');
reset role;

select ok(
  (select count(*) = 3 from audit.logs
   where tenant_id = (select id from ids where name = 't1') and action = 'branding.file_changed'),
  'each change is audited');

-- ── Removing ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003601'); end $$;
select lives_ok(
  $$ select public.remove_branding_file((select id from ids where name = 't1'), 'logo') $$,
  'the owner removes the logo');
select ok(
  (select logo_file_id is null and favicon_file_id is not null
   from public.tenant_branding where tenant_id = (select id from ids where name = 't1')),
  'the logo is gone, the favicon stays');
select ok(
  (select deleted_at is not null from public.files where path = (select path from paths where name = 'logo2')),
  'the removed logo is soft-deleted');
select lives_ok(
  $$ select public.remove_branding_file((select id from ids where name = 't1'), 'logo') $$,
  'removing again does nothing');
reset role;

-- A business that is not active cannot change its branding.
update public.tenants set status = 'suspended' where id = (select id from ids where name = 't1');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003601'); end $$;
select throws_ok(
  $$ select public.remove_branding_file((select id from ids where name = 't1'), 'favicon') $$,
  'MZ005', null, 'a suspended business cannot change its branding');
reset role;

select * from finish();
rollback;
