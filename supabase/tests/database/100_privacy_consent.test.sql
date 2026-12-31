-- Task 12.8: privacy policy, terms and consent management (migration 20270119090000).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(69);

-- A owns T1 · B owns T2 · N signed up ticking the box · X signed up with versions that don't exist.
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000010001', 'a@example.com', now(), '{"full_name": "Asha"}'),
  ('00000000-0000-0000-0000-000000010002', 'b@example.com', now(), '{}'),
  ('00000000-0000-0000-0000-000000010003', 'n@example.com', now(),
   '{"full_name": "Nina", "accepted_legal": {"terms": "2026-12-31", "privacy": "2026-12-31"}}'),
  ('00000000-0000-0000-0000-000000010004', 'x@example.com', now(),
   '{"accepted_legal": {"terms": "1999-01-01", "privacy": 7}}');

create function pg_temp.login(p_user uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid, text) to authenticated;
create function pg_temp.as_a() returns void language sql as $$
  select pg_temp.login('00000000-0000-0000-0000-000000010001')
$$;
create function pg_temp.as_b() returns void language sql as $$
  select pg_temp.login('00000000-0000-0000-0000-000000010002')
$$;
grant execute on function pg_temp.as_a() to authenticated;
grant execute on function pg_temp.as_b() to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert, update on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated;
-- The link of Meena's latest marketing message.
create function pg_temp.token() returns text language sql stable as $$
  select payload ->> 'unsubscribe_token' from public.notifications
  where customer_id = pg_temp.id('meena') and payload ? 'unsubscribe_token'
  order by created_at desc, id limit 1
$$;

-- ── Terms and Privacy Policy ───────────────────────────────────────────────
select is(
  (select array_agg(document || ':' || version || ':' || source order by document)
   from public.legal_acceptances where user_id = '00000000-0000-0000-0000-000000010003'),
  array['privacy:2026-12-31:signup', 'terms:2026-12-31:signup'],
  'the sign-up checkbox is recorded, version and all');
select is((select count(*)::int from public.legal_acceptances where user_id = '00000000-0000-0000-0000-000000010004'),
  0, 'versions that don''t exist are not');
select is((select full_name from public.profiles where user_id = '00000000-0000-0000-0000-000000010003'),
  'Nina', 'and the profile is still made');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000010003'); end $$;
select is(public.legal_status() -> 'needs_acceptance', 'false', 'who accepted the current versions isn''t asked');
select is(jsonb_array_length(public.legal_status() -> 'documents'), 2, 'the two documents');
reset role;

