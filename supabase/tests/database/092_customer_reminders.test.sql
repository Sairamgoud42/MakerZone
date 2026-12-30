-- Task 11.10: birthday, anniversary and re-visit messages (migration 20270111090000).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(37);

-- A owns T1 (Professional: CRM) · S is staff (sees the settings, can't change
-- them) · M manages a branch (changes them) · I is an inventory manager (no
-- CRM notes) · B owns T2 (Starter: no CRM).
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000009201', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000009202', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000009203', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000009204', 'm@example.com', now()),
  ('00000000-0000-0000-0000-000000009205', 'i@example.com', now());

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

-- A completed (or other) appointment of p_customer in T1 at p_start, with Asha.
create function pg_temp.visit(p_customer text, p_start timestamptz, p_status text default 'completed')
returns void language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
  v_t  uuid := pg_temp.id('t1');
begin
  insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at, status)
  values (v_id, v_t, (select id from public.tenant_branches where tenant_id = v_t and is_default),
          pg_temp.id(p_customer), pg_temp.id('asha'), p_start, p_start + interval '30 minutes', 'checked_in');
  insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id, start_at,
                                           end_at, price)
  values (v_t, v_id, 1, pg_temp.id('cut'), pg_temp.id('asha'), p_start, p_start + interval '30 minutes', 400);
  update public.appointments set status = p_status where id = v_id;
end;
$$;
-- The messages queued for a customer: "customer.birthday email".
create function pg_temp.sent(p_customer text) returns text[] language sql stable as $$
  select array(select n.event_key || ' ' || n.channel from public.notifications n
               where n.customer_id = pg_temp.id(p_customer) and n.status = 'queued'
               order by n.event_key, n.channel)
$$;
create function pg_temp.run(p_at timestamptz) returns jsonb language sql as $$
  select public.queue_customer_reminders(p_at)
