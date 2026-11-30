-- Task 2.3: tenant_users, tenant_user_branches, invitations, onboarding_progress
-- (migration 20261130053417_create_memberships).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(36);

-- ── Tables, RLS, privileges ────────────────────────────────────────────────
select has_table('public', 'tenant_users', 'tenant_users exists');
select has_table('public', 'tenant_user_branches', 'tenant_user_branches exists');
select has_table('public', 'invitations', 'invitations exists');
select has_table('public', 'onboarding_progress', 'onboarding_progress exists');

select ok((select relrowsecurity from pg_class where oid = 'public.tenant_users'::regclass), 'RLS on tenant_users');
select ok((select relrowsecurity from pg_class where oid = 'public.tenant_user_branches'::regclass), 'RLS on tenant_user_branches');
select ok((select relrowsecurity from pg_class where oid = 'public.invitations'::regclass), 'RLS on invitations');
select ok((select relrowsecurity from pg_class where oid = 'public.onboarding_progress'::regclass), 'RLS on onboarding_progress');

select is(
  (select count(*)::int from information_schema.role_table_grants
   where table_schema = 'public'
     and table_name in ('tenant_users', 'tenant_user_branches', 'invitations', 'onboarding_progress')
     and grantee in ('anon', 'authenticated', 'service_role')),
  0,
  'API roles have no privileges on these tables yet (granted with policies in 2.8)'
);

-- ── Fixtures: three users, two tenants, a branch in each ───────────────────
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000b1', 'owner@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'admin@example.com'),
  ('00000000-0000-0000-0000-0000000000b3', 'staff@example.com');

insert into public.tenants (id, slug, legal_name, display_name, business_type, owner_user_id) values
  ('00000000-0000-0000-0000-00000000aa01', 'tenant-one', 'One Pvt Ltd', 'One', 'salon', '00000000-0000-0000-0000-0000000000b1'),
  ('00000000-0000-0000-0000-00000000aa02', 'tenant-two', 'Two Pvt Ltd', 'Two', 'clinic', '00000000-0000-0000-0000-0000000000b1');

insert into public.tenant_branches (id, tenant_id, name, code, is_default) values
  ('00000000-0000-0000-0000-00000000bb01', '00000000-0000-0000-0000-00000000aa01', 'Main', 'MAIN', true),
  ('00000000-0000-0000-0000-00000000bb02', '00000000-0000-0000-0000-00000000aa02', 'Main', 'MAIN', true);

-- Make the deferred owner check fire on each statement so throws_ok can see it.
set constraints public.tenant_users_keep_an_owner immediate;

-- ── tenant_users ───────────────────────────────────────────────────────────
select lives_ok(
  $$ insert into public.tenant_users (id, tenant_id, user_id, is_owner, all_branches, joined_at)
     values ('00000000-0000-0000-0000-00000000cc01', '00000000-0000-0000-0000-00000000aa01',
             '00000000-0000-0000-0000-0000000000b1', true, true, now()) $$,
  'an active owner membership is accepted'
);
select throws_ok(
  $$ insert into public.tenant_users (tenant_id, user_id, joined_at)
     values ('00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-0000000000b1', now()) $$,
  '23505', null, 'a user is a member of a tenant only once'
);
select throws_ok(
  $$ insert into public.tenant_users (tenant_id, user_id, is_owner, all_branches, joined_at)
     values ('00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-0000000000b2', true, false, now()) $$,
  '23514', null, 'owners must have all-branch scope'
);
select throws_ok(
  $$ insert into public.tenant_users (tenant_id, user_id, status)
     values ('00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-0000000000b2', 'banned') $$,
  '23514', null, 'unknown membership statuses are rejected'
);

-- Staff member scoped to one branch.
insert into public.tenant_users (id, tenant_id, user_id, joined_at) values
  ('00000000-0000-0000-0000-00000000cc03', '00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-0000000000b3', now());

-- ── The last active owner cannot be removed ────────────────────────────────
select throws_ok(
  $$ update public.tenant_users set is_owner = false where id = '00000000-0000-0000-0000-00000000cc01' $$,
  '23514', null, 'the only owner cannot be demoted'
);
select throws_ok(
  $$ update public.tenant_users set status = 'removed' where id = '00000000-0000-0000-0000-00000000cc01' $$,
  '23514', null, 'the only owner cannot be removed'
);
select throws_ok(
  $$ delete from public.tenant_users where id = '00000000-0000-0000-0000-00000000cc01' $$,
  '23514', null, 'the only owner cannot be deleted'
);
select lives_ok(
  $$ update public.tenant_users set status = 'suspended' where id = '00000000-0000-0000-0000-00000000cc03' $$,
  'other members can change status freely'
);

