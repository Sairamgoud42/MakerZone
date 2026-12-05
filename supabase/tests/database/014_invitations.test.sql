-- Task 3.4: invitations (migration 20261130114843_invitations).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(31);

-- A owns T1 · B owns T2 · M is a branch manager in T1 (one branch) · S is staff in T1
-- N is the invitee (confirmed email) · W is another user (wrong email)
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000001401', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000001402', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000001403', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000001404', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000001405', 'n@example.com', now()),
  ('00000000-0000-0000-0000-000000001406', 'w@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

-- Tenants through the real provisioning.
create temp table ids (t1 uuid, t2 uuid);
grant select, insert, update on ids to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001401'); end $$;
insert into ids (t1) select public.provision_tenant('inv-one', 'One', 'One', 'salon');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001402'); end $$;
update ids set t2 = public.provision_tenant('inv-two', 'Two', 'Two', 'clinic');
reset role;

-- Fixture ids (as postgres).
create temp table fx as
select i.t1, i.t2,
       (select id from public.tenant_branches where tenant_id = i.t1 and is_default) as main_branch,
       (select id from public.roles where tenant_id = i.t1 and key = 'staff') as staff_role,
       (select id from public.roles where tenant_id = i.t1 and key = 'business_admin') as admin_role,
       (select id from public.roles where tenant_id = i.t1 and key = 'owner') as owner_role,
       (select id from public.roles where tenant_id = i.t1 and key = 'branch_manager') as bm_role,
       (select id from public.roles where tenant_id = i.t2 and key = 'staff') as t2_staff_role
from ids i;
grant select on fx to authenticated;

-- M: branch manager scoped to MAIN; S: staff.
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at)
select '00000000-0000-0000-0000-00000000c403'::uuid, t1, '00000000-0000-0000-0000-000000001403'::uuid, false, now() from fx
union all
select '00000000-0000-0000-0000-00000000c404'::uuid, t1, '00000000-0000-0000-0000-000000001404'::uuid, false, now() from fx;
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id)
select t1, '00000000-0000-0000-0000-00000000c403'::uuid, main_branch from fx;
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select t1, '00000000-0000-0000-0000-00000000c403'::uuid, bm_role from fx
union all
select t1, '00000000-0000-0000-0000-00000000c404'::uuid, staff_role from fx;

-- Owner, M and S fill the starter plan's 3 users; inviting is held to the
-- plan since Task 6.13 (tested in 047), so T1 gets room here.
insert into public.tenant_limit_overrides (tenant_id, metric_key, hard_limit, reason)
select t1, 'users', 10, 'invitation tests' from fx;
do $$ begin perform app_private.recompute_entitlements((select t1 from fx)); end $$;

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'create_invitation',
  array['uuid', 'text', 'uuid[]', 'uuid[]', 'boolean', 'text'], 'anon', array[]::text[], 'anon cannot invite');
select function_privs_are('public', 'accept_invitation', array['text'], 'anon', array[]::text[],
  'anon cannot accept (sign in first)');
select function_privs_are('public', 'invitation_preview', array['text'], 'anon', array['EXECUTE'],
  'anyone with the token can preview');

-- ── Create (as the owner) ──────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001401'); end $$;
select is(
  (select public.create_invitation(t1, ' N@Example.com ', array[staff_role], array[main_branch], false, repeat('1', 64))
          ->> 'email' from fx),
  'n@example.com', 'the owner invites a new member (email normalised)'
);
select throws_ok(
  $$ select public.create_invitation(t1, 'n@example.com', array[staff_role], array[main_branch], false, repeat('2', 64)) from fx $$,
  '23505', null, 'one pending invitation per email'
);
select throws_ok(
  $$ select public.create_invitation(t1, 'x@example.com', array[owner_role], '{}', true, repeat('3', 64)) from fx $$,
  'MZ007', null, 'the Owner role cannot be given by invitation'
);
select throws_ok(
  $$ select public.create_invitation(t1, 'x@example.com', array[t2_staff_role], '{}', true, repeat('3', 64)) from fx $$,
  '23503', null, 'roles of another business are rejected'
);
select throws_ok(
  $$ select public.create_invitation(t1, 'x@example.com', '{}', '{}', true, repeat('3', 64)) from fx $$,
  'MZ011', null, 'at least one role is required'
);
select throws_ok(
  $$ select public.create_invitation(t1, 'x@example.com', array[staff_role], '{}', false, repeat('3', 64)) from fx $$,
  'MZ011', null, 'branch scope: all branches or at least one branch'
);
select throws_ok(
  $$ select public.create_invitation(t1, 's@example.com', array[staff_role], '{}', true, repeat('3', 64)) from fx $$,
  'MZ006', null, 'existing members cannot be invited again'
);
select throws_ok(
  $$ select public.create_invitation(t2, 'x@example.com', array[t2_staff_role], '{}', true, repeat('3', 64)) from fx $$,
  '42501', null, 'nobody can invite into a business where they lack user.create'
);
reset role;