$$;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009201'); end $$;
insert into ids values ('t1', public.provision_tenant('reminders-one', 'One', 'One', 'salon', p_plan_key => 'professional'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009202'); end $$;
insert into ids values ('t2', public.provision_tenant('reminders-two', 'Two', 'Two', 'salon', p_plan_key => 'starter'));
reset role;
update public.tenant_settings set timezone = 'Asia/Kolkata' where tenant_id in (pg_temp.id('t1'), pg_temp.id('t2'));
update public.tenant_branches set name = 'Indiranagar' where tenant_id = pg_temp.id('t1') and is_default;

insert into ids values ('s', gen_random_uuid()), ('m', gen_random_uuid()), ('i', gen_random_uuid()),
  ('cut', gen_random_uuid()), ('asha', gen_random_uuid()),
  ('priya', gen_random_uuid()), ('ravi', gen_random_uuid()), ('kiran', gen_random_uuid()),
  ('gone', gen_random_uuid()), ('meera', gen_random_uuid()), ('arjun', gen_random_uuid()),
  ('dev', gen_random_uuid()), ('tara', gen_random_uuid()), ('leela', gen_random_uuid()),
  ('soon', gen_random_uuid()), ('zoya', gen_random_uuid());
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  (pg_temp.id('s'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000009203', true, now()),
  (pg_temp.id('m'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000009204', true, now()),
  (pg_temp.id('i'), pg_temp.id('t1'), '00000000-0000-0000-0000-000000009205', true, now());
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, pg_temp.id(m.who), r.id
from public.roles r join (values ('staff', 's'), ('branch_manager', 'm'), ('inventory_manager', 'i')) m (key, who)
  on m.key = r.key
where r.tenant_id = pg_temp.id('t1');
insert into public.services (id, tenant_id, name, duration_min, price) values
  (pg_temp.id('cut'), pg_temp.id('t1'), 'Cut', 30, 400);
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('asha'), pg_temp.id('t1'), 'Asha');

-- The day in the tests is Tuesday 10 March 2026 in India (10:30 at 05:00 UTC).
insert into public.customers (id, tenant_id, full_name, email, phone_e164, dob, anniversary, marketing_consent, consent_at)
values
  -- Birthday today, agreed to marketing.
  (pg_temp.id('priya'), pg_temp.id('t1'), 'Priya', 'priya@example.com', '+919800000001', '1990-03-10', null, true, now()),
  -- Birthday today, didn't agree.
  (pg_temp.id('ravi'), pg_temp.id('t1'), 'Ravi', 'ravi@example.com', null, '1985-03-10', null, false, null),
  -- Anniversary today.
  (pg_temp.id('kiran'), pg_temp.id('t1'), 'Kiran', 'kiran@example.com', null, '1980-07-01', '2015-03-10', true, now()),
  -- Birthday today, deleted.
  (pg_temp.id('gone'), pg_temp.id('t1'), 'Gone', 'gone@example.com', null, '1991-03-10', null, true, now()),
  -- Last here 45 days ago (24 January).
  (pg_temp.id('meera'), pg_temp.id('t1'), 'Meera', 'meera@example.com', null, null, null, true, now()),
  -- Also 45 days ago, but booked again.
  (pg_temp.id('arjun'), pg_temp.id('t1'), 'Arjun', 'arjun@example.com', null, null, null, true, now()),
  -- Last here 60 days ago.
  (pg_temp.id('dev'), pg_temp.id('t1'), 'Dev', 'dev@example.com', null, null, null, true, now()),
  -- 44 days ago: due tomorrow.
  (pg_temp.id('tara'), pg_temp.id('t1'), 'Tara', 'tara@example.com', null, null, null, true, now()),
  -- 41 days ago: due on the 14th.
  (pg_temp.id('leela'), pg_temp.id('t1'), 'Leela', 'leela@example.com', null, null, null, true, now()),
  -- Turns 28 in two days (whatever today is), for upcoming_customer_dates.
  (pg_temp.id('soon'), pg_temp.id('t1'), 'Soon', null, null,
   make_date(extract(year from (now() at time zone 'Asia/Kolkata')::date + 2)::integer - 28,
             extract(month from (now() at time zone 'Asia/Kolkata')::date + 2)::integer,
             extract(day from (now() at time zone 'Asia/Kolkata')::date + 2)::integer), null, false, null),
  -- T2 (no CRM): birthday today.
  (pg_temp.id('zoya'), pg_temp.id('t2'), 'Zoya', 'zoya@example.com', null, '1995-03-10', null, true, now());
update public.customers set deleted_at = now() where id = pg_temp.id('gone');

select pg_temp.visit('meera', '2026-01-24 05:00+00');
select pg_temp.visit('arjun', '2026-01-24 06:00+00');
select pg_temp.visit('arjun', '2026-03-20 06:00+00', 'booked');
select pg_temp.visit('dev', '2026-01-09 05:00+00');
select pg_temp.visit('tara', '2026-01-25 05:00+00');
select pg_temp.visit('leela', '2026-01-28 05:00+00');

-- ── Privileges and settings ────────────────────────────────────────────────
select ok(not has_table_privilege('authenticated', 'public.customer_reminder_settings', 'select, insert, update, delete')
  and not has_table_privilege('anon', 'public.customer_reminder_settings', 'select'),
  'the settings are only reached through the functions');
select ok(not has_function_privilege('authenticated', 'public.queue_customer_reminders(timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.queue_customer_reminders(timestamptz)', 'execute'),
  'the job is for the service role only');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009203'); end $$;
select is(public.get_customer_reminder_settings(pg_temp.id('t1')),
  '{"birthday": false, "anniversary": false, "revisit": false, "revisit_after_days": 45, "send_hour": 10}'::jsonb,
  'nothing is sent until the business turns it on');
reset role;
select is(pg_temp.run('2026-03-10 05:00+00') ->> 'businesses', '0', 'so the job does nothing');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009203'); end $$;
select throws_ok($$select public.set_customer_reminder_settings(pg_temp.id('t1'), '{"birthday": true}')$$, '42501', null,
  'staff can''t turn it on');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009205'); end $$;
select throws_ok($$select public.get_customer_reminder_settings(pg_temp.id('t1'))$$, '42501', null,
  'nor see it without the CRM notes');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009204'); end $$;
select throws_ok($$select public.set_customer_reminder_settings(pg_temp.id('t1'), '{"revisit_after_days": 6}')$$, '22023',
  'revisit_after_days: choose 7 to 365 days', 'a week at least');
select throws_ok($$select public.set_customer_reminder_settings(pg_temp.id('t1'), '{"revisit_after_days": 30.5}')$$,
  '22023', 'revisit_after_days: choose 7 to 365 days', 'whole days');
select throws_ok($$select public.set_customer_reminder_settings(pg_temp.id('t1'), '{"send_hour": 22}')$$, '22023',
  'send_hour: choose an hour from 6 to 21', 'not at night');
select throws_ok($$select public.set_customer_reminder_settings(pg_temp.id('t1'), '{"birthday": "yes"}')$$, '22023',
  'birthday: expected true or false', 'on or off');
select throws_ok($$select public.set_customer_reminder_settings(pg_temp.id('t1'), '{"channel": "sms"}')$$, '22023',
  null, 'unknown settings are refused');
select is(public.set_customer_reminder_settings(pg_temp.id('t1'),
            '{"birthday": true, "anniversary": true, "revisit": true}'),
  '{"birthday": true, "anniversary": true, "revisit": true, "revisit_after_days": 45, "send_hour": 10}'::jsonb,
  'a branch manager turns them on');
reset role;
select is((select count(*)::int from audit.logs
           where tenant_id = pg_temp.id('t1') and action = 'customer_reminders.settings_changed'
             and changes -> 'after' ->> 'birthday' = 'true'
             and changes -> 'before' ->> 'birthday' = 'false'), 1, 'audited, before and after');
-- T2 has no CRM, whatever its settings say.
insert into public.customer_reminder_settings (tenant_id, birthday_enabled) values (pg_temp.id('t2'), true);

-- ── The day ────────────────────────────────────────────────────────────────
select is(pg_temp.run('2026-03-10 04:00+00') ->> 'businesses', '0', 'not before 10:00 in the business''s time zone');
select is(pg_temp.run('2026-03-10 05:00+00'),
  '{"businesses": 1, "birthdays": 1, "anniversaries": 1, "revisits": 1}'::jsonb, 'from then, once a day');
select is(pg_temp.sent('priya'), array['customer.birthday email'], 'a birthday greeting, by email');
select is((select n.recipient_email::text || ' ' || (n.payload ->> 'customer_name') from public.notifications n
           where n.customer_id = pg_temp.id('priya')), 'priya@example.com Priya',
  'to the customer, by name (and in their contact history)');
select is(pg_temp.sent('ravi'), '{}'::text[], 'not to a customer who didn''t agree to marketing');
select is(pg_temp.sent('gone'), '{}'::text[], 'nor to a deleted one');
select is(pg_temp.sent('kiran'), array['customer.anniversary email'], 'an anniversary greeting');
select is(pg_temp.sent('meera'), array['customer.revisit email'], 'a re-visit reminder 45 days after the last visit');
select is((select n.payload ->> 'branch_name' || ', ' || (n.payload ->> 'last_visit') from public.notifications n
           where n.customer_id = pg_temp.id('meera')), 'Indiranagar, 24 January 2026', 'saying where and when');
select is(pg_temp.sent('arjun'), '{}'::text[], 'not to a customer who has booked again');
select is(pg_temp.sent('dev') || pg_temp.sent('zoya'), '{}'::text[],
  'nor for older visits, nor in a business without CRM');
select is(pg_temp.run('2026-03-10 09:00+00') ->> 'businesses', '0', 'the next run the same day does nothing');

select is(pg_temp.run('2026-03-11 05:00+00'),
  '{"businesses": 1, "birthdays": 0, "anniversaries": 0, "revisits": 1}'::jsonb, 'the next day: the next re-visit');
select is(pg_temp.sent('tara'), array['customer.revisit email'], 'Tara''s');
select is(pg_temp.run('2026-03-14 05:00+00') ->> 'revisits', '1', 'days the job missed are caught up');
select is(pg_temp.sent('leela'), array['customer.revisit email'], 'Leela''s');

-- Turned off: none.
update public.customer_reminder_settings set birthday_enabled = false where tenant_id = pg_temp.id('t1');
update public.customers set dob = '1990-03-15' where id = pg_temp.id('ravi');
update public.customers set marketing_consent = true, consent_at = now() where id = pg_temp.id('ravi');
select is(pg_temp.run('2026-03-15 05:00+00') ->> 'birthdays', '0', 'a greeting turned off isn''t sent');

-- ── 29 February ────────────────────────────────────────────────────────────
select ok(app_private.same_day_of_year('2000-02-29', '2027-02-28')
  and not app_private.same_day_of_year('2000-02-29', '2028-02-28')
  and app_private.same_day_of_year('2000-02-29', '2028-02-29'),
  'a 29 February birthday is on 28 February in other years');

-- ── Coming up ──────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009203'); end $$;
select is((select e - 'customer_id' - 'on' from jsonb_array_elements(public.upcoming_customer_dates(pg_temp.id('t1'))) e
           where e ->> 'customer_id' = pg_temp.id('soon')::text),
  '{"full_name": "Soon", "kind": "birthday", "years": 28, "marketing_consent": false}'::jsonb,
  'the team sees birthdays coming up, and how old they turn');
select throws_ok($$select public.upcoming_customer_dates(pg_temp.id('t1'), 32)$$, '22023', 'days: choose 1 to 31',
  'up to a month ahead');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009205'); end $$;
select throws_ok($$select public.upcoming_customer_dates(pg_temp.id('t1'))$$, '42501', null,
  'not without the CRM notes');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009202'); end $$;
select throws_ok($$select public.upcoming_customer_dates(pg_temp.id('t1'))$$, '42501', null,
  'nor from another business');
reset role;

-- ── Templates ──────────────────────────────────────────────────────────────
select ok(app_private.template_variables('customer.revisit') @> array['branch_name', 'customer_name', 'last_visit', 'site_url'],
  'the re-visit texts say where and when, and link to booking');
select is((select count(*)::int from app_private.editable_notification_templates()
           where event_key like 'customer.%' and channel = 'email'), 3, 'the business can change the three emails');

select * from finish();
rollback;
