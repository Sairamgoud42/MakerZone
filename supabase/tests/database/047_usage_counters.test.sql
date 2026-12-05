-- Task 6.13: usage counters wired (migration 20261204110000_usage_counters).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(18);

-- A owns T1 (starter plan) · U, V and W are invited to T1 · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000004701', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000004702', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000004703', 'u@example.com', now()),
  ('00000000-0000-0000-0000-000000004704', 'v@example.com', now());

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

-- A file of n bytes in T1, as register_file / set_branding_file record one.
create function pg_temp.file(p_bytes bigint, p_deleted boolean default false) returns void language sql as $$
  insert into public.files (tenant_id, bucket, path, mime, size_bytes, entity_type, entity_id, deleted_at)
  values (pg_temp.id('t1'), 'tenant-files', pg_temp.id('t1') || '/branding/logo/' || gen_random_uuid() || '.png',
          'image/png', p_bytes, 'tenant_branding', pg_temp.id('t1'), case when p_deleted then now() end)
$$;
create function pg_temp.usage(p_metric text) returns bigint language sql as $$
  select (app_private.current_usage(pg_temp.id('t1')) ->> p_metric)::bigint
$$;
-- A Super Admin override, as admin_set_limit_override leaves it.
create function pg_temp.limit_to(p_metric text, p_hard bigint) returns void language plpgsql as $$
begin
  insert into public.tenant_limit_overrides (tenant_id, metric_key, hard_limit, reason)
  values (pg_temp.id('t1'), p_metric, p_hard, 'usage test');
  perform app_private.recompute_entitlements(pg_temp.id('t1'));
end;
$$;
-- prepare_file_upload of a customer document of n bytes.
create function pg_temp.prepare(p_bytes bigint) returns jsonb language sql as $$
  select public.prepare_file_upload(pg_temp.id('t1'), jsonb_build_object(
    'purpose', 'customer_document', 'entity_id', pg_temp.id('asha'), 'mime', 'application/pdf', 'size', p_bytes))
$$;
grant execute on function pg_temp.prepare(bigint) to authenticated;
create function pg_temp.invite(p_email text, p_token text) returns jsonb language sql as $$
  select public.create_invitation(pg_temp.id('t1'), p_email, array[pg_temp.id('staff')], '{}', true, p_token)
$$;
grant execute on function pg_temp.invite(text, text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004701'); end $$;
insert into ids values ('t1', public.provision_tenant('uc-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004702'); end $$;
insert into ids values ('t2', public.provision_tenant('uc-two', 'Two', 'Two', 'clinic'));
reset role;
insert into ids select 'staff', id from public.roles where tenant_id = pg_temp.id('t1') and key = 'staff';
insert into ids values ('asha', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name) values (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha');
insert into public.customers (tenant_id, full_name) values (pg_temp.id('t1'), 'Ravi');
insert into public.customers (tenant_id, full_name, deleted_at) values (pg_temp.id('t1'), 'Gone', now());
insert into public.customers (tenant_id, full_name) values (pg_temp.id('t2'), 'Other');

-- ── Counting ───────────────────────────────────────────────────────────────
do $$ begin
  perform pg_temp.file(3000);
  perform pg_temp.file(2000);
  perform pg_temp.file(5000, true);
end $$;
select is(pg_temp.usage('storage_bytes'), 5000::bigint,
  'storage is the size of the live files (removed ones do not count)');
select is(pg_temp.usage('customers'), 2::bigint, 'customers are counted live (deleted ones do not count)');
select is(pg_temp.usage('users'), 1::bigint, 'users are the active members');
select is(pg_temp.usage('branches'), 1::bigint, 'branches are the active branches');
select is((app_private.current_usage(pg_temp.id('t2')) ->> 'storage_bytes')::bigint, 0::bigint,
  'each business counts its own files only');
select is(
  array[app_private.format_bytes(1073741824), app_private.format_bytes(10737418240),
        app_private.format_bytes(1610612736), app_private.format_bytes(5242880),
        app_private.format_bytes(2048), app_private.format_bytes(10)],
  array['1 GB', '10 GB', '1.5 GB', '5 MB', '2 KB', '10 B'],
  'limits are shown as people read them');

-- ── Storage ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.limit_to('storage_bytes', 10000); end $$;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004701'); end $$;
select throws_ok($$ select pg_temp.prepare(6000) $$, 'MZ016', 'your plan allows 10 KB of file storage',
  'an upload that would go over the limit is refused before any bytes are sent');
select lives_ok($$ select pg_temp.prepare(5000) $$, 'one that fits exactly is fine');
reset role;
select throws_ok($$ select pg_temp.file(6000) $$, 'MZ016', null,
  'recording a file checks the limit again (two uploads cannot both squeeze in)');
select lives_ok($$ select pg_temp.file(5000) $$, 'up to the limit is fine');
select is(pg_temp.usage('storage_bytes'), 10000::bigint, 'the business is now full');
update public.files set deleted_at = now() where tenant_id = pg_temp.id('t1') and size_bytes = 3000;
select lives_ok($$ select pg_temp.file(3000) $$, 'removing a file frees its space');

-- ── Users ──────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.limit_to('users', 2); end $$;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004701'); end $$;
select lives_ok($$ select pg_temp.invite('u@example.com', repeat('a', 64)) $$, 'A invites U (1 of 2 users)');
select lives_ok($$ select pg_temp.invite('v@example.com', repeat('b', 64)) $$,
  'and V: invitations waiting do not count');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004703'); end $$;
select is(public.accept_invitation(repeat('a', 64)), pg_temp.id('t1'), 'U joins: 2 of 2 users');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004704'); end $$;
select throws_ok($$ select public.accept_invitation(repeat('b', 64)) $$, 'MZ016', null,
  'V can''t join a business that is full');
reset role;
select is(
  (select status from public.invitations where token_hash = repeat('b', 64)), 'pending',
  'V''s invitation stays open, for when there is room');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000004701'); end $$;
select throws_ok($$ select pg_temp.invite('w@example.com', repeat('c', 64)) $$, 'MZ016', null,
  'and nobody more can be invited');
reset role;

select * from finish();
rollback;
