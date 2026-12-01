-- Task 4.3: business management for platform admins (migration 20261201064449_admin_tenants).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(21);

-- P Super Admin · S Support Admin · A, B, C own businesses
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000002201', 'p@example.com', now()),
  ('00000000-0000-0000-0000-000000002202', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000002203', 'asha@glow.example', now()),
  ('00000000-0000-0000-0000-000000002204', 'bala@care.example', now()),
  ('00000000-0000-0000-0000-000000002205', 'chitra@fit.example', now());
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000002201', 'super_admin'),
  ('00000000-0000-0000-0000-000000002202', 'support_admin');

create function pg_temp.login(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002203', 'aal1'); end $$;
insert into ids values ('a', public.provision_tenant('mgmt-glow', 'Glow Pvt Ltd', 'Glow', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002204', 'aal1'); end $$;
insert into ids values ('b', public.provision_tenant('mgmt-care', 'Care LLP', 'Care', 'clinic'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002205', 'aal1'); end $$;
insert into ids values ('c', public.provision_tenant('mgmt-fit', 'Fit Co', 'Fit', 'fitness'));
reset role;
update public.tenants t set created_at = now() - (case i.name when 'a' then 3 when 'b' then 2 else 1 end) * interval '1 minute'
from ids i where t.id = i.id;

-- ── Access ─────────────────────────────────────────────────────────────────
select function_privs_are('public', 'admin_set_tenant_status', array['uuid', 'text', 'text'], 'anon', array[]::text[],
  'anon cannot change a business');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002203'); end $$;
select throws_ok($$ select public.admin_list_tenants() $$, '42501', null, 'business owners cannot list businesses');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002201', 'aal1'); end $$;
select throws_ok($$ select public.admin_list_tenants() $$, '42501', null, 'platform admins need MFA first');
reset role;

-- ── List (Support Admin) ───────────────────────────────────────────────────
create temp table pages (n int, j jsonb);
grant select, insert on pages to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002202'); end $$;
insert into pages select 1, public.admin_list_tenants(p_limit => 2);
insert into pages select 2, public.admin_list_tenants(p_limit => 2, p_cursor => (select j ->> 'next_cursor' from pages where n = 1));
select results_eq(
  $$ select r ->> 'display_name' from pages, jsonb_array_elements(j -> 'data') r where n = 1 $$,
  $$ values ('Fit'), ('Care') $$, 'newest first, one page at a time');
select ok((select j ->> 'next_cursor' is not null from pages where n = 1), 'a full page has a next cursor');
select results_eq(
  $$ select r ->> 'display_name', (j ->> 'next_cursor') is null from pages, jsonb_array_elements(j -> 'data') r where n = 2 $$,
  $$ values ('Glow', true) $$, 'the next page continues without overlap and ends');
select results_eq(
  $$ select r ->> 'slug', r ->> 'owner_email', r ->> 'plan_key', (r ->> 'member_count')::int
     from jsonb_array_elements(public.admin_list_tenants(p_search => 'BALA@care') -> 'data') r $$,
  $$ values ('mgmt-care', 'bala@care.example', 'starter', 1) $$, 'search matches the owner''s email, case-insensitively');
select is(jsonb_array_length(public.admin_list_tenants(p_search => 'llp') -> 'data'), 1, 'search matches the legal name');
select throws_ok($$ select public.admin_list_tenants(p_cursor => 'garbage') $$, 'MZ011', null, 'a bad cursor is rejected');

-- ── Detail (Support Admin) ─────────────────────────────────────────────────
select results_eq(
  $$ select d -> 'tenant' ->> 'legal_name', d -> 'owner' ->> 'email', jsonb_array_length(d -> 'subscriptions'),
            (d -> 'branches' ->> 'active')::int
     from (select public.admin_get_tenant((select id from ids where name = 'a')) as d) x $$,
  $$ values ('Glow Pvt Ltd', 'asha@glow.example', 1, 1) $$, 'the detail shows the business, owner, plan and branches');
select throws_ok($$ select public.admin_get_tenant('00000000-0000-0000-0000-0000000000ff') $$, 'P0002', null,
  'an unknown business is not found');
select throws_ok(
  $$ select public.admin_set_tenant_status((select id from ids where name = 'a'), 'suspended', 'Spam reports') $$,
  '42501', null, 'support admins cannot change a business''s status');
reset role;

select ok(
  exists (select 1 from audit.logs where action = 'tenant.viewed' and actor_type = 'platform_admin'
          and actor_id = '00000000-0000-0000-0000-000000002202' and tenant_id = (select id from ids where name = 'a')),
  'viewing a business is audited, with the admin as actor');

-- ── Status (Super Admin) ───────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002201'); end $$;
select throws_ok(
  $$ select public.admin_set_tenant_status((select id from ids where name = 'a'), 'suspended', ' ') $$,
  'MZ011', null, 'a reason is required');
select lives_ok(
  $$ select public.admin_set_tenant_status((select id from ids where name = 'a'), 'suspended', 'Unpaid invoices') $$,
  'a Super Admin suspends a business');
select throws_ok(
  $$ select public.admin_set_tenant_status((select id from ids where name = 'a'), 'suspended', 'Again') $$,
  'MZ008', null, 'a suspended business cannot be suspended again');
select throws_ok(
  $$ select public.admin_set_tenant_status((select id from ids where name = 'a'), 'deleted', 'No') $$,
  'MZ011', null, 'unknown statuses are rejected');
select is((public.admin_list_tenants(p_status => 'suspended') -> 'data' -> 0 ->> 'slug'), 'mgmt-glow',
  'the status filter finds it');
reset role;

select ok(
  exists (select 1 from audit.logs where action = 'tenant.suspended' and changes ->> 'reason' = 'Unpaid invoices'
          and changes -> 'before' ->> 'status' = 'active'),
  'the change is audited with its reason');
select ok(
  exists (select 1 from public.notifications where event_key = 'tenant.suspended'
          and recipient_user_id = '00000000-0000-0000-0000-000000002203' and payload ->> 'reason' = 'Unpaid invoices'),
  'the owner is emailed');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000002201'); end $$;
select lives_ok(
  $$ select public.admin_set_tenant_status((select id from ids where name = 'a'), 'active', 'Paid up') $$,
  'and reactivates it');
reset role;

select * from finish();
rollback;
