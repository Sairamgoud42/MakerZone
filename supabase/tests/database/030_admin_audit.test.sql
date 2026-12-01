-- Task 4.11: audit log viewer (migration 20261201104930_admin_audit).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(15);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000003001', 'p@example.com'),
  ('00000000-0000-0000-0000-000000003002', 's@example.com'),
  ('00000000-0000-0000-0000-000000003003', 'owner@glow.example');
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000003001', 'super_admin'),
  ('00000000-0000-0000-0000-000000003002', 'support_admin');
insert into public.tenants (id, slug, legal_name, display_name, business_type, owner_user_id) values
  ('00000000-0000-0000-0000-00000000f301', 'audit-glow', 'Glow', 'Glow', 'salon', '00000000-0000-0000-0000-000000003003'),
  ('00000000-0000-0000-0000-00000000f302', 'audit-care', 'Care', 'Care', 'clinic', '00000000-0000-0000-0000-000000003003');

-- A small trail in January 2026 (the window the checks below look at).
insert into audit.logs (id, tenant_id, actor_type, actor_id, action, entity_type, entity_id, changes, occurred_at) values
  ('00000000-0000-0000-0000-00000000a301', '00000000-0000-0000-0000-00000000f301', 'user', '00000000-0000-0000-0000-000000003003',
   'tenant.updated', 'tenant', 'f301', '{"before": {"phone": null}, "after": {"phone": "+919876543210"}}', '2026-01-01 10:00+00'),
  ('00000000-0000-0000-0000-00000000a302', '00000000-0000-0000-0000-00000000f301', 'user', '00000000-0000-0000-0000-000000003003',
   'branch.created', 'branch', 'b1', '{}', '2026-01-02 10:00+00'),
  ('00000000-0000-0000-0000-00000000a303', '00000000-0000-0000-0000-00000000f301', 'platform_admin', '00000000-0000-0000-0000-000000003001',
   'tenant.viewed', 'tenant', 'f301', '{}', '2026-01-03 10:00+00'),
  ('00000000-0000-0000-0000-00000000a304', null, 'platform_admin', '00000000-0000-0000-0000-000000003001',
   'plan.updated', 'plan', 'growth', '{"reason": "Price review"}', '2026-01-04 10:00+00'),
  ('00000000-0000-0000-0000-00000000a305', '00000000-0000-0000-0000-00000000f302', 'system', null,
   'subscription.status_changed', 'subscription', 's2', '{}', '2026-01-05 10:00+00');

create function pg_temp.login(p_user uuid, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

-- Actions found in January for some filters, newest first.
create function pg_temp.jan(p_filters jsonb default '{}') returns text[] language sql as $$
  select array(
    select r ->> 'action'
    from jsonb_array_elements(public.admin_list_audit_logs(
      p_business => p_filters ->> 'business', p_actor_email => p_filters ->> 'actor',
      p_action => p_filters ->> 'action', p_scope => p_filters ->> 'scope',
      p_include_views => coalesce((p_filters ->> 'views')::boolean, false),
      p_from => '2026-01-01', p_to => '2026-02-01') -> 'data') r)
$$;
grant execute on function pg_temp.jan(jsonb) to authenticated;

-- ── Access ─────────────────────────────────────────────────────────────────
select function_privs_are('public', 'admin_list_audit_logs',
  array['text', 'text', 'text', 'timestamp with time zone', 'timestamp with time zone', 'text', 'boolean', 'integer', 'text'],
  'anon', array[]::text[], 'anon cannot read the audit trail');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003003'); end $$;
select throws_ok($$ select public.admin_list_audit_logs() $$, '42501', null, 'business owners cannot browse it');
reset role;

-- ── Browsing (Support Admin) ───────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003002'); end $$;
select is(pg_temp.jan(),
  array['subscription.status_changed', 'plan.updated', 'branch.created', 'tenant.updated'],
  'newest first, views hidden by default');
select is(pg_temp.jan('{"views": true}'),
  array['subscription.status_changed', 'plan.updated', 'tenant.viewed', 'branch.created', 'tenant.updated'],
  'views can be included');
select is(pg_temp.jan('{"business": "AUDIT-GLOW"}'), array['branch.created', 'tenant.updated'],
  'filter by business address');
select is(pg_temp.jan('{"action": "tenant.", "views": true}'), array['tenant.viewed', 'tenant.updated'],
  'an action ending in "." is a prefix');
select is(pg_temp.jan('{"action": "branch.created"}'), array['branch.created'], 'otherwise the action is exact');
select is(pg_temp.jan('{"actor": "P@EXAMPLE"}'), array['plan.updated'], 'filter by actor email');
select is(pg_temp.jan('{"scope": "platform"}'), array['plan.updated'], 'platform actions have no business');
select ok(
  (select r -> 'changes' -> 'after' ->> 'phone' = '+919876543210' and r ->> 'tenant_name' = 'Glow'
          and r ->> 'actor_email' = 'owner@glow.example'
   from jsonb_array_elements(public.admin_list_audit_logs(p_action => 'tenant.updated') -> 'data') r),
  'rows carry the business, the actor''s email and the changes');

create temp table pages (n int, j jsonb);
grant select, insert on pages to authenticated;
insert into pages select 1, public.admin_list_audit_logs(p_from => '2026-01-01', p_to => '2026-02-01', p_limit => 3);
insert into pages select 2, public.admin_list_audit_logs(p_from => '2026-01-01', p_to => '2026-02-01', p_limit => 3,
  p_cursor => (select j ->> 'next_cursor' from pages where n = 1));
select is(
  (select array_agg(r ->> 'action' order by n, o) from pages, jsonb_array_elements(j -> 'data') with ordinality x (r, o)),
  array['subscription.status_changed', 'plan.updated', 'branch.created', 'tenant.updated'],
  'pages continue without overlap');

select throws_ok($$ select public.admin_list_audit_logs(p_business => 'nobody') $$, 'P0002', null,
  'unknown businesses are reported');
select throws_ok($$ select public.admin_list_audit_logs(p_from => '2026-02-01', p_to => '2026-01-01') $$, 'MZ011', null,
  'the date range must be in order');
select throws_ok($$ select public.admin_list_audit_logs(p_scope => 'everything') $$, 'MZ011', null,
  'unknown scopes are rejected');
reset role;

select ok(
  exists (select 1 from audit.logs where action = 'audit_log.viewed' and actor_type = 'platform_admin'
          and actor_id = '00000000-0000-0000-0000-000000003002'
          and tenant_id = '00000000-0000-0000-0000-00000000f301' and changes ->> 'business' = 'AUDIT-GLOW'),
  'browsing the trail is itself audited, with the filters');

select * from finish();
rollback;
