-- Task 11.8: custom roles and their permissions (migration 20270109090000).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(57);

-- A owns T1 · D is its Business Admin (no subscription.update) · S is staff
-- (no roles) · R holds custom roles given below · X was removed · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000009001', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000009002', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000009003', 'd@example.com', now()),
  ('00000000-0000-0000-0000-000000009004', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000009005', 'r@example.com', now()),
  ('00000000-0000-0000-0000-000000009006', 'x@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert, delete on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;
create function pg_temp.role(p_tenant text, p_key text) returns uuid language sql stable as $$
  select id from public.roles where tenant_id = pg_temp.id(p_tenant) and key = p_key
$$;
grant execute on function pg_temp.role(text, text) to authenticated;
-- "key scope" of a role's permissions, in order.
create function pg_temp.grants(p_role text) returns text[] language sql stable as $$
  select array(select permission_key || ' ' || scope from public.role_permissions
               where role_id = pg_temp.id(p_role) order by permission_key)
$$;
grant execute on function pg_temp.grants(text) to authenticated;
create function pg_temp.holds(p_user uuid, p_key text) returns boolean language sql stable as $$
  select exists (select 1 from app_private.user_permission_keys(p_user, pg_temp.id('t1')) k where k = p_key)
$$;
create function pg_temp.new_role(p_name text, p_role jsonb) returns void language plpgsql as $$
begin
  insert into ids values (p_name, public.create_role(pg_temp.id('t1'), p_role));
end;
$$;
grant execute on function pg_temp.new_role(text, jsonb) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009001'); end $$;
insert into ids values ('t1', public.provision_tenant('roles-one', 'One', 'One', 'salon', p_plan_key => 'professional'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009002'); end $$;
insert into ids values ('t2', public.provision_tenant('roles-two', 'Two', 'Two', 'salon'));
reset role;

insert into ids values ('d', gen_random_uuid()), ('s', gen_random_uuid()), ('r', gen_random_uuid()),
  ('x', gen_random_uuid());
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at, status) values
  (pg_temp.id('d'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000009003', true, now(), 'active'),
  (pg_temp.id('s'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000009004', true, now(), 'active'),
  (pg_temp.id('r'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000009005', true, now(), 'active'),
  (pg_temp.id('x'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000009006', true, now(), 'removed');
insert into public.user_roles (tenant_id, tenant_user_id, role_id) values
  (pg_temp.id('t1'), pg_temp.id('d'), pg_temp.role('t1', 'business_admin')),
  (pg_temp.id('t1'), pg_temp.id('s'), pg_temp.role('t1', 'staff')),
  (pg_temp.id('t1'), pg_temp.id('r'), pg_temp.role('t1', 'staff'));

-- ── Privileges ─────────────────────────────────────────────────────────────
select ok(not has_table_privilege('authenticated', 'public.roles', 'insert, update, delete')
  and not has_table_privilege('authenticated', 'public.role_permissions', 'insert, update, delete'),
  'roles and their permissions are written only through the functions');
select ok(has_function_privilege('authenticated', 'public.create_role(uuid, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.update_role(uuid, uuid, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.delete_role(uuid, uuid)', 'execute'),
  'for signed-in members only');

-- ── Creating ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009001'); end $$;
select pg_temp.new_role('desk', '{"name": "  Front desk ", "description": " Books and greets ",
  "permissions": [{"key": "appointments.appointment.view"}, {"key": "appointments.appointment.create", "scope": "all"},
                  {"key": "core.customer.view"}]}');
reset role;
select is((select row(is_system, is_locked, name, description)::text from public.roles where id = pg_temp.id('desk')),
  row(false, false, 'Front desk', 'Books and greets')::text, 'the owner adds a custom role, its name trimmed');
select matches((select key from public.roles where id = pg_temp.id('desk')), '^custom_[0-9a-f]{12}$',
  'with a key of its own');
select is(pg_temp.grants('desk'),
  array['appointments.appointment.create all', 'appointments.appointment.view all', 'core.customer.view all'],
  'holding the permissions chosen, for all records');
select is((select changes from audit.logs where action = 'role.created' and entity_id = pg_temp.id('desk')::text),
  jsonb_build_object('name', 'Front desk', 'description', 'Books and greets', 'permissions', jsonb_build_array(
    jsonb_build_object('key', 'appointments.appointment.create', 'scope', 'all'),
    jsonb_build_object('key', 'appointments.appointment.view', 'scope', 'all'),
    jsonb_build_object('key', 'core.customer.view', 'scope', 'all'))),
  'audited with what it holds');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009001'); end $$;
select is((select r ->> 'name' from jsonb_array_elements(public.list_roles(pg_temp.id('t1'))) with ordinality as x (r, n)
           order by n desc limit 1), 'Front desk', 'listed after the system roles');

select pg_temp.new_role('stylist', '{"name": "Stylist", "permissions": [{"key": "core.staff.view", "scope": "own"},
  {"key": "salon.commission.view", "scope": "own"}, {"key": "appointments.appointment.view"}]}');
select is(pg_temp.grants('stylist'),
  array['appointments.appointment.view all', 'core.staff.view own', 'salon.commission.view own'],
  'a permission a system role limits to their own records can be limited too');
select throws_ok($$ select public.create_role(pg_temp.id('t1'), '{"name": "Peek", "permissions": [{"key": "core.customer.view", "scope": "own"}]}') $$,
  '22023', 'permissions: core.customer.view can''t be limited to their own records', 'others can''t');

-- ── What a role must be ────────────────────────────────────────────────────
select throws_ok($$ select public.create_role(pg_temp.id('t1'), '{"permissions": [{"key": "core.customer.view"}]}') $$,
  '22023', 'name: expected text', 'a role needs a name');
select throws_ok($$ select public.create_role(pg_temp.id('t1'), '{"name": "  ", "permissions": [{"key": "core.customer.view"}]}') $$,
  '22023', 'name: give the role a name', 'not a blank one');
select throws_ok(format($$ select public.create_role(pg_temp.id('t1'), '{"name": "%s", "permissions": [{"key": "core.customer.view"}]}') $$,
  repeat('n', 101)), '22023', 'name: at most 100 characters', 'of up to 100 characters');
select throws_ok($$ select public.create_role(pg_temp.id('t1'), '{"name": " OWNER ", "permissions": [{"key": "core.customer.view"}]}') $$,
  '22023', 'name: another role is already called that', 'not a system role''s, whatever the case');
select throws_ok($$ select public.create_role(pg_temp.id('t1'), '{"name": "front DESK", "permissions": [{"key": "core.customer.view"}]}') $$,
  '22023', 'name: another role is already called that', 'nor another custom role''s');
select throws_ok(format($$ select public.create_role(pg_temp.id('t1'), '{"name": "Long", "description": "%s", "permissions": [{"key": "core.customer.view"}]}') $$,
  repeat('d', 501)), '22023', 'description: at most 500 characters', 'descriptions of up to 500 characters');
select throws_ok($$ select public.create_role(pg_temp.id('t1'), '{"name": "Empty", "permissions": []}') $$,
  '22023', 'permissions: choose at least one', 'at least one permission');
select throws_ok($$ select public.create_role(pg_temp.id('t1'), '{"name": "Odd", "permissions": "all"}') $$,
  '22023', 'permissions: expected a list', 'given as a list');
select throws_ok($$ select public.create_role(pg_temp.id('t1'), '{"name": "Odd", "permissions": [{"key": "core.nothing.view"}]}') $$,
  '22023', 'permissions: unknown permission core.nothing.view', 'from the catalogue');
select throws_ok($$ select public.create_role(pg_temp.id('t1'), '{"name": "Odd", "permissions": [{"key": "core.customer.view"}, {"key": "core.customer.view", "scope": "all"}]}') $$,
  '22023', 'permissions: core.customer.view is listed twice', 'each once');
select throws_ok($$ select public.create_role(pg_temp.id('t1'), '{"name": "Odd", "permissions": [{"key": "core.customer.view", "scope": "some"}]}') $$,
  '22023', 'permissions: scope is all or own', 'for all records or their own');
select throws_ok($$ select public.create_role(pg_temp.id('t1'), '{"name": "Odd", "colour": "red", "permissions": [{"key": "core.customer.view"}]}') $$,
  '22023', 'unknown field: colour', 'nothing else is taken');
select throws_ok($$ select public.create_role(pg_temp.id('t1'), '{"name": "Odd", "permissions": [{"key": "core.customer.view", "until": "never"}]}') $$,
  '22023', 'unknown field: until', 'in a permission either');
reset role;

-- ── Nobody grants what they don't hold ─────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009003'); end $$;
select pg_temp.new_role('helper', '{"name": "Helper", "permissions": [{"key": "core.customer.view"}, {"key": "business_admin.subscription.view"}]}');
select is(pg_temp.grants('helper'), array['business_admin.subscription.view all', 'core.customer.view all'],
  'a business admin adds roles from what they hold');
select throws_ok($$ select public.create_role(pg_temp.id('t1'), '{"name": "Billing", "permissions": [{"key": "business_admin.subscription.update"}]}') $$,
  '42501', 'you cannot grant permissions you do not hold', 'but nothing they don''t');
select throws_ok($$ select public.update_role(pg_temp.id('t1'), pg_temp.id('desk'), '{"permissions": [{"key": "core.customer.view"}, {"key": "core.customer.manage"}]}') $$,
  '42501', 'you cannot grant permissions you do not hold', 'when changing a role either');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009001'); end $$;
select lives_ok($$ select public.update_role(pg_temp.id('t1'), pg_temp.id('desk'), '{"permissions": [{"key": "appointments.appointment.view"}, {"key": "appointments.appointment.create"}, {"key": "core.customer.view"}, {"key": "core.customer.manage"}]}') $$,
  'the owner may');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009003'); end $$;
select lives_ok($$ select public.update_role(pg_temp.id('t1'), pg_temp.id('desk'), '{"name": "Reception", "permissions": [{"key": "appointments.appointment.view"}, {"key": "core.customer.view"}, {"key": "core.customer.manage"}]}') $$,
  'and permissions the role already gives may stay, whoever changes it');
reset role;
select is(pg_temp.grants('desk'), array['appointments.appointment.view all', 'core.customer.manage all', 'core.customer.view all'],
  'the permissions are replaced');

-- R gets a role that may change roles, and holds commissions only as their own.
update public.user_roles set role_id = pg_temp.id('stylist') where tenant_user_id = pg_temp.id('r');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009001'); end $$;
select pg_temp.new_role('keeper', '{"name": "Role keeper", "permissions": [{"key": "business_admin.role.view"}, {"key": "business_admin.role.update"}]}');
reset role;
insert into public.user_roles (tenant_id, tenant_user_id, role_id) values (pg_temp.id('t1'), pg_temp.id('r'), pg_temp.id('keeper'));
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009001'); end $$;
select pg_temp.new_role('payroll', '{"name": "Payroll", "permissions": [{"key": "salon.commission.view", "scope": "own"}, {"key": "salon.commission.export"}]}');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009005'); end $$;
select throws_ok($$ select public.update_role(pg_temp.id('t1'), pg_temp.id('payroll'), '{"permissions": [{"key": "salon.commission.view", "scope": "own"}, {"key": "salon.commission.export"}, {"key": "salon.commission.manage"}]}') $$,
  '42501', 'you cannot grant permissions you do not hold', 'someone who may change roles still can''t add what they lack');
select lives_ok($$ select public.update_role(pg_temp.id('t1'), pg_temp.id('payroll'), '{"permissions": [{"key": "salon.commission.view", "scope": "own"}]}') $$,
  'but may take permissions away');
reset role;
select is(pg_temp.grants('payroll'), array['salon.commission.view own'], 'leaving the rest');

-- ── Changing ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009001'); end $$;
select throws_ok($$ select public.update_role(pg_temp.id('t1'), pg_temp.id('desk'), '{}') $$,
  '22023', 'nothing to change', 'a change says what changes');
select throws_ok($$ select public.update_role(pg_temp.id('t1'), pg_temp.id('desk'), '{"name": "Stylist"}') $$,
  '22023', 'name: another role is already called that', 'a role can''t take another''s name');
select lives_ok($$ select public.update_role(pg_temp.id('t1'), pg_temp.id('desk'), '{"name": "RECEPTION", "description": null}') $$,
  'but may change the case of its own');
select is((select row(name, description)::text from public.roles where id = pg_temp.id('desk')), row('RECEPTION', null)::text,
  'and lose its description');
select lives_ok($$ select public.update_role(pg_temp.id('t1'), pg_temp.id('stylist'), '{"permissions": [{"key": "appointments.appointment.view"}, {"key": "core.staff.view"}, {"key": "salon.commission.view", "scope": "own"}]}') $$,
  'a permission limited to their own records can be widened');
select is(pg_temp.grants('stylist'), array['appointments.appointment.view all', 'core.staff.view all', 'salon.commission.view own'],
  'to all records');
reset role;
select is((select changes -> 'before' -> 'name' from audit.logs
           where action = 'role.updated' and entity_id = pg_temp.id('desk')::text and changes -> 'after' ->> 'name' = 'RECEPTION'),
  '"Reception"'::jsonb, 'changes are audited with before and after');
select is((select count(*)::int from audit.logs where action = 'role.updated' and entity_id = pg_temp.id('desk')::text), 3,
  'once per change');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009001'); end $$;
select lives_ok($$ select public.update_role(pg_temp.id('t1'), pg_temp.id('desk'), '{"name": "RECEPTION"}') $$,
  'saving it unchanged is fine');
reset role;
select is((select count(*)::int from audit.logs where action = 'role.updated' and entity_id = pg_temp.id('desk')::text), 3,
  'and isn''t audited');

-- ── System roles, other businesses, permissions ────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009001'); end $$;
select throws_ok($$ select public.update_role(pg_temp.id('t1'), pg_temp.role('t1', 'staff'), '{"name": "Team"}') $$,
  'MZ029', 'system roles can''t be changed; copy one into a new role instead', 'system roles can''t be changed');
select throws_ok($$ select public.delete_role(pg_temp.id('t1'), pg_temp.role('t1', 'sales_executive')) $$,
  'MZ029', 'system roles can''t be changed; copy one into a new role instead', 'or deleted');
select throws_ok($$ select public.update_role(pg_temp.id('t1'), pg_temp.role('t2', 'staff'), '{"name": "Team"}') $$,
  'P0002', 'role not found', 'another business''s roles aren''t found');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009002'); end $$;
select throws_ok($$ select public.update_role(pg_temp.id('t1'), pg_temp.id('desk'), '{"name": "Mine"}') $$,
  '42501', null, 'nor can another business change them');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009004'); end $$;
select throws_ok($$ select public.create_role(pg_temp.id('t1'), '{"name": "Mine", "permissions": [{"key": "core.customer.view"}]}') $$,
  '42501', null, 'staff can''t add roles');
select throws_ok($$ select public.delete_role(pg_temp.id('t1'), pg_temp.id('helper')) $$,
  '42501', null, 'or delete them');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009005'); end $$;
select throws_ok($$ select public.delete_role(pg_temp.id('t1'), pg_temp.id('helper')) $$,
  '42501', null, 'changing roles isn''t deleting them');
reset role;

-- ── Holding a role ─────────────────────────────────────────────────────────
select ok(pg_temp.holds('00000000-0000-0000-0000-000000009005', 'core.staff.view')
  and not pg_temp.holds('00000000-0000-0000-0000-000000009005', 'core.customer.view'),
  'members hold what their custom roles give');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009001'); end $$;
select public.update_role(pg_temp.id('t1'), pg_temp.id('stylist'), '{"permissions": [{"key": "appointments.appointment.view"}, {"key": "core.customer.view"}]}');
reset role;
select ok(pg_temp.holds('00000000-0000-0000-0000-000000009005', 'core.customer.view')
  and not pg_temp.holds('00000000-0000-0000-0000-000000009005', 'core.staff.view'),
  'and a change applies at once');

-- ── Deleting ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009001'); end $$;
select throws_ok($$ select public.delete_role(pg_temp.id('t1'), pg_temp.id('stylist')) $$,
  'MZ029', '1 person holds this role; give them another role first', 'a role someone holds can''t be deleted');
reset role;
insert into public.invitations (tenant_id, email, role_ids, all_branches, token_hash, invited_by)
values (pg_temp.id('t1'), 'new@example.com', array[pg_temp.id('helper')], true, repeat('a', 64),
        '00000000-0000-0000-0000-000000009001');
insert into public.user_roles (tenant_id, tenant_user_id, role_id) values (pg_temp.id('t1'), pg_temp.id('x'), pg_temp.id('helper'));
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009001'); end $$;
select throws_ok($$ select public.delete_role(pg_temp.id('t1'), pg_temp.id('helper')) $$,
  'MZ029', '1 invitation waiting to be accepted offers this role; cancel it first', 'nor one an invitation offers');
reset role;
update public.invitations set status = 'revoked', revoked_at = now() where tenant_id = pg_temp.id('t1');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009001'); end $$;
select lives_ok($$ select public.delete_role(pg_temp.id('t1'), pg_temp.id('helper')) $$,
  'once nobody holds it, it can be deleted, whatever removed members held');
reset role;
select ok(not exists (select 1 from public.roles where id = pg_temp.id('helper'))
  and not exists (select 1 from public.role_permissions where role_id = pg_temp.id('helper'))
  and not exists (select 1 from public.user_roles where role_id = pg_temp.id('helper')),
  'with its permissions and links');
select is((select changes ->> 'name' from audit.logs where action = 'role.deleted' and entity_id = pg_temp.id('helper')::text),
  'Helper', 'audited');

-- ── Limits ─────────────────────────────────────────────────────────────────
insert into public.roles (tenant_id, key, name)
select pg_temp.id('t1'), 'custom_fill_' || n, 'Fill ' || n
from generate_series(1, 30 - (select count(*)::int from public.roles where tenant_id = pg_temp.id('t1') and not is_system)) n;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009001'); end $$;
select throws_ok($$ select public.create_role(pg_temp.id('t1'), '{"name": "One more", "permissions": [{"key": "core.customer.view"}]}') $$,
  'MZ029', 'a business can have up to 30 custom roles', 'a business has up to 30 custom roles');
reset role;
update public.tenants set status = 'suspended' where id = pg_temp.id('t2');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009002'); end $$;
select throws_ok($$ select public.create_role(pg_temp.id('t2'), '{"name": "Later", "permissions": [{"key": "core.customer.view"}]}') $$,
  'MZ005', null, 'and adds none while it isn''t active');
reset role;

select * from finish();
rollback;
