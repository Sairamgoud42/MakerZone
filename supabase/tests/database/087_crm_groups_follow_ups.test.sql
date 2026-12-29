-- Task 11.5: customer groups and follow-ups (migration 20270106090000).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(54);

-- A owns T1 · S is staff (adds, doesn't change others') · M manages a branch ·
-- I is an inventory manager (no CRM) · B owns T2.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000008701', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000008702', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000008703', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000008704', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000008705', 'i@example.com', now());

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

-- Adds a follow-up of T1 due in p_in and keeps its id under p_name.
create function pg_temp.follow(p_name text, p_customer text, p_in interval, p_more jsonb default '{}') returns void
language plpgsql as $$
begin
  insert into ids values (p_name, public.create_follow_up(pg_temp.id('t1'), pg_temp.id(p_customer),
    jsonb_build_object('note', p_name, 'due_at', now() + p_in) || p_more));
end;
$$;
grant execute on function pg_temp.follow(text, text, interval, jsonb) to authenticated;
create function pg_temp.change(p_name text, p_changes jsonb) returns void language sql as $$
  select public.update_follow_up(pg_temp.id('t1'), pg_temp.id(p_name), p_changes)
$$;
grant execute on function pg_temp.change(text, jsonb) to authenticated;
create function pg_temp.notes(p_open boolean, p_customer text default null, p_who text default null)
returns text[] language sql stable as $$
  select array(select i ->> 'note' from jsonb_array_elements(
    public.list_follow_ups(pg_temp.id('t1'), p_open, pg_temp.id(p_customer), pg_temp.id(p_who)) -> 'items') i)
$$;
grant execute on function pg_temp.notes(boolean, text, text) to authenticated;
-- A follow-up's reminder: "queued s@example.com".
create function pg_temp.reminder(p_name text) returns text language sql stable security definer as $$
  select n.status || ' ' || u.email
  from public.follow_ups f join public.notifications n on n.id = f.notification_id
  join auth.users u on u.id = n.recipient_user_id
  where f.id = (select id from pg_temp.ids where name = p_name)
