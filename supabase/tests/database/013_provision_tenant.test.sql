-- Task 3.3: provision_tenant(), slug_availability(), slug rules
-- (migration 20261130113358_provision_tenant). Calls run as a signed-in user.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(28);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000001301', 'owner@example.com'),
  ('00000000-0000-0000-0000-000000001302', 'busy@example.com');

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table result (tenant_id uuid);
grant insert, select on result to authenticated;

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'provision_tenant',
  array['text', 'text', 'text', 'text', 'text', 'text', 'text', 'text'], 'anon', array[]::text[],
  'anon cannot provision');
select function_privs_are('public', 'provision_tenant',
  array['text', 'text', 'text', 'text', 'text', 'text', 'text', 'text'], 'authenticated', array['EXECUTE'],
  'signed-in users can provision');

-- ── Slug rules and availability ────────────────────────────────────────────
select results_eq(
  $$ select app_private.slug_problem(s) from unnest(array['acme-salon', 'Acme', 'ab', 'a--b', 'admin', '']) s $$,
  $$ values (null::text), ('format'), ('format'), ('format'), ('reserved'), ('required') $$,
  'slug_problem: valid, uppercase, too short, double hyphen, reserved, empty'
);

-- ── Provision as the owner ─────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001301'); end $$;
select is(public.slug_availability(' Glow-Salon '), 'available', 'a free slug is available (normalised)');
select lives_ok(
  $$ insert into result select public.provision_tenant('glow-salon', 'Glow Salon Pvt Ltd', 'Glow Salon', 'salon',
       p_branch_name => 'Indiranagar', p_timezone => 'Asia/Kolkata') $$,
  'a signed-in user can provision a business'
);
select is(public.slug_availability('glow-salon'), 'taken', 'the slug is taken afterwards');
select is(public.slug_availability('admin'), 'reserved', 'reserved slugs are reported');
select results_eq($$ select id from public.tenants $$, $$ select tenant_id from result $$,
  'through RLS, the owner sees the new business');
reset role;

-- ── What was created (as postgres) ─────────────────────────────────────────
select ok(
  (select owner_user_id = '00000000-0000-0000-0000-000000001301' and slug = 'glow-salon' and status = 'active'
   from public.tenants where id = (select tenant_id from result)),
  'tenant: slug, owner, active'
);
select ok(
  exists (select 1 from public.tenant_settings where tenant_id = (select tenant_id from result) and currency = 'INR')
    and exists (select 1 from public.tenant_branding where tenant_id = (select tenant_id from result)),
  'settings (default currency) and branding rows exist'
);
select is(
  (select array_agg(k order by k) from public.onboarding_progress, jsonb_object_keys(steps) k
   where tenant_id = (select tenant_id from result)),
  array['business_information', 'business_registration', 'business_type', 'plan_trial'],
  'onboarding marks the steps already completed'
);
select ok(
  (select name = 'Indiranagar' and code = 'MAIN' and is_default and is_active
   from public.tenant_branches where tenant_id = (select tenant_id from result)),
  'a default branch is created'
);
select ok(
  (select is_owner and all_branches and status = 'active' and joined_at is not null
   from public.tenant_users where tenant_id = (select tenant_id from result)),
  'the user is the active owner, with every branch'
);
select is((select count(*)::int from public.roles where tenant_id = (select tenant_id from result) and is_system),
  (select count(*)::int from platform.role_templates), 'every system role is copied');
select is((select count(*)::int from public.role_permissions where tenant_id = (select tenant_id from result)),
  (select count(*)::int from platform.role_template_permissions), 'every template grant is copied');
select is(
  (select r.key from public.user_roles ur join public.roles r on r.id = ur.role_id
   where ur.tenant_id = (select tenant_id from result)),
  'owner', 'the owner holds the Owner role');
select ok(
  (select s.status = 'trialing' and p.key = 'starter'
          and s.trial_ends_at between now() + interval '14 days' - interval '1 minute' and now() + interval '14 days'
   from public.subscriptions s join platform.plans p on p.id = s.plan_id
   where s.tenant_id = (select tenant_id from result)),
  'a 14-day Starter trial is started'
);
select ok(
  exists (select 1 from public.tenant_entitlements
          where tenant_id = (select tenant_id from result) and module_key = 'appointments' and source = 'plan')
    and exists (select 1 from public.tenant_modules
                where tenant_id = (select tenant_id from result) and module_key = 'appointments' and is_enabled),
  'entitlements are computed and plan modules enabled'
);
select ok(
  exists (select 1 from public.outbox_events where tenant_id = (select tenant_id from result) and event_type = 'tenant.provisioned')
    and exists (select 1 from audit.logs where tenant_id = (select tenant_id from result) and action = 'tenant.provisioned'
                and actor_id = '00000000-0000-0000-0000-000000001301'),
  'an outbox event and an audit row are written'
);

-- ── Failures ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001301'); end $$;
select throws_ok(
  $$ select public.provision_tenant('glow-salon', 'Other', 'Other', 'salon') $$,
  '23505', null, 'a taken slug is a conflict');
select throws_ok(
  $$ select public.provision_tenant('admin', 'Other', 'Other', 'salon') $$,
  '23514', null, 'a reserved slug is rejected');
select throws_ok(
  $$ select public.provision_tenant('ent-trial', 'Other', 'Other', 'salon', 'enterprise') $$,
  'MZ002', null, 'custom plans cannot be self-provisioned');
select throws_ok(
  $$ select public.provision_tenant('bad-tz', 'Other', 'Other', 'salon', p_timezone => 'Mars/Phobos') $$,
  '23514', null, 'an invalid timezone is rejected');
reset role;
select is((select count(*)::int from public.tenants where slug in ('ent-trial', 'bad-tz')), 0,
  'a failed provisioning leaves nothing behind (one transaction)');

-- Not signed in.
do $$ begin
  perform set_config('request.jwt.claims', '{"role": "authenticated"}', true);
  perform set_config('role', 'authenticated', true);
end $$;
select throws_ok(
  $$ select public.provision_tenant('no-user', 'X', 'X', 'salon') $$,
  '28000', null, 'provisioning needs a signed-in user');
reset role;

-- Per-user limit (platform setting).
update platform.platform_settings set value = '2'::jsonb where key = 'tenants.max_owned_per_user';
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000001302'); end $$;
select lives_ok(
  $$ select public.provision_tenant('busy-one', 'Busy', 'Busy', 'spa') $$, 'first business');
select lives_ok(
  $$ select public.provision_tenant('busy-two', 'Busy', 'Busy', 'spa') $$, 'second business');
select throws_ok(
  $$ select public.provision_tenant('busy-three', 'Busy', 'Busy', 'spa') $$,
  'MZ001', null, 'the per-user business limit is enforced');
reset role;

select * from finish();
rollback;