do $$ begin perform pg_temp.as_a(); end $$;
select is(public.legal_status() -> 'needs_acceptance', 'true', 'who never accepted is asked');
select is(public.legal_status() #>> '{documents,1,kind}', 'terms', 'documents in order');
select is(public.legal_status() #> '{documents,1,accepted_version}', 'null', 'nothing accepted yet');
select throws_ok($$ select public.accept_legal_documents('{"terms": "2026-12-31", "privacy": "2020-01-01"}') $$,
  'MZ042', null, 'only the versions that are current');
select throws_ok($$ select public.accept_legal_documents('{"terms": "2026-12-31"}') $$,
  'MZ042', null, 'and both of them');
select throws_ok($$ select public.accept_legal_documents('"yes"') $$, '22023', null, 'an object');
select is(public.accept_legal_documents('{"terms": "2026-12-31", "privacy": "2026-12-31"}') -> 'needs_acceptance',
  'false', 'accepting them');
select lives_ok($$ select public.accept_legal_documents('{"terms": "2026-12-31", "privacy": "2026-12-31"}') $$,
  'again does no harm');
select throws_ok($$ select * from public.legal_acceptances $$, '42501', null,
  'the record is read through legal_status() only');
reset role;
select is(
  (select array_agg(document || ':' || source order by document) from public.legal_acceptances
   where user_id = '00000000-0000-0000-0000-000000010001'),
  array['privacy:prompt', 'terms:prompt'], 'recorded once each, as asked in the workspace');
select throws_ok($$ update public.legal_acceptances set version = '2026-12-31' $$, '23514', null,
  'acceptances are append-only');
do $$ begin perform set_config('request.jwt.claims', '', true); end $$;
select throws_ok($$ select public.legal_status() $$, '42501', null, 'legal_status needs a signed-in user');

-- A new version: everyone is asked again.
insert into platform.legal_documents (kind, version, title) values ('privacy', '2027-06-01', 'Privacy Policy');
do $$ begin perform pg_temp.as_a(); end $$;
select is(public.legal_status() -> 'needs_acceptance', 'true', 'a new version is asked for again');
select is(public.legal_status() #>> '{documents,0,accepted_version}', '2026-12-31', 'showing what was accepted');
reset role;
delete from platform.legal_documents where version = '2027-06-01';

-- The grievance contact.
update platform.platform_settings set value = '"help@makerzone.test"' where key = 'support.email';
update platform.platform_settings set value = '"MakerZone Pvt Ltd"' where key = 'billing.seller_legal_name';
select is(public.platform_legal_details() ->> 'grievance_email', 'help@makerzone.test',
  'without a grievance email, the support email');
select lives_ok($$ select app_private.check_setting_value('legal.grievance_email', '"privacy@makerzone.test"') $$,
  'a grievance email');
select throws_ok($$ select app_private.check_setting_value('legal.grievance_email', '"not an email"') $$, 'MZ011',
  null, 'that is an email');
select throws_ok($$ select app_private.check_setting_value('legal.grievance_officer', '"Asha\nRao"') $$, 'MZ011',
  null, 'and an officer on one line');
update platform.platform_settings set value = '"privacy@makerzone.test"' where key = 'legal.grievance_email';
update platform.platform_settings set value = '"Asha Rao, Grievance Officer"' where key = 'legal.grievance_officer';
select is(public.platform_legal_details() - 'address' - 'support_phone',
  '{"company": "MakerZone Pvt Ltd", "grievance_email": "privacy@makerzone.test",
    "grievance_officer": "Asha Rao, Grievance Officer", "support_email": "help@makerzone.test"}'::jsonb,
  'the platform''s legal details');
do $$ begin perform pg_temp.as_a(); end $$;
select throws_ok($$ select public.platform_legal_details() $$, '42501', null, 'for the server only');
reset role;

-- ── Customers' consent ─────────────────────────────────────────────────────
do $$ begin perform pg_temp.as_a(); end $$;
insert into ids values ('t1', public.provision_tenant('consent-one', 'One Legal', 'One', 'salon'));
insert into ids values ('meena', public.create_customer(pg_temp.id('t1'),
  '{"full_name": "Meena Rao", "email": "meena@example.com", "phone_e164": "+919800000011", "marketing_consent": true}'));
insert into ids values ('kiran', public.create_customer(pg_temp.id('t1'), '{"full_name": "Kiran Das"}'));
reset role;
do $$ begin perform pg_temp.as_b(); end $$;
insert into ids values ('t2', public.provision_tenant('consent-two', 'Two', 'Two', 'salon'));
reset role;

select is(
  (select array_agg(purpose || ':' || granted || ':' || source || ':' || (recorded_by is not null))
   from public.customer_consent_events where customer_id = pg_temp.id('meena')),
  array['marketing:true:staff:true'], 'consent given by the team, and by whom');
select is((select marketing_consent_source from public.customers where id = pg_temp.id('meena')), 'staff',
  'the customer says where it came from');
select is((select count(*)::int from public.customer_consent_events where customer_id = pg_temp.id('kiran')), 0,
  'no consent, nothing to record');
insert into public.customers (tenant_id, full_name, marketing_consent, consent_at, source)
values (pg_temp.id('t1'), 'From the import', true, now(), 'import');
select is((select e.source from public.customer_consent_events e
           join public.customers c on c.id = e.customer_id where c.full_name = 'From the import'),
  'import', 'imported consent is marked so');

do $$ begin perform pg_temp.as_a(); end $$;
select lives_ok($$ select public.set_customer_notification_channel(pg_temp.id('t1'), pg_temp.id('meena'), 'whatsapp', true) $$,
  'the team records WhatsApp consent');
reset role;
select is(public.record_whatsapp_opt_out('+919800000011'), 1, 'she replies STOP');
select is(
  (select array_agg(purpose || ':' || granted || ':' || source order by recorded_at, purpose)
   from public.customer_consent_events where customer_id = pg_temp.id('meena') and purpose = 'whatsapp'),
  array['whatsapp:true:staff', 'whatsapp:false:reply'], 'both are in the record');
select throws_ok($$ update public.customer_consent_events set granted = true $$, '23514', null,
  'the record is append-only');

do $$ begin perform pg_temp.as_a(); end $$;
select is(public.customer_consent_history(pg_temp.id('t1'), pg_temp.id('meena')) #>> '{marketing,source}', 'staff',
  'the team sees where consent came from');
select is(public.customer_consent_history(pg_temp.id('t1'), pg_temp.id('meena')) #>> '{events,0,purpose}', 'whatsapp',
  'and its history, latest first');
select is(public.customer_consent_history(pg_temp.id('t1'), pg_temp.id('meena')) #>> '{events,2,recorded_by}', 'Asha',
  'with who recorded it');
select throws_ok($$ select * from public.customer_consent_events $$, '42501', null,
  'only through customer_consent_history()');
reset role;
do $$ begin perform pg_temp.as_b(); end $$;
select throws_ok($$ select public.customer_consent_history(pg_temp.id('t1'), pg_temp.id('meena')) $$, '42501', null,
  'not another business''s customers');
reset role;

-- ── Marketing messages carry an unsubscribe link ───────────────────────────
select ok(app_private.queue_customer_message(c, 'customer.birthday', 'k1', jsonb_build_object('customer_id', c.id)),
  'a birthday greeting is queued')
from public.customers c where c.id = pg_temp.id('meena');
select is((select length(payload ->> 'unsubscribe_token') from public.notifications
           where customer_id = pg_temp.id('meena') and event_key = 'customer.birthday'), 32,
  'with a link token');
select is((select count(*)::int from public.customer_consent_links where customer_id = pg_temp.id('meena')), 1,
  'kept as a hash');
select is((select count(*)::int from public.customer_consent_links l join public.notifications n
             on n.payload ->> 'unsubscribe_token' = l.token_hash), 0, 'never in clear');
select ok(not app_private.queue_customer_message(c, 'customer.birthday', 'k2', '{}'), 'nothing to queue to Kiran')
from public.customers c where c.id = pg_temp.id('kiran');
select is((select count(*)::int from public.customer_consent_links where customer_id = pg_temp.id('kiran')), 0,
  'so no link either');

-- ── The preferences page behind the link ───────────────────────────────────
select throws_ok($$ select public.consent_preferences(pg_temp.id('t1'), 'not-a-token') $$, 'P0002', null,
  'a link that isn''t right');
select throws_ok($$ select public.consent_preferences(pg_temp.id('t2'), pg_temp.token()) $$, 'P0002', null,
  'nor another business''s');
select is(public.consent_preferences(pg_temp.id('t1'), pg_temp.token()),
  '{"business_name": "One", "customer_name": "Meena", "marketing": true,
    "channels": [{"channel": "email", "accepted": true}]}'::jsonb,
  'her choices, on the channels the business uses and can reach her on');
select throws_ok($$ select public.set_consent_preferences(pg_temp.id('t1'), pg_temp.token(), '{"marketing": "no"}') $$,
  '22023', null, 'choices are true or false');
select throws_ok($$ select public.set_consent_preferences(pg_temp.id('t1'), pg_temp.token(), '{"sms": true}') $$,
  '22023', null, 'only on channels the business uses');

-- A greeting is waiting when she unsubscribes.
select ok(app_private.queue_customer_message(c, 'customer.revisit', 'k3', jsonb_build_object('customer_id', c.id)),
  'a re-visit reminder is queued')
from public.customers c where c.id = pg_temp.id('meena');
select is(public.set_consent_preferences(pg_temp.id('t1'), pg_temp.token(), '{"marketing": false}') -> 'marketing',
  'false', 'one click: no more offers');
select is((select array_agg(status order by event_key) from public.notifications
           where customer_id = pg_temp.id('meena') and app_private.marketing_event(event_key)),
  array['cancelled', 'cancelled'], 'her queued marketing messages are cancelled');
select is((select count(*)::int from public.notification_logs l join public.notifications n on n.id = l.notification_id
           where n.customer_id = pg_temp.id('meena') and l.detail = 'the customer withdrew marketing consent'), 2,
  'and logged');
select is(
  (select source || ':' || granted from public.customer_consent_events
   where customer_id = pg_temp.id('meena') and purpose = 'marketing' order by recorded_at desc limit 1),
  'link:false', 'recorded as from the link');
select is((select marketing_consent_source from public.customers where id = pg_temp.id('meena')), 'link',
  'on the customer too');
select is((select changes ->> 'source' from audit.logs where action = 'customer.consent_changed'
           and entity_id = pg_temp.id('meena')::text), 'link', 'and audited');
select isnt((select used_at from public.customer_consent_links
             where token_hash = app_private.customer_secret_hash(pg_temp.token())), null,
  'the link was used');
select is(public.set_consent_preferences(pg_temp.id('t1'), pg_temp.token(), '{"email": false}') -> 'channels',
  '[{"channel": "email", "accepted": false}]', 'no emails at all');
select is(
  (select source || ':' || granted from public.customer_consent_events
   where customer_id = pg_temp.id('meena') and purpose = 'email'),
  'link:false', 'recorded too');
select is(public.set_consent_preferences(pg_temp.id('t1'), pg_temp.token(), '{"marketing": true, "email": true}')
            - 'business_name' - 'customer_name',
  '{"marketing": true, "channels": [{"channel": "email", "accepted": true}]}'::jsonb, 'and back');
update public.customer_consent_links set expires_at = now() - interval '1 second'
where customer_id = pg_temp.id('meena');
select throws_ok($$ select public.consent_preferences(pg_temp.id('t1'), pg_temp.token()) $$, 'P0002', null,
  'an expired link');
do $$ begin perform pg_temp.as_a(); end $$;
select throws_ok($$ select public.consent_preferences(pg_temp.id('t1'), 'x') $$, '42501', null,
  'for the site''s server only');
reset role;

-- ── Online booking ─────────────────────────────────────────────────────────
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('t1'), pg_temp.id('t1'), 'Staff');
insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at, source)
select gen_random_uuid(), pg_temp.id('t1'), b.id, pg_temp.id('kiran'), pg_temp.id('t1'),
       '2027-03-04 04:30+00', '2027-03-04 05:00+00', s
