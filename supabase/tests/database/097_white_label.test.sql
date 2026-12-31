-- Task 12.5: white label (migration 20270116090000_white_label). The logo and
-- favicon versions on the public site, the image behind them, and the
-- branding of team invitations, and of auth emails for its own team only.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(37);

-- A owns T1 · S is staff in T1 · I is invited to T1 · R was removed from T1 · B owns T2
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000009701', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000009702', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000009703', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000009704', 'i@example.com', now()),
  ('00000000-0000-0000-0000-000000009705', 'r@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create temp table paths (name text primary key, path text);
grant select on paths to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009701'); end $$;
insert into ids values ('t1', public.provision_tenant('wl-one', 'One Pvt Ltd', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009702'); end $$;
insert into ids values ('t2', public.provision_tenant('wl-two', 'Two', 'Two', 'clinic'));
reset role;

insert into public.tenant_users (tenant_id, user_id, status, all_branches, joined_at)
select id, u.user_id, u.status, true, case when u.status = 'invited' then null else now() end
from ids
cross join (values
  ('00000000-0000-0000-0000-000000009703'::uuid, 'active'),
  ('00000000-0000-0000-0000-000000009704'::uuid, 'invited'),
  ('00000000-0000-0000-0000-000000009705'::uuid, 'removed')
) as u (user_id, status)
where name = 't1';

insert into paths
select n, (select id from ids where name = 't1')::text || p
from (values
  ('logo',    '/branding/logo/11111111-1111-4111-8111-111111111197.png'),
  ('favicon', '/branding/favicon/55555555-5555-4555-8555-555555555597.ico')
) as v (n, p);
insert into storage.objects (bucket_id, name, metadata)
select 'tenant-files', p.path, m.metadata
from paths p
join (values
  ('logo',    '{"mimetype": "image/png", "size": 20480}'::jsonb),
  ('favicon', '{"mimetype": "image/x-icon", "size": 4096}'::jsonb)
) as m (name, metadata) on m.name = p.name;

-- ── Who may call them ──────────────────────────────────────────────────────
select function_privs_are('public', 'branding_image', array['text', 'text'], 'anon', array[]::text[],
  'anon cannot read branding image paths');
select function_privs_are('public', 'branding_image', array['text', 'text'], 'authenticated', array[]::text[],
  'signed-in users cannot either (the app streams the image)');
select function_privs_are('public', 'branding_image', array['text', 'text'], 'service_role', array['EXECUTE'],
  'the service role can');
select function_privs_are('public', 'email_branding', array['uuid'], 'anon', array[]::text[],
  'anon cannot read email branding');
select function_privs_are('public', 'email_branding', array['uuid'], 'authenticated', array[]::text[],
  'signed-in users cannot either');
select function_privs_are('public', 'email_branding', array['uuid'], 'service_role', array['EXECUTE'],
  'the service role can (team invitations)');
select function_privs_are('public', 'auth_email_branding', array['text', 'uuid'], 'anon', array[]::text[],
  'anon cannot read auth email branding');
select function_privs_are('public', 'auth_email_branding', array['text', 'uuid'], 'authenticated', array[]::text[],
  'signed-in users cannot either');
select function_privs_are('public', 'auth_email_branding', array['text', 'uuid'], 'service_role', array['EXECUTE'],
  'the service role can (the Send Email Hook)');

-- ── Versions on the public site ────────────────────────────────────────────
select is(public.public_site_by_slug('wl-one') -> 'logo_version', 'null'::jsonb,
  'no logo yet: no logo version');
select is(public.public_site_by_slug('wl-one') -> 'favicon_version', 'null'::jsonb,
  'no favicon yet: no favicon version');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009701'); end $$;
select lives_ok(
  $$ select public.set_branding_file((select id from ids where name = 't1'), 'logo',
       (select path from paths where name = 'logo')) $$,
  'the owner attaches a logo');
select lives_ok(
  $$ select public.set_branding_file((select id from ids where name = 't1'), 'favicon',
       (select path from paths where name = 'favicon')) $$,
  'and a favicon');
reset role;

select is(public.public_site_by_slug('wl-one') ->> 'logo_version',
  (select left(md5(logo_file_id::text), 12) from public.tenant_branding
   where tenant_id = (select id from ids where name = 't1')),
  'the logo version names the file, not its path');
select is(public.public_site_by_slug('wl-one') ->> 'favicon_version',
  (select left(md5(favicon_file_id::text), 12) from public.tenant_branding
   where tenant_id = (select id from ids where name = 't1')),
  'and the favicon''s');
select ok(position('branding/' in public.public_site_by_slug('wl-one')::text) = 0,
  'the public site never shows storage paths');

-- ── The image behind a version ─────────────────────────────────────────────
select is(public.branding_image('wl-one', 'logo'),
  jsonb_build_object('path', (select path from paths where name = 'logo'), 'mime', 'image/png',
                     'version', public.public_site_by_slug('wl-one') ->> 'logo_version'),
  'the logo''s path, type and version');
select is(public.branding_image('  WL-One ', 'favicon') ->> 'mime', 'image/x-icon',
  'the favicon, by a slug as typed');
select is(public.branding_image('wl-one', 'banner'), null, 'only logos and favicons');
select is(public.branding_image('wl-two', 'logo'), null, 'a business without a logo has none');
select is(public.branding_image('no-such-business', 'logo'), null, 'an unknown business has none');

-- ── Auth email branding: the business's own team only ──────────────────────
select is(public.auth_email_branding('wl-one', '00000000-0000-0000-0000-000000009701'),
  jsonb_build_object('tenant_id', (select id from ids where name = 't1'), 'slug', 'wl-one',
                     'name', 'One', 'email_from_name', 'One', 'primary_colour', null,
                     'logo_version', public.public_site_by_slug('wl-one') ->> 'logo_version'),
  'the owner gets the business''s branding, named as customers see it');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009701'); end $$;
select lives_ok(
  $$ select public.update_tenant_branding((select id from ids where name = 't1'),
       '{"app_name": "One Spa", "primary_colour": "#0F766E"}'::jsonb) $$,
  'the owner names the app and picks a colour');
reset role;
select is(public.auth_email_branding('wl-one', '00000000-0000-0000-0000-000000009701')
            - 'tenant_id' - 'slug' - 'logo_version',
  '{"name": "One Spa", "email_from_name": "One Spa", "primary_colour": "#0f766e"}'::jsonb,
  'the app name is used (the colour as stored), and sends the email too');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009701'); end $$;
select lives_ok(
  $$ select public.update_tenant_branding((select id from ids where name = 't1'),
       '{"email_from_name": "One Spa Team"}'::jsonb) $$,
  'the owner names the email sender');
reset role;
select is(public.auth_email_branding('wl-one', '00000000-0000-0000-0000-000000009701') ->> 'email_from_name',
  'One Spa Team', 'the sender name is the one chosen');

select is(public.email_branding((select id from ids where name = 't1')),
  public.auth_email_branding('wl-one', '00000000-0000-0000-0000-000000009701'),
  'invitations wear the same branding');
select is(public.email_branding((select id from ids where name = 't2')) ->> 'name', 'Two',
  'whoever they go to: a business without branding goes by its name');
select is(public.email_branding('00000000-0000-0000-0000-0000000097ff'), null,
  'an unknown business has none');
select isnt(public.auth_email_branding('wl-one', '00000000-0000-0000-0000-000000009703'), null,
  'staff get it');
select isnt(public.auth_email_branding('wl-one', '00000000-0000-0000-0000-000000009704'), null,
  'so does someone invited (their first sign-in)');
select is(public.auth_email_branding('wl-one', '00000000-0000-0000-0000-000000009705'), null,
  'not someone who was removed');
select is(public.auth_email_branding('wl-one', '00000000-0000-0000-0000-000000009702'), null,
  'nor another business''s owner: a link naming a business brands nobody else''s email');

-- ── Removed images, closed businesses ──────────────────────────────────────
do $$ begin
  perform pg_temp.login('00000000-0000-0000-0000-000000009701');
  perform public.remove_branding_file((select id from ids where name = 't1'), 'favicon');
end $$;
reset role;
select is(public.branding_image('wl-one', 'favicon'), null, 'a removed favicon is gone');

update public.tenants set status = 'suspended' where id = (select id from ids where name = 't1');
select is(public.branding_image('wl-one', 'logo'), null, 'a suspended business shows no logo');
select is(public.auth_email_branding('wl-one', '00000000-0000-0000-0000-000000009701'), null,
  'and brands no auth emails');
select is(public.email_branding((select id from ids where name = 't1')), null,
  'nor invitations');

select * from finish();
rollback;