$$;
grant execute on function pg_temp.reminder(text) to authenticated;
create function pg_temp.queued() returns integer language sql stable as $$
  select count(*)::int from public.notifications where event_key = 'crm.follow_up_due' and status = 'queued'
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008701'); end $$;
insert into ids values ('t1', public.provision_tenant('crm-one', 'One', 'One', 'salon', p_plan_key => 'professional'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008702'); end $$;
insert into ids values ('t2', public.provision_tenant('crm-two', 'Two', 'Two', 'salon'));
reset role;

insert into ids values ('s', '00000000-0000-0000-0000-00000000f873'), ('m', '00000000-0000-0000-0000-00000000f874'),
                       ('i', '00000000-0000-0000-0000-00000000f875'), ('priya', gen_random_uuid()),
                       ('ravi', gen_random_uuid()), ('zoya', gen_random_uuid());
insert into ids select 'a', id from public.tenant_users where tenant_id = pg_temp.id('t1');
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  (pg_temp.id('s'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000008703', true, now()),
  (pg_temp.id('m'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000008704', true, now()),
  (pg_temp.id('i'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000008705', true, now());
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, pg_temp.id(m.who), r.id
from public.roles r join (values ('staff', 's'), ('branch_manager', 'm'), ('inventory_manager', 'i')) m (key, who)
  on m.key = r.key
where r.tenant_id = pg_temp.id('t1');
insert into public.customers (id, tenant_id, full_name, phone_e164) values
  (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya', '+919800000001'),
  (pg_temp.id('ravi'), pg_temp.id('t1'), 'Ravi', '+919800000002'),
  (pg_temp.id('zoya'), pg_temp.id('t2'), 'Zoya', '+919800000003');

-- ── Groups ─────────────────────────────────────────────────────────────────
select ok(not has_table_privilege('authenticated', 'public.customer_groups', 'insert, update, delete')
  and not has_table_privilege('authenticated', 'public.customer_group_members', 'insert, update, delete')
  and not has_table_privilege('authenticated', 'public.follow_ups', 'insert, update, delete'),
  'the tables are only written by the functions');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008703'); end $$;
select lives_ok($$insert into ids values ('brides', public.create_customer_group(pg_temp.id('t1'), '  Brides   2027 '))$$,
  'staff add a group');
select is((select name::text from public.customer_groups), 'Brides 2027', 'its name is tidied');
select throws_ok($$select public.create_customer_group(pg_temp.id('t1'), 'BRIDES 2027')$$, '23505', null,
  'names are unique, whatever the case');
select throws_ok($$select public.create_customer_group(pg_temp.id('t1'), ' ')$$, '22023', 'name: name the group', 'and needed');
select is(public.change_customer_group_members(pg_temp.id('t1'), pg_temp.id('brides'),
  array[pg_temp.id('priya'), pg_temp.id('ravi'), pg_temp.id('priya')]), 2, 'customers are added, each once');
select is(public.change_customer_group_members(pg_temp.id('t1'), pg_temp.id('brides'),
  array[pg_temp.id('priya')], array[pg_temp.id('ravi')]), 1, 'and taken out');
select throws_ok($$select public.change_customer_group_members(pg_temp.id('t1'), pg_temp.id('brides'), array[pg_temp.id('zoya')])$$,
  'P0002', 'customer not found', 'not another business''s customer');
select throws_ok($$select public.change_customer_group_members(pg_temp.id('t1'), pg_temp.id('brides'))$$, '22023',
  'choose 1 to 500 customers', 'someone has to be chosen');
select throws_ok($$select public.change_customer_group_members(pg_temp.id('t1'), pg_temp.id('brides'),
  array[pg_temp.id('priya')], array[pg_temp.id('priya')])$$, '22023', null, 'nobody both in and out');
select is((select array_agg(i ->> 'full_name') from jsonb_array_elements(
  public.search_customers(pg_temp.id('t1'), p_group_id => pg_temp.id('brides')) -> 'items') i), array['Priya'],
  'the customer list filters by group');
select throws_ok($$select public.rename_customer_group(pg_temp.id('t1'), pg_temp.id('brides'), 'X')$$, '42501', null,
  'staff cannot rename one');
select throws_ok($$select public.delete_customer_group(pg_temp.id('t1'), pg_temp.id('brides'))$$, '42501', null, 'nor delete one');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008704'); end $$;
select lives_ok($$select public.rename_customer_group(pg_temp.id('t1'), pg_temp.id('brides'), 'brides 2027')$$,
  'a manager renames it, even only its case');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008705'); end $$;
select is((select count(*)::int from public.customer_groups), 0, 'without CRM access no groups are seen');
select throws_ok($$select public.search_customers(pg_temp.id('t1'), p_group_id => pg_temp.id('brides'))$$, '42501', null,
  'nor used as a filter');

-- ── Adding follow-ups ──────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008703'); end $$;
select is((select array_agg(e ->> 'id' order by e ->> 'id')
           from jsonb_array_elements(public.list_follow_up_assignees(pg_temp.id('t1'))) e),
  (select array_agg(id::text order by id::text) from ids where name in ('a', 's', 'm')), 'for anyone who can see them');
select lives_ok($$select pg_temp.follow('mine', 'priya', '2 days')$$, 'staff add one');
select is((select assigned_to from public.follow_ups where id = pg_temp.id('mine')), pg_temp.id('s'), 'for themselves unless said');
select is(pg_temp.reminder('mine'), 'queued s@example.com', 'with a reminder');
select lives_ok($$select pg_temp.follow('hers', 'ravi', '1 day', jsonb_build_object('assigned_to', pg_temp.id('m')))$$,
  'or for someone else');
select lives_ok($$select pg_temp.follow('late', 'priya', '-1 day', '{"assigned_to": null}')$$, 'a past time is allowed');
select is(pg_temp.reminder('late'), null, 'without a reminder');
select throws_ok($$select pg_temp.follow('x', 'priya', '1 day', jsonb_build_object('assigned_to', pg_temp.id('i')))$$, '22023',
  'assigned_to: choose someone on the team who can see follow-ups', 'not for someone who can''t see it');
select throws_ok($$select pg_temp.follow('x', 'priya', '9 years')$$, '22023', 'due_at: choose a date and time within 5 years',
  'not in the far future');
select throws_ok($$select pg_temp.follow('x', 'priya', '1 day', '{"note": " "}')$$, '22023', null, 'it says what to do');
select throws_ok($$select pg_temp.follow('x', 'priya', '1 day', '{"due_at": "soon"}')$$, '22023', null, 'and when');
select throws_ok($$select pg_temp.follow('x', 'zoya', '1 day')$$, 'P0002', 'customer not found', 'about a customer of the business');

reset role;
select ok((select n.send_at = f.due_at and n.payload ->> 'customer_name' = 'Priya' and n.payload ->> 'note' = 'mine'
             and n.channel = 'in_app' and n.payload ->> 'link' = '/customers/' || f.customer_id
           from public.follow_ups f join public.notifications n on n.id = f.notification_id where f.id = pg_temp.id('mine')),
  'the reminder comes at the due time, with what to do and where');

-- ── Listing ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008703'); end $$;
select is(pg_temp.notes(true), array['late', 'hers', 'mine'], 'open ones, soonest first');
select is(pg_temp.notes(true, 'priya'), array['late', 'mine'], 'of a customer');
select is(pg_temp.notes(true, null, 'm'), array['hers'], 'or of a person');
select is((public.list_follow_ups(pg_temp.id('t1')) ->> 'overdue')::int, 1, 'counts what is overdue');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008701'); end $$;
select lives_ok($$select pg_temp.follow('boss', 'ravi', '3 days')$$, 'the owner adds one');

-- ── Changing ───────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008703'); end $$;
select is((select i -> 'may_change' from jsonb_array_elements(public.list_follow_ups(pg_temp.id('t1')) -> 'items') i
           where i ->> 'note' = 'boss'), 'false', 'staff may not change someone else''s');
select throws_ok($$select pg_temp.change('boss', '{"status": "done"}')$$, '42501', null, 'and can''t');
select lives_ok($$select pg_temp.change('hers', '{"note": "Call Ravi"}')$$, 'one they added, they can');
select lives_ok($$select pg_temp.change('mine', jsonb_build_object('due_at', now() + interval '4 days'))$$, 'they move their own');
reset role;
select is(pg_temp.queued(), 3, 'the old reminder is cancelled, the new one queued');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008703'); end $$;
select lives_ok($$select pg_temp.change('mine', '{"status": "done"}')$$, 'and finish it');
select is(pg_temp.reminder('mine'), null, 'which ends its reminder');
select is(pg_temp.notes(false), array['mine'], 'it is among the closed ones');
select throws_ok($$select pg_temp.change('mine', '{"note": "Again"}')$$, '22023', 'open the follow-up again to change it',
  'closed ones aren''t edited');
select lives_ok($$select pg_temp.change('mine', '{"status": "open"}')$$, 'it can be opened again');
select is(pg_temp.reminder('mine'), 'queued s@example.com', 'with its reminder back');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008704'); end $$;
select lives_ok($$select pg_temp.change('boss', jsonb_build_object('assigned_to', pg_temp.id('m')))$$, 'a manager reassigns any');
select is(pg_temp.reminder('boss'), 'queued m@example.com', 'the reminder goes to the new person');

-- ── People and customers who go ────────────────────────────────────────────
reset role;
update public.tenant_users set status = 'suspended' where id = pg_temp.id('m');
select is(pg_temp.queued(), 1, 'someone suspended gets no reminders');
update public.tenant_users set status = 'active' where id = pg_temp.id('m');
select is(pg_temp.queued(), 3, 'back again, they do');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008701'); end $$;
select lives_ok($$select public.delete_customer(pg_temp.id('priya'))$$, 'a customer is deleted');
select is(pg_temp.notes(true), array['Call Ravi', 'boss'], 'their follow-ups go with them');
select is((select count(*)::int from public.customer_group_members), 0, 'and they leave their groups');
reset role;
select is(pg_temp.queued(), 2, 'with their reminders');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008702'); end $$;
select throws_ok($$select public.list_follow_ups(pg_temp.id('t1'))$$, '42501', null, 'another business sees nothing');

select * from finish();
rollback;
