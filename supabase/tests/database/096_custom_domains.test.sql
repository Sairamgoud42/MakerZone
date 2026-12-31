-- Task 12.4: custom domains (migration 20270115090000).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(65);

-- P Super Admin · A owns T1 (Professional: 3 domains) · S is staff of T1 ·
-- B owns T2 (Growth: 1) · C owns T3 (Starter: none).
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000009601', 'p@example.com', now()),
  ('00000000-0000-0000-0000-000000009603', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000009604', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000009606', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000009607', 'c@example.com', now());
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000009601', 'super_admin');

create function pg_temp.login(p_user uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert, update on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated, anon;
grant select on ids to anon;
create function pg_temp.as_a() returns void language sql as $$
  select pg_temp.login('00000000-0000-0000-0000-000000009603')
$$;
create function pg_temp.as_admin() returns void language sql as $$
  select pg_temp.login('00000000-0000-0000-0000-000000009601', 'aal2')
$$;
grant execute on function pg_temp.as_a() to authenticated;
grant execute on function pg_temp.as_admin() to authenticated;
-- A domain as the table has it (read after reset role).
create function pg_temp.domain(p_name text) returns public.tenant_domains language sql stable as $$
  select * from public.tenant_domains where id = pg_temp.id(p_name)
$$;
-- The job's report on a domain.
create function pg_temp.check(p_name text, p_result jsonb) returns jsonb language sql as $$
  select public.record_domain_check(pg_temp.id(p_name), p_result)
$$;
create function pg_temp.told(p_tenant text, p_event text) returns integer language sql stable as $$
  select count(*)::int from public.notifications where tenant_id = pg_temp.id(p_tenant) and event_key = p_event
$$;

do $$ begin perform pg_temp.as_a(); end $$;
insert into ids (name, id) values ('t1', public.provision_tenant('domains-one', 'One', 'One', 'salon', 'professional'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009606'); end $$;
insert into ids (name, id) values ('t2', public.provision_tenant('domains-two', 'Two', 'Two', 'salon', 'growth'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009607'); end $$;
insert into ids (name, id) values ('t3', public.provision_tenant('domains-three', 'Three', 'Three', 'salon'));
reset role;
insert into public.tenant_users (tenant_id, user_id, all_branches, joined_at)
values (pg_temp.id('t1'), '00000000-0000-0000-0000-000000009604', true, now());
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select tu.tenant_id, tu.id, r.id
from public.tenant_users tu join public.roles r on r.tenant_id = tu.tenant_id and r.key = 'staff'
where tu.tenant_id = pg_temp.id('t1') and tu.user_id = '00000000-0000-0000-0000-000000009604';

-- ── Privileges and plans ───────────────────────────────────────────────────
select ok(not has_function_privilege('authenticated', 'public.claim_domain_checks(integer, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.record_domain_check(uuid, jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.record_domain_check(uuid, jsonb)', 'execute'),
  'only the job claims and records checks');
select ok(not has_function_privilege('anon', 'public.list_custom_domains(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.add_custom_domain(uuid, text)', 'execute'),
  'signed-out visitors manage nothing');
select results_eq(
  $$ select p.key, pl.hard_limit from platform.plan_limits pl join platform.plans p on p.id = pl.plan_id
     where pl.metric_key = 'custom_domains' order by p.sort $$,
  $$ values ('starter', 0::bigint), ('growth', 1::bigint), ('professional', 3::bigint) $$,
  'custom domains by plan; Enterprise has no limit');

-- ── Adding ─────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.as_a(); end $$;
select throws_ok($$select public.add_custom_domain(pg_temp.id('t1'), 'not a domain')$$, '22023',
  'hostname: enter a domain, such as book.yourbusiness.com', 'a domain name');
select throws_ok($$select public.add_custom_domain(pg_temp.id('t1'), '203.0.113.7')$$, '22023',
  'hostname: enter a domain, such as book.yourbusiness.com', 'not an IP address');
select throws_ok($$select public.add_custom_domain(pg_temp.id('t1'), 'localhost')$$, '22023',
  'hostname: enter a domain, such as book.yourbusiness.com', 'at least two labels');
insert into ids (name, id) values ('book', public.add_custom_domain(pg_temp.id('t1'), ' Book.Glow.Example. '));
select is(public.list_custom_domains(pg_temp.id('t1')) -> 'domains' -> 0 ->> 'hostname', 'book.glow.example',
  'stored lowercase, without the final dot');
select ok((public.list_custom_domains(pg_temp.id('t1')) -> 'domains' -> 0 -> 'verification')
  @> '{"name": "_makerzone-verify.book.glow.example"}'
  and public.list_custom_domains(pg_temp.id('t1')) -> 'domains' -> 0 -> 'verification' ->> 'value' ~ '^mz-verify-[0-9a-f]{32}$',
  'the TXT record to add');
select is(public.list_custom_domains(pg_temp.id('t1')) -> 'domains' -> 0 ->> 'status', 'pending_verification',
  'waiting for its TXT record');
select is((public.list_custom_domains(pg_temp.id('t1')) ->> 'limit')::int, 3, 'the plan allows 3');
select throws_ok($$select public.add_custom_domain(pg_temp.id('t1'), 'book.glow.example')$$, '22023',
  'hostname: this domain is already added', 'once per business');
reset role;
select is((app_private.current_usage(pg_temp.id('t1')) ->> 'custom_domains')::int, 1, 'counted towards the plan');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009604'); end $$;
select throws_ok($$select public.add_custom_domain(pg_temp.id('t1'), 'staff.glow.example')$$, '42501', null,
  'staff can''t add domains');
reset role;

-- Anyone may add a domain they haven't verified yet; plans are kept.
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009606'); end $$;
insert into ids (name, id) values ('squat', public.add_custom_domain(pg_temp.id('t2'), 'book.glow.example'));
select ok(pg_temp.id('squat') is not null, 'another business can add a domain nobody has verified');
select throws_ok($$select public.add_custom_domain(pg_temp.id('t2'), 'two.example')$$, 'MZ016',
  'your plan allows 1 custom_domains', 'Growth allows one');
select throws_ok($$select public.list_custom_domains(pg_temp.id('t1'))$$, '42501', null,
  'a business sees only its own domains');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009607'); end $$;
select throws_ok($$select public.add_custom_domain(pg_temp.id('t3'), 'three.example')$$, 'MZ016',
  'your plan allows 0 custom_domains', 'Starter has none');
reset role;

-- ── The job: verify, attach, activate ──────────────────────────────────────
select is(jsonb_array_length(public.claim_domain_checks(20, pg_temp.id('book'))), 1, 'claims one domain');
select ok((pg_temp.domain('book')).next_check_at > now() and (pg_temp.domain('book')).last_checked_at = now(),
  'claimed for a while, so a second run skips it');
select ok(public.claim_domain_checks(20, null) @> jsonb_build_array(jsonb_build_object('id', pg_temp.id('squat'))),
  'a run without an id takes the domains that are due');
select is(pg_temp.check('book', '{"outcome": "verified"}') ->> 'status', 'verified', 'the TXT record was found');
select ok((pg_temp.domain('book')).verified_at is not null, 'dated');
select is(pg_temp.check('squat', '{"outcome": "verified"}') ->> 'status', 'pending_verification',
  'the first to verify keeps the domain');
select ok((pg_temp.domain('squat')).last_error = 'Another business has verified this domain.'
  and (pg_temp.domain('squat')).next_check_at is null, 'the other one is told and no longer checked');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009607'); end $$;
select throws_ok($$select public.add_custom_domain(pg_temp.id('t3'), 'book.glow.example')$$, '22023',
  'hostname: another business uses this domain', 'a verified domain can''t be added again');
reset role;

select is(pg_temp.check('book', '{"outcome": "attached", "dns_records": {"cname": "x.vercel-dns.example"}}') ->> 'status',
  'ssl_pending', 'attached to the hosting project');
select ok((pg_temp.domain('book')).ssl_status = 'pending'
  and (pg_temp.domain('book')).dns_records = '{"cname": "x.vercel-dns.example"}', 'the records to set are kept');
select is(pg_temp.check('book', '{"outcome": "removed"}'), '{"status": "ssl_pending", "changed": false}',
  'an outcome that doesn''t fit changes nothing');
select is(pg_temp.check('book', '{"outcome": "failed", "error": "Point the domain at MakerZone."}') ->> 'status',
  'ssl_pending', 'still waiting');
select ok((pg_temp.domain('book')).next_check_at between now() + interval '4 minutes' and now() + interval '6 minutes',
  'checked again in 5 minutes at first');
select is(pg_temp.check('book', '{"outcome": "active"}') ->> 'status', 'active', 'working');
select ok((pg_temp.domain('book')).ssl_status = 'issued' and (pg_temp.domain('book')).activated_at is not null
  and (pg_temp.domain('book')).last_error is null, 'certificate issued, error cleared');
select is(pg_temp.told('t1', 'domain.active'), 2, 'the owner is told, by email and in the app');

set local role anon;
select is(public.public_site_by_hostname('book.glow.example') ->> 'tenant_id', pg_temp.id('t1')::text,
  'the domain now opens the business''s site');
reset role;

select throws_ok($$select pg_temp.check('book', '{"outcome": "failed"}')$$, '22023', 'error: say what failed',
  'a failure says why');
select throws_ok($$select pg_temp.check('book', '{"outcome": "active", "note": "x"}')$$, '22023', null,
  'nothing else');

-- ── The main address ───────────────────────────────────────────────────────
do $$ begin perform pg_temp.as_a(); end $$;
insert into ids (name, id) values ('www', public.add_custom_domain(pg_temp.id('t1'), 'www.glow.example'));
select throws_ok($$select public.set_primary_custom_domain(pg_temp.id('t1'), pg_temp.id('www'))$$, 'MZ033',
  'only a working domain can be the main address', 'only a working domain');
select lives_ok($$select public.set_primary_custom_domain(pg_temp.id('t1'), pg_temp.id('book'))$$,
  'a working domain becomes the main address');
select is(public.list_custom_domains(pg_temp.id('t1')) -> 'domains' -> 0 ->> 'hostname', 'book.glow.example',
  'listed first');
reset role;
set local role anon;
select is(public.public_site_by_slug('domains-one') ->> 'primary_hostname', 'book.glow.example',
  'the MakerZone address knows where to send visitors');
reset role;

-- ── Re-checks: failing, then out of use ────────────────────────────────────
do $$ begin perform pg_temp.check('book', '{"outcome": "failed", "error": "The TXT record is gone."}'); end $$;
select ok((pg_temp.domain('book')).status = 'active' and (pg_temp.domain('book')).failed_checks = 1,
  'one failed re-check: still in use');
select is(pg_temp.told('t1', 'domain.failing'), 2, 'the owner is told it is failing');
do $$ begin perform pg_temp.check('book', '{"outcome": "failed", "error": "The TXT record is gone."}'); end $$;
do $$ begin perform pg_temp.check('book', '{"outcome": "failed", "error": "The TXT record is gone."}'); end $$;
select is(pg_temp.told('t1', 'domain.failing'), 2, 'once while it keeps failing');
select is(pg_temp.check('book', '{"outcome": "failed", "error": "The TXT record is gone."}') ->> 'status',
  'inactive', 'after four failed re-checks it is taken out of use');
select ok(not (pg_temp.domain('book')).is_primary, 'and is no longer the main address');
select is(pg_temp.told('t1', 'domain.deactivated'), 2, 'the owner is told');
set local role anon;
select ok(public.public_site_by_hostname('book.glow.example') is null
  and public.public_site_by_slug('domains-one') ->> 'primary_hostname' is null,
  'not served; the MakerZone address no longer sends visitors there');
reset role;
select is(pg_temp.check('book', '{"outcome": "active"}') ->> 'status', 'active', 'fixed: back in use');
select ok((pg_temp.domain('book')).failed_checks = 0 and (pg_temp.domain('book')).failing_since is null
  and pg_temp.told('t1', 'domain.active') = 2, 'reset, without telling the owner it works again');

-- ── Checking now ───────────────────────────────────────────────────────────
do $$ begin perform pg_temp.as_a(); end $$;
select throws_ok($$select public.request_custom_domain_check(pg_temp.id('t1'), pg_temp.id('book'))$$, 'MZ034',
  'checked a moment ago: try again in a minute', 'not twice in 30 seconds');
reset role;
update public.tenant_domains set next_check_at = null, last_checked_at = null where id = pg_temp.id('www');
do $$ begin perform pg_temp.as_a(); end $$;
select lives_ok($$select public.request_custom_domain_check(pg_temp.id('t1'), pg_temp.id('www'))$$,
  'the owner asks for a check');
reset role;
select ok((pg_temp.domain('www')).next_check_at <= now(), 'due now');

-- ── Removing ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.as_a(); end $$;
select is(public.remove_custom_domain(pg_temp.id('t1'), pg_temp.id('www')), 'removed',
  'a domain never attached is removed at once');
select is(public.remove_custom_domain(pg_temp.id('t1'), pg_temp.id('book')), 'removing',
  'an attached one is taken off the hosting provider first');
select is(public.remove_custom_domain(pg_temp.id('t1'), pg_temp.id('book')), 'removing', 'asking twice is harmless');
reset role;
select is(pg_temp.check('book', '{"outcome": "removed"}') ->> 'status', 'removed', 'off the hosting provider');
select is((app_private.current_usage(pg_temp.id('t1')) ->> 'custom_domains')::int, 0, 'removed ones don''t count');
select is(pg_temp.check('squat', '{"outcome": "verified"}') ->> 'status', 'verified',
  'once removed, the domain can be verified by another business');
select results_eq(
  $$ select array_agg(l.action order by l.action) from audit.logs l
     where l.entity_type = 'tenant_domain' and l.entity_id = pg_temp.id('book')::text $$,
  $$ values (array['domain.activated', 'domain.activated', 'domain.added', 'domain.deactivated',
                   'domain.primary_set', 'domain.removal_requested', 'domain.removed', 'domain.verified']) $$,
  'every step is audited');

-- ── Platform admins ────────────────────────────────────────────────────────
do $$ begin perform pg_temp.as_a(); end $$;
select throws_ok($$select public.admin_list_custom_domains()$$, '42501', null, 'business owners can''t');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009601'); end $$;
select throws_ok($$select public.admin_list_custom_domains()$$, '42501', null, 'admins need MFA');
reset role;
do $$ begin perform pg_temp.as_admin(); end $$;
select is(public.admin_list_custom_domains(null, 'glow.example') -> 'items' -> 0 -> 'business' ->> 'slug',
  'domains-two', 'every business''s domains, searchable');
select throws_ok($$select public.admin_remove_custom_domain(pg_temp.id('squat'), 'x')$$, '22023',
  'reason: say why, in 3 to 500 characters', 'says why');
select is(public.admin_remove_custom_domain(pg_temp.id('squat'), 'Reported for phishing'), 'removing',
  'support takes a domain out');
reset role;
select is(pg_temp.told('t2', 'domain.removed'), 2, 'its owner is told why');

select * from finish();
rollback;
