-- Task 2.8: tenant isolation and permission checks through RLS (§13.4 rule 9).
-- Runs queries as real users: set request.jwt.claims + role authenticated.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(35);

-- ── Fixtures (as postgres) ─────────────────────────────────────────────────
-- A owns T1 · S is staff in T1 · B owns T2 · X has no membership · P is a Super Admin.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000801', 'a@example.com'),
  ('00000000-0000-0000-0000-000000000802', 's@example.com'),
  ('00000000-0000-0000-0000-000000000803', 'b@example.com'),
  ('00000000-0000-0000-0000-000000000804', 'x@example.com'),
  ('00000000-0000-0000-0000-000000000805', 'p@example.com');

insert into public.tenants (id, slug, legal_name, display_name, business_type, owner_user_id) values
  ('00000000-0000-0000-0000-00000000f801', 'rls-one', 'One', 'One', 'salon', '00000000-0000-0000-0000-000000000801'),
  ('00000000-0000-0000-0000-00000000f802', 'rls-two', 'Two', 'Two', 'clinic', '00000000-0000-0000-0000-000000000803');
insert into public.tenant_settings (tenant_id) values
  ('00000000-0000-0000-0000-00000000f801'), ('00000000-0000-0000-0000-00000000f802');
insert into public.tenant_branches (tenant_id, name, code, is_default) values
  ('00000000-0000-0000-0000-00000000f801', 'Main', 'MAIN', true),
  ('00000000-0000-0000-0000-00000000f802', 'Main', 'MAIN', true);