-- Ownership transfer in one transaction: demote first, promote after, check at the end.
set constraints public.tenant_users_keep_an_owner deferred;
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000cc02', '00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-0000000000b2', true, now());
update public.tenant_users set is_owner = false where id = '00000000-0000-0000-0000-00000000cc01';
update public.tenant_users set is_owner = true where id = '00000000-0000-0000-0000-00000000cc02';
select lives_ok($$ set constraints public.tenant_users_keep_an_owner immediate $$,
  'ownership can be transferred within one transaction');

-- A closed tenant may end up without owners (account closure).
update public.tenants set status = 'closed' where id = '00000000-0000-0000-0000-00000000aa01';
select lives_ok(
  $$ update public.tenant_users set status = 'removed' where id = '00000000-0000-0000-0000-00000000cc02' $$,
  'a closed tenant may lose its last owner'
);
update public.tenants set status = 'active' where id = '00000000-0000-0000-0000-00000000aa01';

-- ── tenant_user_branches ───────────────────────────────────────────────────
select lives_ok(
  $$ insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
     values ('00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-00000000cc03',
             '00000000-0000-0000-0000-00000000bb01') $$,
  'a member can be scoped to a branch of the same tenant'
);
select throws_ok(
  $$ insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
     values ('00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-00000000cc03',
             '00000000-0000-0000-0000-00000000bb02') $$,
  '23503', null, 'a member cannot be scoped to another tenant''s branch'
);
select throws_ok(
  $$ insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
     values ('00000000-0000-0000-0000-00000000aa02', '00000000-0000-0000-0000-00000000cc03',
             '00000000-0000-0000-0000-00000000bb02') $$,
  '23503', null, 'another tenant cannot claim this tenant''s member'
);

-- ── invitations ────────────────────────────────────────────────────────────
select lives_ok(
  $$ insert into public.invitations (tenant_id, email, token_hash)
     values ('00000000-0000-0000-0000-00000000aa01', 'New.Person@Example.com', repeat('a', 64)) $$,
  'a pending invitation is accepted'
);
select throws_ok(
  $$ insert into public.invitations (tenant_id, email, token_hash)
     values ('00000000-0000-0000-0000-00000000aa01', 'new.person@example.com', repeat('b', 64)) $$,
  '23505', null, 'one pending invitation per email per tenant (case-insensitive)'
);
update public.invitations set status = 'revoked', revoked_at = now()
  where tenant_id = '00000000-0000-0000-0000-00000000aa01';
select lives_ok(
  $$ insert into public.invitations (tenant_id, email, token_hash)
     values ('00000000-0000-0000-0000-00000000aa01', 'new.person@example.com', repeat('c', 64)) $$,
  'after revoking, the same email can be invited again'
);
select throws_ok(
  $$ insert into public.invitations (tenant_id, email, token_hash)
     values ('00000000-0000-0000-0000-00000000aa02', 'x@example.com', 'plain-token-not-a-hash') $$,
  '23514', null, 'only a SHA-256 hex hash of the token is stored'
);
select throws_ok(
  $$ update public.invitations set status = 'accepted' where token_hash = repeat('c', 64) $$,
  '23514', null, 'an accepted invitation records who accepted it and when'
);
select throws_ok(
  $$ insert into public.invitations (tenant_id, email, token_hash, expires_at)
     values ('00000000-0000-0000-0000-00000000aa02', 'y@example.com', repeat('d', 64), now() - interval '1 day') $$,
  '23514', null, 'an invitation cannot expire before it was created'
);

-- ── onboarding_progress ────────────────────────────────────────────────────
select lives_ok(
  $$ insert into public.onboarding_progress (tenant_id) values ('00000000-0000-0000-0000-00000000aa01') $$,
  'onboarding progress starts empty'
);
select throws_ok(
  $$ update public.onboarding_progress set steps = '[]'::jsonb $$,
  '23514', null, 'onboarding steps are a JSON object'
);

-- ── Indexes, triggers, function privileges ─────────────────────────────────
select has_index('public', 'tenant_users', 'tenant_users_active_user_idx',
  'partial index for the RLS membership lookup');
select has_trigger('public', 'tenant_users', 'set_updated_at', 'updated_at trigger on tenant_users');
select has_trigger('public', 'invitations', 'set_updated_at', 'updated_at trigger on invitations');
select has_trigger('public', 'onboarding_progress', 'set_updated_at', 'updated_at trigger on onboarding_progress');
select has_trigger('public', 'tenant_users', 'tenant_users_keep_an_owner', 'owner guard trigger on tenant_users');
select function_privs_are('app_private', 'ensure_tenant_keeps_owner', array[]::text[], 'authenticated', array[]::text[],
  'the owner guard is not executable by authenticated');

select * from finish();
rollback;
