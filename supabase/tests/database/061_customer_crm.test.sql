-- Task 8.1: customer notes, tags and history (migration 20261208110000_customer_crm).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(42);

-- A owns T1 (Main and North) · B owns T2 · M manages Main · S is Staff at
-- Main · V may only look at customers (a role of its own).
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000006101', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000006102', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000006103', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000006104', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000006105', 'v@example.com', now());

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

-- The names of a timeline's items, in order.
create function pg_temp.names(p_timeline jsonb) returns text[] language sql stable as $$
  select coalesce(array_agg((select i.name from ids i where i.id = (e ->> 'id')::uuid) order by n), '{}')
  from jsonb_array_elements(p_timeline -> 'items') with ordinality as t (e, n)
$$;
grant execute on function pg_temp.names(jsonb) to authenticated;

-- A customer's tags' names, by name.
create function pg_temp.tags_of(p_customer text) returns text[] language sql stable as $$
  select coalesce(array_agg(t.name::text order by t.name), '{}')
  from public.customer_tags ct join public.tags t on t.tenant_id = ct.tenant_id and t.id = ct.tag_id
  where ct.customer_id = pg_temp.id(p_customer)
$$;
grant execute on function pg_temp.tags_of(text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006101'); end $$;
insert into ids values ('t1', public.provision_tenant('crm-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006102'); end $$;
insert into ids values ('t2', public.provision_tenant('crm-two', 'Two', 'Two', 'salon'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('north', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code, is_active) values
  (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH', true);

insert into ids values ('viewer', gen_random_uuid());
insert into public.roles (id, tenant_id, key, name) values (pg_temp.id('viewer'), pg_temp.id('t1'), 'viewer', 'Viewer');
insert into public.role_permissions (tenant_id, role_id, permission_key)
values (pg_temp.id('t1'), pg_temp.id('viewer'), 'core.customer.view');
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f613', pg_temp.id('t1'), '00000000-0000-0000-0000-000000006103', false, now()),
  ('00000000-0000-0000-0000-00000000f614', pg_temp.id('t1'), '00000000-0000-0000-0000-000000006104', false, now()),
  ('00000000-0000-0000-0000-00000000f615', pg_temp.id('t1'), '00000000-0000-0000-0000-000000006105', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f613', pg_temp.id('main')),
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f614', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('00000000-0000-0000-0000-00000000f613'::uuid, 'branch_manager'),
             ('00000000-0000-0000-0000-00000000f614'::uuid, 'staff'),
             ('00000000-0000-0000-0000-00000000f615'::uuid, 'viewer')) as m (id, role_key) on m.role_key = r.key
where r.tenant_id = pg_temp.id('t1');

-- Priya, a customer for a month; Asha cuts hair.
insert into ids values ('priya', gen_random_uuid()), ('asha', gen_random_uuid()), ('cut', gen_random_uuid());
insert into public.customers (id, tenant_id, full_name, created_at)
values (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya', now() - interval '30 days');
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha');
insert into public.services (id, tenant_id, name, duration_min, price)
values (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 400);

-- Her visits: done 10 days ago (billed, part paid), a no-show 5 days ago,
-- done at North 3 days ago (billed, paid), one ahead in a week; and an
-- invoice cancelled yesterday.
create function pg_temp.visit(p_name text, p_branch text, p_start timestamptz, p_status text) returns void
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into ids values (p_name, v_id);
  insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at, status)
  values (v_id, pg_temp.id('t1'), pg_temp.id(p_branch), pg_temp.id('priya'), pg_temp.id('asha'), p_start,
          p_start + interval '30 minutes', p_status);
  insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id, start_at,
                                           end_at, price, is_active)
  values (pg_temp.id('t1'), v_id, 1, pg_temp.id('cut'), pg_temp.id('asha'), p_start, p_start + interval '30 minutes',
          400, p_status not in ('cancelled', 'no_show'));
end;
$$;
create function pg_temp.invoice(p_name text, p_branch text, p_number text, p_issued timestamptz, p_total numeric,
                                p_paid numeric, p_status text, p_appointment text default null) returns void
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into ids values (p_name, v_id);
  insert into public.invoices (id, tenant_id, branch_id, customer_id, invoice_number, financial_year, invoice_date,
                               issued_at, doc_type, currency, tax_rounding, subtotal, grand_total, amount_paid, status,
                               cancelled_at, cancel_reason, source_type, source_id)
  values (v_id, pg_temp.id('t1'), pg_temp.id(p_branch), pg_temp.id('priya'), p_number, '2026-27', p_issued::date,
          p_issued, 'bill_of_supply', 'INR', 'line', p_total, p_total, p_paid, p_status,
          case when p_status = 'cancelled' then p_issued end, case when p_status = 'cancelled' then 'Wrong' end,
          case when p_appointment is not null then 'appointment' end, pg_temp.id(p_appointment));
end;
$$;
do $$ begin
  perform pg_temp.visit('a_done', 'main', now() - interval '10 days', 'completed');
  perform pg_temp.invoice('inv_main', 'main', 'INV-1', now() - interval '10 days' + interval '2 hours', 1770, 1000,
                          'partially_paid', 'a_done');
  perform pg_temp.visit('a_noshow', 'main', now() - interval '5 days', 'no_show');
  perform pg_temp.visit('a_north', 'north', now() - interval '3 days', 'completed');
  perform pg_temp.invoice('inv_north', 'north', 'INV-2', now() - interval '3 days' + interval '2 hours', 500, 500,
                          'paid');
  perform pg_temp.invoice('inv_cancelled', 'main', 'INV-3', now() - interval '1 day', 300, 0, 'cancelled');
  perform pg_temp.visit('a_next', 'main', now() + interval '7 days', 'booked');
end $$;

-- ── Privileges ─────────────────────────────────────────────────────────────
select function_privs_are('public', 'create_customer_note', array['uuid', 'uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot write notes');
select table_privs_are('public', 'customer_notes', 'authenticated', array['SELECT'],
  'members read notes; only the functions write them');
select table_privs_are('public', 'customer_tags', 'authenticated', array['SELECT'], 'and tags');

-- ── Notes ──────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006101'); end $$;
insert into ids select 'n1', public.create_customer_note(pg_temp.id('t1'), pg_temp.id('priya'),
  '{"body": "  Allergic to nuts ", "is_pinned": true}');
select results_eq(
  $$ select body, is_pinned, created_by from public.customer_notes where id = pg_temp.id('n1') $$,
  $$ values ('Allergic to nuts', true, '00000000-0000-0000-0000-000000006101'::uuid) $$,
  'the owner adds a pinned note, trimmed');
select throws_ok(
  $$ select public.create_customer_note(pg_temp.id('t1'), pg_temp.id('priya'), '{"body": "  "}') $$,
  '22023', 'body: write the note', 'a note has text');
select throws_ok(
  $$ select public.create_customer_note(pg_temp.id('t1'), pg_temp.id('priya'), '{"body": "x", "author": "me"}') $$,
  '22023', null, 'and nothing else unknown');
reset role;
select is(
  (select count(*)::int from audit.logs
   where action = 'customer.note_added' and entity_id = pg_temp.id('priya')::text
     and changes::text not like '%nuts%'),
  1, 'adding it is audited, without its text');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006104'); end $$;
insert into ids select 'n2', public.create_customer_note(pg_temp.id('t1'), pg_temp.id('priya'),
  '{"body": "Likes it short"}');
select isnt(pg_temp.id('n2'), null, 'Staff add notes');
select throws_ok(
  $$ select public.update_customer_note(pg_temp.id('t1'), pg_temp.id('priya'), pg_temp.id('n2'), '{"body": "x"}') $$,
  '42501', null, 'but don''t change them');
select throws_ok(
  $$ select public.delete_customer_note(pg_temp.id('t1'), pg_temp.id('priya'), pg_temp.id('n2')) $$,
  '42501', null, 'nor delete them');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006101'); end $$;
do $$ begin
  perform public.update_customer_note(pg_temp.id('t1'), pg_temp.id('priya'), pg_temp.id('n1'),
    '{"body": "Allergic to nuts and latex", "is_pinned": false}');
  perform public.delete_customer_note(pg_temp.id('t1'), pg_temp.id('priya'), pg_temp.id('n2'));
end $$;
select results_eq(
  $$ select body, is_pinned from public.customer_notes where customer_id = pg_temp.id('priya') $$,
  $$ values ('Allergic to nuts and latex', false) $$,
  'the owner edits and unpins one, and deletes the other (out of sight)');
select throws_ok(
  $$ select public.delete_customer_note(pg_temp.id('t1'), pg_temp.id('priya'), pg_temp.id('n2')) $$,
  'P0002', 'note not found', 'a deleted note is gone');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006105'); end $$;
select is((select count(*)::int from public.customer_notes), 0, 'without crm.note.view, no notes');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006102'); end $$;
select is((select count(*)::int from public.customer_notes where tenant_id = pg_temp.id('t1')), 0,
  'another business sees none');
select throws_ok(
  $$ select public.create_customer_note(pg_temp.id('t1'), pg_temp.id('priya'), '{"body": "x"}') $$,
  '42501', null, 'nor writes them');
select throws_ok(
  $$ select public.create_customer_note(pg_temp.id('t2'), pg_temp.id('priya'), '{"body": "x"}') $$,
  'P0002', 'customer not found', 'not even through its own business');
reset role;

-- ── Tags ───────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006104'); end $$;
do $$ begin
  perform public.set_customer_tags(pg_temp.id('t1'), pg_temp.id('priya'), '["VIP", " vip ", "Prefers  mornings"]');
end $$;
select is(pg_temp.tags_of('priya'), array['Prefers mornings', 'VIP'],
  'Staff tag a customer: new names join the list, once whatever the case');
do $$ begin
  perform public.set_customer_tags(pg_temp.id('t1'), pg_temp.id('priya'), '["vip", "Regular"]');
end $$;
select is(pg_temp.tags_of('priya'), array['Regular', 'VIP'], 'the tags given are exactly the tags kept');
select is((select count(*)::int from public.tags where tenant_id = pg_temp.id('t1')), 3,
  'a tag taken off stays in the list');
select throws_ok(
  $$ select public.set_customer_tags(pg_temp.id('t1'), pg_temp.id('priya'),
       (select jsonb_agg('t' || g) from generate_series(1, 21) g)) $$,
  '22023', 'tags: at most 20 per customer', 'at most 20 tags per customer');
select throws_ok(
  $$ select public.set_customer_tags(pg_temp.id('t1'), pg_temp.id('priya'), '["a, b"]') $$,
  '22023', 'tag 1: no commas', 'no commas in a tag');
insert into ids select 'vip', id from public.tags where tenant_id = pg_temp.id('t1') and name = 'VIP';
insert into ids select 'regular', id from public.tags where tenant_id = pg_temp.id('t1') and name = 'Regular';
select throws_ok(
  $$ select public.rename_tag(pg_temp.id('t1'), pg_temp.id('vip'), 'Gold') $$,
  '42501', null, 'Staff don''t rename tags');
reset role;
select results_eq(
  $$ select changes from audit.logs
     where action = 'customer.tags_changed' and entity_id = pg_temp.id('priya')::text
     order by changes::text $$,
  $$ values ('{"added": ["Prefers mornings", "VIP"], "removed": []}'::jsonb),
            ('{"added": ["Regular"], "removed": ["Prefers mornings"]}'::jsonb) $$,
  'each change of tags is audited: what was added and taken off');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006101'); end $$;
select throws_ok(
  $$ select public.rename_tag(pg_temp.id('t1'), pg_temp.id('vip'), 'regular') $$,
  '23505', null, 'a tag can''t take a name in use, whatever the case');
do $$ begin perform public.rename_tag(pg_temp.id('t1'), pg_temp.id('vip'), 'Gold'); end $$;
select is(pg_temp.tags_of('priya'), array['Gold', 'Regular'], 'renaming changes it for the customer');
select results_eq(
  $$ select (r ->> 'total')::int, r -> 'items' -> 0 -> 'tags'
     from public.search_customers(pg_temp.id('t1'), null, 25, 0, pg_temp.id('regular')) r $$,
  $$ values (1, '["Gold", "Regular"]'::jsonb) $$,
  'search keeps the customers with a tag, and lists their tags');
do $$ begin perform public.delete_tag(pg_temp.id('t1'), pg_temp.id('regular')); end $$;
select is(pg_temp.tags_of('priya'), array['Gold'], 'deleting a tag takes it off every customer');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006105'); end $$;
select is((public.search_customers(pg_temp.id('t1')) -> 'items' -> 0) ? 'tags', false,
  'without crm.note.view, search lists no tags');
select throws_ok(
  $$ select public.search_customers(pg_temp.id('t1'), null, 25, 0, pg_temp.id('vip')) $$,
  '42501', null, 'nor filters by one');
reset role;

-- ── History ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006101'); end $$;
select results_eq(
  $$ select (s -> 'appointments' ->> 'completed')::int, (s -> 'appointments' ->> 'no_shows')::int,
            (s -> 'appointments' ->> 'upcoming')::int, (s -> 'appointments' ->> 'last_visit_at')::timestamptz,
            (s -> 'appointments' ->> 'next_at')::timestamptz, (s -> 'invoices' ->> 'count')::int,
            (s -> 'invoices' ->> 'total')::numeric, (s -> 'invoices' ->> 'due')::numeric
     from public.customer_summary(pg_temp.id('t1'), pg_temp.id('priya')) s $$,
  $$ values (2, 1, 1, now() - interval '3 days', now() + interval '7 days', 2, 2270::numeric, 770::numeric) $$,
  'the summary counts visits, no-shows and what''s ahead, and invoices not cancelled');
select is(
  pg_temp.names(public.customer_timeline(pg_temp.id('t1'), pg_temp.id('priya'))),
  array['a_next', 'inv_cancelled', 'inv_north', 'a_north', 'a_noshow', 'inv_main', 'a_done', 'priya'],
  'the timeline: appointments at their start, invoices when issued, latest first, then when she was added');
select is(
  pg_temp.names(public.customer_timeline(pg_temp.id('t1'), pg_temp.id('priya'), null, null, 3))
  || pg_temp.names(public.customer_timeline(pg_temp.id('t1'), pg_temp.id('priya'), now() - interval '3 days' + interval '2 hours',
                                            pg_temp.id('inv_north'), 3)),
  array['a_next', 'inv_cancelled', 'inv_north', 'a_north', 'a_noshow', 'inv_main'],
  'a page at a time, from where the last one ended');
select is(
  public.customer_timeline(pg_temp.id('t1'), pg_temp.id('priya'), null, null, 3) -> 'next',
  jsonb_build_object('at', now() - interval '3 days' + interval '2 hours', 'id', pg_temp.id('inv_north')),
  'next says where the page before starts');
select is(
  public.customer_timeline(pg_temp.id('t1'), pg_temp.id('priya'), now() - interval '10 days', pg_temp.id('a_done'), 3),
  jsonb_build_object('items', jsonb_build_array(jsonb_build_object(
    'kind', 'customer_added', 'id', pg_temp.id('priya'), 'at', now() - interval '30 days', 'source', 'manual')),
    'next', null),
  'and is null on the last');
select results_eq(
  $$ select e ->> 'branch_name', e -> 'services', (e ->> 'upcoming')::boolean
     from jsonb_array_elements(public.customer_timeline(pg_temp.id('t1'), pg_temp.id('priya')) -> 'items') e
     where e ->> 'id' in (pg_temp.id('a_done')::text, pg_temp.id('a_next')::text)
     order by e ->> 'at' $$,
  $$ values ('Main', '[{"name": "Cut", "staff_name": "Asha"}]'::jsonb, false),
            ('Main', '[{"name": "Cut", "staff_name": "Asha"}]'::jsonb, true) $$,
  'an appointment says where, what and with whom, and whether it is still ahead');
select is(
  (select e ->> 'appointment_id'
   from jsonb_array_elements(public.customer_timeline(pg_temp.id('t1'), pg_temp.id('priya')) -> 'items') e
   where e ->> 'id' = pg_temp.id('inv_main')::text),
  pg_temp.id('a_done')::text, 'an invoice says which appointment it bills');
select throws_ok(
  $$ select public.customer_timeline(pg_temp.id('t1'), pg_temp.id('priya'), now(), null) $$,
  '22023', 'before: give both its time and id', 'a page starts at a time and an id');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006103'); end $$;
select is(
  pg_temp.names(public.customer_timeline(pg_temp.id('t1'), pg_temp.id('priya'))),
  array['a_next', 'inv_cancelled', 'a_noshow', 'inv_main', 'a_done', 'priya'],
  'Main''s manager sees only Main''s appointments and invoices');
select results_eq(
  $$ select (s -> 'appointments' ->> 'completed')::int, (s -> 'invoices' ->> 'total')::numeric
     from public.customer_summary(pg_temp.id('t1'), pg_temp.id('priya')) s $$,
  $$ values (1, 1770::numeric) $$,
  'and counts only those');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006105'); end $$;
select is(public.customer_summary(pg_temp.id('t1'), pg_temp.id('priya')),
  '{"appointments": null, "invoices": null}'::jsonb,
  'someone who sees neither appointments nor invoices gets neither');
select is(pg_temp.names(public.customer_timeline(pg_temp.id('t1'), pg_temp.id('priya'))), array['priya'],
  'only when the customer was added');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000006102'); end $$;
select throws_ok(
  $$ select public.customer_summary(pg_temp.id('t1'), pg_temp.id('priya')) $$,
  '42501', null, 'another business sees no history');
reset role;

select * from finish();
rollback;