insert into public.tenant_users (id, tenant_id, user_id, is_owner, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000c801', '00000000-0000-0000-0000-00000000f801', '00000000-0000-0000-0000-000000000801', true, true, now()),
  ('00000000-0000-0000-0000-00000000c802', '00000000-0000-0000-0000-00000000f801', '00000000-0000-0000-0000-000000000802', false, false, now()),
  ('00000000-0000-0000-0000-00000000c803', '00000000-0000-0000-0000-00000000f802', '00000000-0000-0000-0000-000000000803', true, true, now());

-- System roles copied from the templates (what provisioning will do in 3.3).
insert into public.roles (id, tenant_id, key, name, is_system, is_locked, template_key) values
  ('00000000-0000-0000-0000-00000000a801', '00000000-0000-0000-0000-00000000f801', 'owner', 'Owner', true, true, 'owner'),
  ('00000000-0000-0000-0000-00000000a802', '00000000-0000-0000-0000-00000000f801', 'staff', 'Staff', true, false, 'staff'),
  ('00000000-0000-0000-0000-00000000a803', '00000000-0000-0000-0000-00000000f802', 'owner', 'Owner', true, true, 'owner');
insert into public.role_permissions (tenant_id, role_id, permission_key, scope)
select r.tenant_id, r.id, rtp.permission_key, rtp.scope
from public.roles r
join platform.role_template_permissions rtp on rtp.role_template_key = r.template_key
where r.id in ('00000000-0000-0000-0000-00000000a801', '00000000-0000-0000-0000-00000000a802',
               '00000000-0000-0000-0000-00000000a803');
insert into public.user_roles (tenant_id, tenant_user_id, role_id) values
  ('00000000-0000-0000-0000-00000000f801', '00000000-0000-0000-0000-00000000c801', '00000000-0000-0000-0000-00000000a801'),
  ('00000000-0000-0000-0000-00000000f801', '00000000-0000-0000-0000-00000000c802', '00000000-0000-0000-0000-00000000a802'),
  ('00000000-0000-0000-0000-00000000f802', '00000000-0000-0000-0000-00000000c803', '00000000-0000-0000-0000-00000000a803');

insert into public.subscriptions (id, tenant_id, plan_id, status, trial_ends_at, current_period_end)
select '00000000-0000-0000-0000-00000000e801', '00000000-0000-0000-0000-00000000f801', id, 'trialing',
       now() + interval '14 days', now() + interval '14 days'
from platform.plans where key = 'starter';
insert into public.subscriptions (tenant_id, plan_id, status, current_period_end)
select '00000000-0000-0000-0000-00000000f802', id, 'active', now() + interval '1 month'
from platform.plans where key = 'enterprise';
insert into public.subscription_items (tenant_id, subscription_id, item_type, ref_key) values
  ('00000000-0000-0000-0000-00000000f801', '00000000-0000-0000-0000-00000000e801', 'module', 'crm');

insert into public.invitations (tenant_id, email, token_hash) values
  ('00000000-0000-0000-0000-00000000f801', 'new@example.com', repeat('a', 64));

create temp table audit_rows as
select app_private.record_audit('00000000-0000-0000-0000-00000000f801', 'system', null, 'tenant.updated', 'tenant', 't1') as t1,
       app_private.record_audit('00000000-0000-0000-0000-00000000f802', 'system', null, 'tenant.updated', 'tenant', 't2') as t2;

insert into platform.platform_admins (user_id, role) values ('00000000-0000-0000-0000-000000000805', 'super_admin');

-- Acts as a user for the rest of the transaction (until the next call / reset role).
create function pg_temp.login(p_user uuid, p_aal text default 'aal1') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

-- ══ A: owner of T1 ═════════════════════════════════════════════════════════
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000000801'); end $$;

select results_eq($$ select id from public.tenants $$,
  $$ values ('00000000-0000-0000-0000-00000000f801'::uuid) $$,
  'A sees only their own tenant');
select is((select count(*)::int from public.tenant_branches where tenant_id = '00000000-0000-0000-0000-00000000f802'), 0,
  'A sees no branches of T2');
select is((select count(*)::int from public.tenant_users), 2,
  'A (user.view) sees the members of T1 only');
select lives_ok(
  $$ select public.update_tenant_settings('00000000-0000-0000-0000-00000000f801', '{"timezone": "Asia/Dubai"}') $$,
  'A (settings.update) can change T1 settings (through the function, Task 5.2)');
select throws_ok(
  $$ update public.tenant_settings set timezone = 'Asia/Dubai' where tenant_id = '00000000-0000-0000-0000-00000000f801' $$,
  '42501', null, 'settings are not written directly (Task 5.2)');
select throws_ok(
  $$ select public.update_tenant_settings('00000000-0000-0000-0000-00000000f802', '{"timezone": "Europe/London"}') $$,
  '42501', null, 'A cannot change T2 settings');
select throws_ok(
  $$ insert into public.tenant_branches (tenant_id, name, code) values ('00000000-0000-0000-0000-00000000f801', 'Second', 'SEC') $$,
  '42501', null, 'branches are written only by functions, even with branch.create (Task 3.6)');
select throws_ok(
  $$ insert into public.tenant_branches (tenant_id, name, code) values ('00000000-0000-0000-0000-00000000f802', 'Hijack', 'HJK') $$,
  '42501', null, 'A cannot add a branch to T2');
select throws_ok(
  $$ update public.tenant_users set is_owner = true where tenant_id = '00000000-0000-0000-0000-00000000f801' $$,
  '42501', null, 'memberships cannot be changed directly (functions only)');
select throws_ok($$ select token_hash from public.invitations $$,
  '42501', null, 'invitation token hashes are never readable');
select is((select count(id)::int from public.invitations), 1,
  'A (user.view) lists T1 invitations without the token column');
select is((select count(*)::int from public.subscription_items), 1, 'A (subscription.view) sees T1 subscription items');
-- T1 has two rows: the fixture and A's settings change (update_tenant_settings audits).
select results_eq(
  $$ select distinct tenant_id from audit.logs $$,
  $$ values ('00000000-0000-0000-0000-00000000f801'::uuid) $$,
  'A (audit_log.view) sees T1 audit logs only');
select throws_ok(
  $$ insert into public.files (tenant_id, bucket, path, mime, size_bytes, uploaded_by)
     values ('00000000-0000-0000-0000-00000000f802', 'tenant-files',
             '00000000-0000-0000-0000-00000000f802/core/x.pdf', 'application/pdf', 10, '00000000-0000-0000-0000-000000000801') $$,
  '42501', null, 'A cannot register a file in T2');
select throws_ok(
  $$ insert into public.files (tenant_id, bucket, path, mime, size_bytes, uploaded_by)
     values ('00000000-0000-0000-0000-00000000f801', 'tenant-files',
             '00000000-0000-0000-0000-00000000f801/core/x.pdf', 'application/pdf', 10, '00000000-0000-0000-0000-000000000801') $$,
  '42501', null, 'files are recorded only through functions, even in T1 (Task 6.11)');
select is((select count(*)::int from public.profiles), 1, 'A sees only their own profile');
select is((select count(*)::int from platform.modules), 14, 'platform modules are readable by members');
select results_eq($$ select key from platform.plans order by sort $$,
  $$ values ('starter'), ('growth'), ('professional') $$,
  'A sees public plans but not the custom Enterprise plan');
select is((select count(*)::int from platform.feature_flag_rules), 0, 'tenants never see feature flag rules');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name) values ('tenant-files', '00000000-0000-0000-0000-00000000f802/core/x.pdf') $$,
  '42501', null, 'A cannot upload into T2''s storage folder');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name) values ('tenant-files', '00000000-0000-0000-0000-00000000f801/core/x.pdf') $$,
  '42501', null, 'outside branding, uploads go through signed upload URLs only (Task 6.11)');