from public.tenant_branches b, unnest(array['online', 'staff']) s
where b.tenant_id = pg_temp.id('t1') and b.is_default;
select ok(public.record_booking_marketing_consent(pg_temp.id('t1'),
  (select id from public.appointments where customer_id = pg_temp.id('kiran') and source = 'online')),
  'a booking that ticked "send me offers"');
select is((select marketing_consent_source from public.customers where id = pg_temp.id('kiran')), 'booking',
  'is consent from the booking');
select ok(not public.record_booking_marketing_consent(pg_temp.id('t1'),
  (select id from public.appointments where customer_id = pg_temp.id('kiran') and source = 'online')),
  'once');
select throws_ok($$ select public.record_booking_marketing_consent(pg_temp.id('t1'),
  (select id from public.appointments where customer_id = pg_temp.id('kiran') and source = 'staff')) $$,
  'P0002', null, 'online bookings only');

-- ── A business's privacy notice ────────────────────────────────────────────
select is(public.site_privacy_notice(pg_temp.id('t1')) - 'address' - 'email' - 'phone',
  '{"legal_name": "One Legal", "display_name": "One", "sends_offers": false, "asks_feedback": false}'::jsonb,
  'what the notice says about the business');
insert into public.customer_reminder_settings (tenant_id, revisit_enabled) values (pg_temp.id('t1'), true);
select is(public.site_privacy_notice(pg_temp.id('t1')) -> 'sends_offers', 'true', 'and whether it sends offers');
update public.tenants set status = 'suspended' where id = pg_temp.id('t2');
select is(public.site_privacy_notice(pg_temp.id('t2')), null, 'active businesses only');

select * from finish();
rollback;