-- ── Branch manager (user.create in assigned branches only) ─────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001403'); end $$;
select throws_ok(
  $$ select public.create_invitation(t1, 'x@example.com', array[admin_role], array[main_branch], false, repeat('4', 64)) from fx $$,
  '42501', null, 'nobody can grant permissions they do not hold'
);
select throws_ok(
  $$ select public.create_invitation(t1, 'x@example.com', array[staff_role], '{}', true, repeat('4', 64)) from fx $$,
  '42501', null, 'a branch-scoped inviter cannot invite to all branches'
);
select lives_ok(
  $$ select public.create_invitation(t1, 'x@example.com', array[staff_role], array[main_branch], false, repeat('4', 64)) from fx $$,
  'a branch manager invites staff into their own branch'
);
reset role;

-- Invitation ids by name (as postgres): API roles cannot read token_hash.
create temp table inv as
select case token_hash when repeat('1', 64) then 'n' else 'x' end as name, id
from public.invitations where token_hash in (repeat('1', 64), repeat('4', 64));
grant select on inv to authenticated;

-- ── Staff (no user.create) ─────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001404'); end $$;
select throws_ok(
  $$ select public.create_invitation(t1, 'y@example.com', array[staff_role], array[main_branch], false, repeat('5', 64)) from fx $$,
  '42501', null, 'staff cannot invite'
);
select throws_ok(
  $$ select public.revoke_invitation((select id from inv where name = 'n')) $$,
  'P0002', null, 'staff cannot revoke (answered as not found)'
);
reset role;

-- ── Preview (no session) ───────────────────────────────────────────────────
set local role anon;
select results_eq(
  $$ select p ->> 'status', p ->> 'tenant_display_name', p ->> 'email', p ->> 'inviter_name'
     from (select public.invitation_preview(repeat('1', 64)) as p) x $$,
  $$ values ('pending', 'One', 'n@example.com', 'a@example.com') $$,
  'the preview shows status, business, email and inviter'
);
select is(public.invitation_preview(repeat('f', 64)), null, 'an unknown token has no preview');
reset role;

-- ── Accept ─────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001406'); end $$;
select throws_ok($$ select public.accept_invitation(repeat('1', 64)) $$, 'MZ009', null,
  'only the invited email can accept');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001405'); end $$;
select throws_ok($$ select public.accept_invitation(repeat('e', 64)) $$, 'P0002', null, 'an unknown token is not found');
select is((select public.accept_invitation(repeat('1', 64))), (select t1 from fx), 'the invitee accepts and joins');
select throws_ok($$ select public.accept_invitation(repeat('1', 64)) $$, 'MZ008', null,
  'an accepted invitation cannot be used again');
reset role;

select ok(
  (select tu.status = 'active' and not tu.all_branches and not tu.is_owner
   from public.tenant_users tu join fx on tu.tenant_id = fx.t1
   where tu.user_id = '00000000-0000-0000-0000-000000001405'),
  'the new member is active, not an owner, branch-scoped'
);
select results_eq(
  $$ select r.key, tub.branch_id = fx.main_branch
     from public.tenant_users tu
     join fx on tu.tenant_id = fx.t1
     join public.user_roles ur on ur.tenant_user_id = tu.id
     join public.roles r on r.id = ur.role_id
     join public.tenant_user_branches tub on tub.tenant_user_id = tu.id
     where tu.user_id = '00000000-0000-0000-0000-000000001405' $$,
  $$ values ('staff', true) $$,
  'the new member has the invited role and branch'
);
select ok(
  exists (select 1 from audit.logs where action = 'invitation.accepted'
          and actor_id = '00000000-0000-0000-0000-000000001405'),
  'acceptance is audited'
);

-- ── Resend (rotates the token) ─────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001401'); end $$;
select throws_ok(
  $$ select public.resend_invitation((select id from inv where name = 'x'), repeat('6', 64)) $$,
  'MZ003', null, 'an invitation cannot be resent within a minute'
);
reset role;
update public.invitations set last_sent_at = now() - interval '2 minutes' where token_hash = repeat('4', 64);
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001401'); end $$;
select lives_ok(
  $$ select public.resend_invitation((select id from inv where name = 'x'), repeat('6', 64)) $$,
  'the owner resends an invitation');
reset role;
select ok(
  public.invitation_preview(repeat('4', 64)) is null and public.invitation_preview(repeat('6', 64)) is not null,
  'resending replaces the token (the old link stops working)'
);

-- ── Expiry and revocation ──────────────────────────────────────────────────
update public.invitations set created_at = now() - interval '9 days', expires_at = now() - interval '1 day'
  where token_hash = repeat('6', 64);
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001401'); end $$;
select is((public.invitation_preview(repeat('6', 64))) ->> 'status', 'expired', 'an expired invitation previews as expired');
select lives_ok(
  $$ select public.revoke_invitation((select id from inv where name = 'x')) $$,
  'the owner revokes an invitation');
select throws_ok(
  $$ select public.revoke_invitation((select id from inv where name = 'x')) $$,
  'MZ008', null, 'a revoked invitation cannot be revoked again');
reset role;

select * from finish();
rollback;