select lives_ok(
  $$ insert into storage.objects (bucket_id, name) values ('tenant-files', '00000000-0000-0000-0000-00000000f801/branding/logo/x.png') $$,
  'A can upload into T1''s branding folder');

-- ══ S: staff in T1 ═════════════════════════════════════════════════════════
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000000802'); end $$;

select is((select count(*)::int from public.tenants), 1, 'S sees their tenant');
select results_eq($$ select user_id from public.tenant_users $$,
  $$ values ('00000000-0000-0000-0000-000000000802'::uuid) $$,
  'S (no user.view) sees only their own membership');
select throws_ok(
  $$ select public.update_tenant_settings('00000000-0000-0000-0000-00000000f801', '{"timezone": "Asia/Tokyo"}') $$,
  '42501', null, 'S (no settings.update) cannot change settings');
select throws_ok(
  $$ insert into public.tenant_branches (tenant_id, name, code) values ('00000000-0000-0000-0000-00000000f801', 'Third', 'THR') $$,
  '42501', null, 'S (no branch.create) cannot add a branch');
select is((select count(*)::int from public.subscriptions), 1, 'S sees the subscription status');
select is((select count(*)::int from public.subscription_items), 0, 'S (no subscription.view) sees no subscription items');
select results_eq($$ select key from public.roles $$, $$ values ('staff') $$, 'S sees only their own role');

-- ══ X: no membership, anon ═════════════════════════════════════════════════
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000000804'); end $$;
select is((select count(*)::int from public.tenants) + (select count(*)::int from public.tenant_settings), 0,
  'a user without membership sees no tenant data');

reset role;
set local role anon;
select throws_ok($$ select * from public.tenants $$, '42501', null, 'anon cannot read tenant tables');

-- ══ P: Super Admin ═════════════════════════════════════════════════════════
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000000805', 'aal1'); end $$;
select ok((select count(*) = 0 from platform.platform_settings) and (select count(*) = 1 from platform.platform_admins),
  'without MFA (aal1) an admin sees only their own admin row');

reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000000805', 'aal2'); end $$;
select ok((select count(*) > 0 from platform.platform_settings), 'with MFA (aal2) an admin reads platform settings');
select is((select count(*)::int from public.tenants), 0, 'platform admins do not bypass tenant RLS');

-- ══ Writes that RLS silently filtered ══════════════════════════════════════
reset role;
select results_eq(
  $$ select tenant_id::text, timezone from public.tenant_settings order by 1 $$,
  $$ values ('00000000-0000-0000-0000-00000000f801', 'Asia/Dubai'), ('00000000-0000-0000-0000-00000000f802', 'Asia/Kolkata') $$,
  'A''s update of T2 and S''s update of T1 changed nothing; A''s own update of T1 applied'
);

select * from finish();
rollback;
