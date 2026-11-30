-- Task 2.4: module catalogue and RBAC (migrations 20261130055130_create_rbac and
-- *_sync_platform_catalog, generated from src/modules/registry.ts and role-templates.ts).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(28);

-- ── Tables, RLS, privileges ────────────────────────────────────────────────
select has_table('platform', 'modules', 'platform.modules exists');
select has_table('platform', 'module_dependencies', 'platform.module_dependencies exists');
select has_table('platform', 'permissions', 'platform.permissions exists');
select has_table('platform', 'role_templates', 'platform.role_templates exists');
select has_table('platform', 'role_template_permissions', 'platform.role_template_permissions exists');
select has_table('public', 'roles', 'roles exists');
select has_table('public', 'role_permissions', 'role_permissions exists');
select has_table('public', 'user_roles', 'user_roles exists');

select ok(
  (select bool_and(relrowsecurity) from pg_class
   where oid in ('platform.modules'::regclass, 'platform.module_dependencies'::regclass,
                 'platform.permissions'::regclass, 'platform.role_templates'::regclass,
                 'platform.role_template_permissions'::regclass, 'public.roles'::regclass,
                 'public.role_permissions'::regclass, 'public.user_roles'::regclass)),
  'RLS on all eight tables'
);
select is(
  (select count(*)::int from information_schema.role_table_grants
   where ((table_schema = 'platform') or
          (table_schema = 'public' and table_name in ('roles', 'role_permissions', 'user_roles')))
     and grantee in ('anon', 'authenticated', 'service_role')),
  0,
  'API roles have no privileges yet (granted with policies in 2.8)'
);

-- ── Seeded catalogue ───────────────────────────────────────────────────────
select is((select count(*)::int from platform.modules where is_active), 14, 'the 14 modules of §4 are seeded');
select ok(
  (select is_core and not is_sellable from platform.modules where key = 'core')
    and (select is_sellable and not is_core from platform.modules where key = 'appointments'),
  'is_core / is_sellable are derived from kind'
);
select ok(
  exists (select 1 from platform.module_dependencies
          where module_key = 'appointments' and requires_module_key = 'core' and type = 'hard')
    and exists (select 1 from platform.module_dependencies
                where module_key = 'appointments' and requires_module_key = 'crm' and type = 'soft'),
  'dependencies are seeded as hard (requires) and soft (optional)'
);
select ok(exists (select 1 from platform.permissions where key = 'appointments.appointment.create'),
  'permissions are seeded from the registry');
select is((select count(*)::int from platform.role_templates), 7, 'the seven system role templates are seeded');
select ok((select is_locked from platform.role_templates where key = 'owner')
            and not exists (select 1 from platform.role_templates where is_locked and key <> 'owner'),
  'only the Owner template is locked');
select is(
  (select scope from platform.role_template_permissions
   where role_template_key = 'staff' and permission_key = 'core.staff.view'),
  'own',
  '"(own)" cells are seeded with scope own'
);

-- ── Catalogue constraints ──────────────────────────────────────────────────
select throws_ok(
  $$ insert into platform.permissions (key, module_key, resource, action, description)
     values ('core.customer.fly', 'core', 'customer', 'view', 'x') $$,
  '23514', null, 'a permission key must equal module.resource.action'
);
select throws_ok(
  $$ insert into platform.module_dependencies values ('core', 'core', 'hard') $$,
  '23514', null, 'a module cannot depend on itself'
);

-- ── Tenant roles ───────────────────────────────────────────────────────────
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000c1', 'owner@example.com');
insert into public.tenants (id, slug, legal_name, display_name, business_type, owner_user_id) values
  ('00000000-0000-0000-0000-00000000dd01', 'rbac-one', 'One', 'One', 'salon', '00000000-0000-0000-0000-0000000000c1'),
  ('00000000-0000-0000-0000-00000000dd02', 'rbac-two', 'Two', 'Two', 'salon', '00000000-0000-0000-0000-0000000000c1');
insert into public.tenant_users (id, tenant_id, user_id, is_owner, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000ee01', '00000000-0000-0000-0000-00000000dd01',
   '00000000-0000-0000-0000-0000000000c1', true, true, now());
insert into public.roles (id, tenant_id, key, name, is_system, is_locked, template_key) values
  ('00000000-0000-0000-0000-00000000ff01', '00000000-0000-0000-0000-00000000dd01', 'owner', 'Owner', true, true, 'owner'),
  ('00000000-0000-0000-0000-00000000ff02', '00000000-0000-0000-0000-00000000dd01', 'front_desk', 'Front desk', false, false, null),
  ('00000000-0000-0000-0000-00000000ff03', '00000000-0000-0000-0000-00000000dd02', 'owner', 'Owner', true, true, 'owner');

select throws_ok(
  $$ insert into public.roles (tenant_id, key, name)
     values ('00000000-0000-0000-0000-00000000dd01', 'front_desk', 'Again') $$,
  '23505', null, 'role keys are unique within a tenant'
);
select throws_ok(
  $$ insert into public.roles (tenant_id, key, name, is_locked)
     values ('00000000-0000-0000-0000-00000000dd01', 'custom_locked', 'Custom', true) $$,
  '23514', null, 'only system roles can be locked'
);
select throws_ok(
  $$ insert into public.role_permissions (tenant_id, role_id, permission_key)
     values ('00000000-0000-0000-0000-00000000dd01', '00000000-0000-0000-0000-00000000ff02', 'core.unicorn.view') $$,
  '23503', null, 'roles can only hold permissions from the catalogue'
);
select throws_ok(
  $$ insert into public.user_roles (tenant_id, tenant_user_id, role_id)
     values ('00000000-0000-0000-0000-00000000dd01', '00000000-0000-0000-0000-00000000ee01',
             '00000000-0000-0000-0000-00000000ff03') $$,
  '23503', null, 'a member cannot be given another tenant''s role'
);

insert into public.user_roles (tenant_id, tenant_user_id, role_id) values
  ('00000000-0000-0000-0000-00000000dd01', '00000000-0000-0000-0000-00000000ee01', '00000000-0000-0000-0000-00000000ff02');
select throws_ok(
  $$ delete from public.roles where id = '00000000-0000-0000-0000-00000000ff02' $$,
  '23503', null, 'a role cannot be deleted while assigned'
);
select throws_ok(
  $$ delete from public.roles where id = '00000000-0000-0000-0000-00000000ff01' $$,
  '23514', null, 'system roles cannot be deleted'
);
delete from public.user_roles where role_id = '00000000-0000-0000-0000-00000000ff02';
select lives_ok(
  $$ delete from public.roles where id = '00000000-0000-0000-0000-00000000ff02' $$,
  'an unassigned custom role can be deleted'
);

select has_trigger('public', 'roles', 'set_updated_at', 'updated_at trigger on roles');
select has_trigger('public', 'roles', 'prevent_system_role_delete', 'system role guard on roles');

select * from finish();
rollback;
