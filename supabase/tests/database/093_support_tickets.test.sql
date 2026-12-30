-- Task 12.1: support tickets (migration 20270112090000).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(58);

-- P Super Admin · Q Support Admin · A owns T1 · S and R are staff of T1
-- (open tickets, see their own) · B owns T2 · N is nobody.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000009301', 'p@example.com', now()),
  ('00000000-0000-0000-0000-000000009302', 'q@example.com', now()),
  ('00000000-0000-0000-0000-000000009303', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000009304', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000009305', 'r@example.com', now()),
  ('00000000-0000-0000-0000-000000009306', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000009307', 'n@example.com', now());
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000009301', 'super_admin'),
  ('00000000-0000-0000-0000-000000009302', 'support_admin');
update public.profiles set full_name = 'Priya Support' where user_id = '00000000-0000-0000-0000-000000009301';
update public.profiles set full_name = 'Sam Staff' where user_id = '00000000-0000-0000-0000-000000009304';

create function pg_temp.login(p_user uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;
create function pg_temp.ticket(p_name text) returns public.support_tickets language sql stable as $$
  select * from public.support_tickets where id = pg_temp.id(p_name)
$$;
-- The ticket as S sees it.
create function pg_temp.seen(p_name text) returns jsonb language sql as $$
  select public.support_ticket(pg_temp.id('t1'), pg_temp.id(p_name))
$$;
grant execute on function pg_temp.seen(text) to authenticated;
create function pg_temp.as_admin() returns void language sql as $$
  select pg_temp.login('00000000-0000-0000-0000-000000009301', 'aal2')
$$;
grant execute on function pg_temp.as_admin() to authenticated;
-- Notifications to S: "support.ticket_replied email".
create function pg_temp.told_s() returns text[] language sql stable as $$
  select array(select n.event_key || ' ' || n.channel from public.notifications n
               where n.recipient_user_id = '00000000-0000-0000-0000-000000009304'
               order by n.created_at, n.event_key, n.channel)
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009303'); end $$;
insert into ids values ('t1', public.provision_tenant('support-one', 'One', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009306'); end $$;
insert into ids values ('t2', public.provision_tenant('support-two', 'Two', 'Two', 'salon'));
reset role;
insert into public.tenant_users (tenant_id, user_id, all_branches, joined_at)
select pg_temp.id('t1'), u, true, now()
from unnest(array['00000000-0000-0000-0000-000000009304', '00000000-0000-0000-0000-000000009305']::uuid[]) u;
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select tu.tenant_id, tu.id, r.id
from public.tenant_users tu join public.roles r on r.tenant_id = tu.tenant_id and r.key = 'staff'
where tu.tenant_id = pg_temp.id('t1') and tu.user_id in ('00000000-0000-0000-0000-000000009304',
                                                          '00000000-0000-0000-0000-000000009305');

-- ── Privileges ─────────────────────────────────────────────────────────────
select ok(not has_table_privilege('authenticated', 'public.support_tickets', 'select, insert, update, delete')
  and not has_table_privilege('authenticated', 'public.support_ticket_messages', 'select, insert, update, delete')
  and not has_table_privilege('authenticated', 'public.support_ticket_events', 'select, insert, update, delete')
  and not has_table_privilege('anon', 'public.support_tickets', 'select'),
  'tickets are only reached through the functions');

-- ── Opening one ────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009304'); end $$;
select throws_ok($$select public.create_support_ticket(pg_temp.id('t1'),
  '{"category": "gossip", "subject": "Hello", "body": "Hi"}')$$, '22023', 'category: choose what it is about',
  'a category from the list');
select throws_ok($$select public.create_support_ticket(pg_temp.id('t1'),
  '{"category": "billing", "subject": "Hi", "body": "Hi"}')$$, '22023', 'subject: use 3 to 200 characters',
  'a subject');
select throws_ok($$select public.create_support_ticket(pg_temp.id('t1'),
  '{"category": "billing", "subject": "Invoice", "body": "  "}')$$, '22023', 'body: write a message',
  'and a message');
select throws_ok($$select public.create_support_ticket(pg_temp.id('t1'),
  '{"category": "billing", "subject": "Invoice", "body": "x", "priority": "asap"}')$$, '22023',
  'priority: choose low, normal, high or urgent', 'a priority from the list');
select throws_ok($$select public.create_support_ticket(pg_temp.id('t1'),
  '{"category": "billing", "subject": "Invoice", "body": "x", "status": "closed"}')$$, '22023', null,
  'nothing else');
insert into ids values ('invoice', public.create_support_ticket(pg_temp.id('t1'),
  '{"category": "billing", "subject": "  Invoice shows the wrong GSTIN ", "body": "Our GSTIN changed last month."}'));
select throws_ok($$select public.create_support_ticket(pg_temp.id('t2'),
  '{"category": "billing", "subject": "Invoice", "body": "x"}')$$, '42501', null, 'only in one''s own business');
reset role;

select ok((select number >= 1001 and status = 'open' and priority = 'normal' and subject = 'Invoice shows the wrong GSTIN'
           and created_by = '00000000-0000-0000-0000-000000009304' from pg_temp.ticket('invoice')),
  'open, normal priority, with a number');
select is((select sla_due_at - created_at from pg_temp.ticket('invoice')), interval '24 hours',
  'a first reply is due within 24 hours at normal priority');
select is((select count(*)::int from audit.logs where action = 'support.ticket_created'
           and entity_id = pg_temp.id('invoice')::text), 1, 'audited');

-- ── Who sees it ────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009304'); end $$;
select is((public.list_support_tickets(pg_temp.id('t1')) ->> 'total')::int, 1, 'the one who opened it');
select is(pg_temp.seen('invoice') -> 'messages' -> 0 ->> 'author_name', 'Sam Staff', 'with the conversation');
select is((select array_agg(e ->> 'event') from jsonb_array_elements(pg_temp.seen('invoice') -> 'events') e),
  array['created'], 'and its history');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009303'); end $$;
select is((public.list_support_tickets(pg_temp.id('t1')) -> 'items' -> 0 ->> 'created_by'), 'Sam Staff',
  'the owner sees every ticket of the business');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009305'); end $$;
select is((public.list_support_tickets(pg_temp.id('t1')) ->> 'total')::int, 0, 'other staff don''t');
select throws_ok($$select pg_temp.seen('invoice')$$, 'P0002', 'ticket not found', 'nor open it');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009306'); end $$;
select throws_ok($$select pg_temp.seen('invoice')$$, '42501', null, 'nor does another business');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009307', 'aal2'); end $$;
select throws_ok($$select public.admin_list_support_tickets()$$, '42501', null, 'nor anyone else');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009301', 'aal1'); end $$;
select throws_ok($$select public.admin_list_support_tickets()$$, '42501', null, 'support needs MFA');

-- ── Support answers ────────────────────────────────────────────────────────
do $$ begin perform pg_temp.as_admin(); end $$;
select is((select e - 'id' - 'created_at' - 'last_activity_at' - 'sla_due_at' - 'number' - 'tenant_id'
           from jsonb_array_elements(public.admin_list_support_tickets() -> 'items') e
           where e ->> 'id' = pg_temp.id('invoice')::text),
  jsonb_build_object('category', 'billing', 'priority', 'normal', 'status', 'open',
    'subject', 'Invoice shows the wrong GSTIN', 'created_by', 'Sam Staff', 'first_response_at', null,
    'overdue', false, 'rating', null, 'business_name', 'One', 'assigned_to', null, 'assigned_to_name', null),
  'support sees every business''s tickets');
select is(public.admin_list_support_tickets() -> 'counts', '{"active": 1, "overdue": 0, "unassigned": 1}'::jsonb,
  'with what needs doing');
select ok(public.admin_reply_support_ticket(pg_temp.id('invoice'), 'Checking with billing.', true) is not null,
  'an internal note');
reset role;
select is((select status from pg_temp.ticket('invoice')), 'open', 'changes nothing');
select is((select first_response_at from pg_temp.ticket('invoice')), null, 'nor answers the SLA');
select is(pg_temp.told_s(), '{}'::text[], 'nor tells anyone');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009304'); end $$;
select is(jsonb_array_length(pg_temp.seen('invoice') -> 'messages'), 1, 'and the business never sees it');

do $$ begin perform pg_temp.as_admin(); end $$;
select ok(public.admin_reply_support_ticket(pg_temp.id('invoice'), 'Fixed. Can you check the next invoice?') is not null,
  'a public reply');
reset role;
select ok((select status = 'pending_customer' and first_response_at is not null from pg_temp.ticket('invoice')),
  'waits on the business, and meets the SLA');
select is(pg_temp.told_s(), array['support.ticket_replied email', 'support.ticket_replied in_app'],
  'the one who opened it is told, by email and in the app');
select is((select n.payload ->> 'reply' from public.notifications n
           where n.recipient_user_id = '00000000-0000-0000-0000-000000009304' and n.channel = 'email'),
  'Fixed. Can you check the next invoice?', 'with the reply');
select is((select n.payload ->> 'link' from public.notifications n
           where n.recipient_user_id = '00000000-0000-0000-0000-000000009304' and n.channel = 'in_app'),
  '/support/' || pg_temp.id('invoice'), 'and a link to the ticket in the app');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009304'); end $$;
select is(pg_temp.seen('invoice') -> 'messages' -> 1 ->> 'author_name', 'MakerZone support',
  'support signs as MakerZone support');
select ok(public.reply_support_ticket(pg_temp.id('t1'), pg_temp.id('invoice'), 'Yes, it is right now.') is not null,
  'the business replies');
reset role;
select is((select status from pg_temp.ticket('invoice')), 'pending_internal', 'and it waits on support');

-- ── Assigning, priority, resolving ─────────────────────────────────────────
do $$ begin perform pg_temp.as_admin(); end $$;
select throws_ok($$select public.admin_update_support_ticket(pg_temp.id('invoice'),
  '{"assigned_to": "00000000-0000-0000-0000-000000009304"}')$$, '22023', 'assigned_to: choose a platform admin',
  'only to a platform admin');
select is(public.admin_update_support_ticket(pg_temp.id('invoice'),
  '{"assigned_to": "00000000-0000-0000-0000-000000009302", "priority": "urgent"}') ->> 'priority', 'urgent',
  'support assigns it and changes the priority');
reset role;
select is((select sla_due_at - created_at from pg_temp.ticket('invoice')), interval '24 hours',
  'the SLA was already met, so it stays');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009304'); end $$;
select is((select array_agg(e ->> 'event' order by e ->> 'event') from jsonb_array_elements(pg_temp.seen('invoice') -> 'events') e),
  array['created', 'priority', 'status', 'status'], 'the business sees the history, but not who it is assigned to');
do $$ begin perform pg_temp.as_admin(); end $$;
select is(public.admin_update_support_ticket(pg_temp.id('invoice'), '{"status": "resolved"}') ->> 'status', 'resolved',
  'support resolves it');
reset role;
select ok((select resolved_at is not null from pg_temp.ticket('invoice')), 'when');
select is((pg_temp.told_s())[3:4], array['support.ticket_resolved email', 'support.ticket_resolved in_app'],
  'the business is told');
select is((select count(*)::int from audit.logs where action = 'support.ticket_updated'
           and entity_id = pg_temp.id('invoice')::text and actor_type = 'platform_admin'), 2, 'audited');

-- ── Rating, reopening, closing ─────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009304'); end $$;
select throws_ok($$select public.rate_support_ticket(pg_temp.id('t1'), pg_temp.id('invoice'), '{"rating": 6}')$$,
  '22023', 'rating: choose 1 to 5', '1 to 5');
select lives_ok($$select public.rate_support_ticket(pg_temp.id('t1'), pg_temp.id('invoice'),
  '{"rating": 5, "comment": " Quick, thanks "}')$$, 'the business rates the help');
reset role;
select is((select rating || ' ' || rating_comment from pg_temp.ticket('invoice')), '5 Quick, thanks', 'kept');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009304'); end $$;
select ok(public.reply_support_ticket(pg_temp.id('t1'), pg_temp.id('invoice'), 'Oh, one more thing.') is not null,
  'a reply to a resolved ticket');
reset role;
select ok((select status = 'pending_internal' and resolved_at is null from pg_temp.ticket('invoice')), 'opens it again');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009304'); end $$;
select throws_ok($$select public.rate_support_ticket(pg_temp.id('t1'), pg_temp.id('invoice'), '{"rating": 4}')$$,
  '22023', 'rating: rate it once it is resolved', 'and it can''t be rated while open');
select lives_ok($$select public.close_support_ticket(pg_temp.id('t1'), pg_temp.id('invoice'))$$,
  'the one who opened it closes it');
select throws_ok($$select public.reply_support_ticket(pg_temp.id('t1'), pg_temp.id('invoice'), 'Hello?')$$,
  'MZ031', 'this ticket is closed; open a new one', 'a closed ticket takes no replies');
do $$ begin perform pg_temp.as_admin(); end $$;
select throws_ok($$select public.admin_reply_support_ticket(pg_temp.id('invoice'), 'Hello?')$$,
  'MZ031', 'this ticket is closed', 'from either side');

-- ── The SLA ────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009303'); end $$;
insert into ids values ('down', public.create_support_ticket(pg_temp.id('t1'),
  '{"category": "technical", "priority": "urgent", "subject": "Calendar won''t load", "body": "Blank page."}'));
reset role;
select is((select sla_due_at - created_at from pg_temp.ticket('down')), interval '4 hours', 'urgent: 4 hours');
do $$ begin perform pg_temp.as_admin(); end $$;
select public.admin_update_support_ticket(pg_temp.id('down'), '{"priority": "low"}');
reset role;
select is((select sla_due_at - created_at from pg_temp.ticket('down')), interval '72 hours',
  'before the first reply, the SLA follows the priority');
update public.support_tickets set sla_due_at = now() - interval '1 minute' where id = pg_temp.id('down');
select set_config('test.down_number', (select number::text from pg_temp.ticket('down')), true);
do $$ begin perform pg_temp.as_admin(); end $$;
select is(public.admin_list_support_tickets() -> 'items' -> 0 ->> 'id', pg_temp.id('down')::text,
  'overdue tickets come first');
select is(public.admin_list_support_tickets() -> 'counts' ->> 'overdue', '1', 'and are counted');
select is((public.admin_list_support_tickets(p_search => '#' || current_setting('test.down_number')) ->> 'total')::int,
  1, 'found by number');
select is((public.admin_dashboard() -> 'billing' ->> 'open_tickets')::int, 1, 'the dashboard counts open tickets');
select is((select array_agg(e ->> 'role' order by e ->> 'role') from jsonb_array_elements(public.admin_support_agents()) e),
  array['super_admin', 'support_admin'], 'tickets go to platform admins');
reset role;

select * from finish();
rollback;
