-- Task 11.4: the clinic pack (migration 20270105090000_clinic).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(56);

-- A owns T1 (Main, North; Professional plan, so Clinic) · S is staff at Main ·
-- X is an accountant · B owns T2 (Starter plan: no Clinic).
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000008601', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000008602', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000008603', 's@example.com', now()),
  ('00000000-0000-0000-0000-000000008604', 'x@example.com', now());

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

-- Registers a patient of T1 and keeps the customer's id under p_name.
create function pg_temp.register(p_name text, p_data jsonb) returns void language plpgsql as $$
begin
  insert into ids values (p_name, public.register_patient(pg_temp.id('t1'), p_data));
end;
$$;
grant execute on function pg_temp.register(text, jsonb) to authenticated;
create function pg_temp.number(p_name text) returns text language sql stable as $$
  select patient_number from public.clinic_patients where customer_id = pg_temp.id(p_name)
$$;
grant execute on function pg_temp.number(text) to authenticated;
-- The names a search finds, in order.
create function pg_temp.found(p_query text) returns text[] language sql stable as $$
  select array(select i ->> 'full_name' from jsonb_array_elements(
    public.search_patients(pg_temp.id('t1'), p_query) -> 'items') i)
$$;
grant execute on function pg_temp.found(text) to authenticated;
create function pg_temp.visits(p_name text) returns jsonb language sql stable as $$
  select public.patient_visits(pg_temp.id('t1'), pg_temp.id(p_name)) -> 'items'
$$;
grant execute on function pg_temp.visits(text) to authenticated;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008601'); end $$;
insert into ids values ('t1', public.provision_tenant('clin-one', 'One', 'One', 'clinic', p_plan_key => 'professional'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008602'); end $$;
insert into ids values ('t2', public.provision_tenant('clin-two', 'Two', 'Two', 'clinic'));
reset role;

insert into ids select 'main', id from public.tenant_branches where tenant_id = pg_temp.id('t1') and is_default;
insert into ids values ('north', gen_random_uuid()), ('new', gen_random_uuid()), ('review', gen_random_uuid()),
                       ('rao', gen_random_uuid()), ('old', gen_random_uuid()), ('gone', gen_random_uuid()),
                       ('a1', gen_random_uuid()), ('a2', gen_random_uuid()), ('a3', gen_random_uuid());
insert into public.tenant_branches (id, tenant_id, name, code) values (pg_temp.id('north'), pg_temp.id('t1'), 'North', 'NORTH');
insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at) values
  ('00000000-0000-0000-0000-00000000f863', pg_temp.id('t1'), '00000000-0000-0000-0000-000000008603', false, now()),
  ('00000000-0000-0000-0000-00000000f864', pg_temp.id('t1'), '00000000-0000-0000-0000-000000008604', true, now());
insert into public.tenant_user_branches (tenant_id, tenant_user_id, branch_id) values
  (pg_temp.id('t1'), '00000000-0000-0000-0000-00000000f863', pg_temp.id('main'));
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, m.id, r.id
from public.roles r
join (values ('staff', '00000000-0000-0000-0000-00000000f863'::uuid),
             ('accountant', '00000000-0000-0000-0000-00000000f864')) m (key, id) on m.key = r.key
where r.tenant_id = pg_temp.id('t1');

insert into public.services (id, tenant_id, name, duration_min, price) values
  (pg_temp.id('new'), pg_temp.id('t1'), 'Consultation', 20, 600),
  (pg_temp.id('review'), pg_temp.id('t1'), 'Review', 10, 300);
insert into public.staff (id, tenant_id, display_name) values (pg_temp.id('rao'), pg_temp.id('t1'), 'Dr Rao');
insert into public.customers (id, tenant_id, full_name, phone_e164) values
  (pg_temp.id('old'), pg_temp.id('t1'), 'Old Customer', '+919800000001'),
  (pg_temp.id('gone'), pg_temp.id('t1'), 'Gone Person', null);
update public.customers set deleted_at = now() where id = pg_temp.id('gone');

-- ── Permissions ────────────────────────────────────────────────────────────
select results_eq(
  $$select r.key, string_agg(split_part(rp.permission_key, '.', 3), ',' order by rp.permission_key)
    from public.roles r join public.role_permissions rp on rp.tenant_id = r.tenant_id and rp.role_id = r.id
    where r.tenant_id = pg_temp.id('t1') and rp.permission_key like 'clinic.%' group by r.key order by r.key$$,
  $$values ('branch_manager', 'create,update,view'), ('business_admin', 'create,delete,update,view'),
           ('owner', 'create,delete,update,view'), ('staff', 'create,update,view')$$,
  'who may see and change patients');
select ok(not has_table_privilege('authenticated', 'public.clinic_patient_counters', 'select'),
  'the counter is not readable through the API');
select ok(not has_table_privilege('authenticated', 'public.clinic_patients', 'insert, update, delete'),
  'patients are only written by the functions');

-- ── Consultation types ─────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008601'); end $$;
select lives_ok($$select public.set_consultation_type(pg_temp.id('t1'), pg_temp.id('new'), 'follow_up')$$, 'marks a service');
select lives_ok($$select public.set_consultation_type(pg_temp.id('t1'), pg_temp.id('new'), 'new')$$, 'changes its kind');
select lives_ok($$select public.set_consultation_type(pg_temp.id('t1'), pg_temp.id('new'), 'new')$$, 'the same again is fine');
select lives_ok($$select public.set_consultation_type(pg_temp.id('t1'), pg_temp.id('review'), 'follow_up')$$, 'marks another');
select results_eq($$select kind from public.consultation_types order by kind$$, $$values ('follow_up'), ('new')$$, 'both are kept');
select throws_ok($$select public.set_consultation_type(pg_temp.id('t1'), pg_temp.id('new'), 'surgery')$$, '22023',
  'kind: choose new, follow_up or procedure', 'an unknown kind is refused');
select throws_ok($$select public.set_consultation_type(pg_temp.id('t1'), gen_random_uuid(), 'new')$$, 'P0002',
  'service not found', 'so is an unknown service');
reset role;
select is((select count(*)::int from audit.logs where tenant_id = pg_temp.id('t1')
           and action = 'consultation_type.changed'), 3, 'each change is audited, once');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008603'); end $$;
select throws_ok($$select public.set_consultation_type(pg_temp.id('t1'), pg_temp.id('new'), 'new')$$, '42501', null,
  'staff cannot change them');
select is((select count(*)::int from public.consultation_types), 2, 'but see them');

-- ── Registering ────────────────────────────────────────────────────────────
select lives_ok($$select pg_temp.register('meera', '{"customer": {"full_name": "Meera Iyer", "phone_e164": "+919812345678",
  "gender": "female", "dob": "1990-05-01"}, "blood_group": "O+", "emergency_contact_name": " Ravi ",
  "emergency_contact_phone": "+919800000009", "emergency_contact_relation": "Husband"}')$$, 'staff register a new person');
select is(pg_temp.number('meera'), 'P-00001', 'with the first number');
select is((select emergency_contact_name from public.clinic_patients where customer_id = pg_temp.id('meera')), 'Ravi',
  'and their contact, trimmed');
select is((select full_name from public.customers where id = pg_temp.id('meera')), 'Meera Iyer', 'they are a customer too');
select throws_ok($$select pg_temp.register('x', '{"customer": {"full_name": "M", "phone_e164": "+919812345678"}}')$$,
  'MZ017', null, 'someone with the same phone is refused');
delete from ids where name = 'x';
select lives_ok($$select pg_temp.register('kid', '{"customer": {"full_name": "Anu Iyer"}, "patient_number": "p-00002"}')$$,
  'a number can be typed in');
select lives_ok($$select public.register_patient(pg_temp.id('t1'),
  jsonb_build_object('customer_id', pg_temp.id('old'), 'patient_number', ' '))$$, 'a customer becomes a patient');
select is(pg_temp.number('old'), 'P-00003', 'the next number skips the one typed in');
select throws_ok($$select public.register_patient(pg_temp.id('t1'), jsonb_build_object('customer_id', pg_temp.id('old')))$$,
  '23505', null, 'nobody is registered twice');
select throws_ok($$select pg_temp.register('x', '{"customer": {"full_name": "Dup"}, "patient_number": "P-00001"}')$$,
  '23505', null, 'a number is used once');
select throws_ok($$select public.register_patient(pg_temp.id('t1'), '{}')$$, '22023',
  'customer_id: choose a customer, or give a new one''s details', 'someone has to be given');
select throws_ok($$select public.register_patient(pg_temp.id('t1'),
  jsonb_build_object('customer_id', pg_temp.id('old'), 'customer', '{"full_name": "Both"}'::jsonb))$$, '22023', null, 'and only one');
select throws_ok($$select public.register_patient(pg_temp.id('t1'), jsonb_build_object('customer_id', pg_temp.id('gone')))$$,
  'P0002', null, 'not a deleted customer');
select throws_ok($$select public.register_patient(pg_temp.id('t1'), '{"customer": {"full_name": "D"}, "diagnosis": "flu"}')$$,
  '22023', null, 'there is no place for anything medical');
select throws_ok($$select public.register_patient(pg_temp.id('t1'), '{"customer": {"full_name": "D"}, "blood_group": "Z"}')$$,
  '22023', 'blood_group: choose a blood group from the list', 'the blood group is checked');
select is((select count(*)::int from public.customers where full_name in ('Dup', 'D', 'Both')), 0,
  'a refused registration leaves no customer behind');

-- ── Changing and removing ──────────────────────────────────────────────────
select lives_ok($$select public.update_patient(pg_temp.id('t1'), pg_temp.id('meera'),
  '{"blood_group": null, "emergency_contact_relation": "Brother"}')$$, 'staff change details');
select results_eq($$select blood_group, emergency_contact_relation, patient_number from public.clinic_patients
  where customer_id = pg_temp.id('meera')$$, $$values (null::text, 'Brother', 'P-00001')$$, 'only those given');
select throws_ok($$select public.update_patient(pg_temp.id('t1'), pg_temp.id('meera'), '{"patient_number": ""}')$$,
  '22023', 'patient_number: a patient needs a number', 'the number cannot be cleared');
select throws_ok($$select public.delete_patient(pg_temp.id('t1'), pg_temp.id('old'))$$, '42501', null, 'staff cannot remove one');
reset role;
select is((select payload from (select to_jsonb(l) as payload from audit.logs l
           where l.tenant_id = pg_temp.id('t1') and l.action = 'patient.updated') x)::text ~ 'Brother|O\+', false,
  'the audit log does not repeat what the details were');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008601'); end $$;
select lives_ok($$select public.delete_patient(pg_temp.id('t1'), pg_temp.id('old'))$$, 'the owner removes one');
select is((select count(*)::int from public.customers where id = pg_temp.id('old')), 1, 'the customer stays');
select lives_ok($$select public.register_patient(pg_temp.id('t1'), jsonb_build_object('customer_id', pg_temp.id('old')))$$,
  'and can be registered again');
select is(pg_temp.number('old'), 'P-00004', 'with a number never used before');

-- ── Search ─────────────────────────────────────────────────────────────────
select is(pg_temp.found('iyer'), array['Anu Iyer', 'Meera Iyer'], 'finds by name');
select is(pg_temp.found('p-00001'), array['Meera Iyer'], 'by number, whatever the case');
select is(pg_temp.found('98123 45'), array['Meera Iyer'], 'by phone');
select is(pg_temp.found('100%'), '{}'::text[], 'symbols are not wildcards');
select is((public.search_patients(pg_temp.id('t1'), null, 1, 0) ->> 'total')::int, 3, 'counts everyone, whatever the page');

-- ── Visits ─────────────────────────────────────────────────────────────────
reset role;
insert into public.appointments (id, tenant_id, branch_id, customer_id, primary_staff_id, start_at, end_at, status) values
  (pg_temp.id('a1'), pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('meera'), pg_temp.id('rao'), now() - interval '9 days', now() - interval '9 days' + interval '20 min', 'completed'),
  (pg_temp.id('a2'), pg_temp.id('t1'), pg_temp.id('north'), pg_temp.id('meera'), pg_temp.id('rao'), now() - interval '5 days', now() - interval '5 days' + interval '10 min', 'completed'),
  (pg_temp.id('a3'), pg_temp.id('t1'), pg_temp.id('main'), pg_temp.id('meera'), pg_temp.id('rao'), now() + interval '5 days', now() + interval '5 days' + interval '10 min', 'booked');
insert into public.appointment_services (tenant_id, appointment_id, position, service_id, staff_id, start_at, end_at, price)
select pg_temp.id('t1'), a.id, 1, case when a.id = pg_temp.id('a1') then pg_temp.id('new') else pg_temp.id('review') end,
       pg_temp.id('rao'), a.start_at, a.end_at, 300
from public.appointments a where a.tenant_id = pg_temp.id('t1');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008601'); end $$;
insert into ids values ('bill', (public.create_invoice(pg_temp.id('t1'), jsonb_build_object('branch_id', pg_temp.id('main'),
  'customer_id', pg_temp.id('meera'), 'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('new')))))));
insert into ids values ('walkin', (public.create_invoice(pg_temp.id('t1'), jsonb_build_object('branch_id', pg_temp.id('main'),
  'customer_id', pg_temp.id('meera'), 'lines', jsonb_build_array(jsonb_build_object('service_id', pg_temp.id('review')))))));
reset role;
update public.invoices set source_type = 'appointment', source_id = pg_temp.id('a1') where id = pg_temp.id('bill');
select is((select patient_number from public.invoices where id = pg_temp.id('bill')), 'P-00001', 'a bill says the patient''s number');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008601'); end $$;
select is((select array_agg(v ->> 'id') from jsonb_array_elements(pg_temp.visits('meera')) v),
  array[pg_temp.id('a3')::text, pg_temp.id('walkin')::text, pg_temp.id('a2')::text, pg_temp.id('a1')::text],
  'visits are appointments and other bills, latest first; a visit''s own bill is not another one');
select is(pg_temp.visits('meera') -> 0 -> 'upcoming', 'true', 'the next one is upcoming');
select is(pg_temp.visits('meera') -> 3 -> 'services' -> 0,
  '{"name": "Consultation", "staff_name": "Dr Rao", "consultation": "new"}'::jsonb, 'with who and what kind');
select is((pg_temp.visits('meera') -> 3 -> 'bill' ->> 'grand_total')::numeric, 600.00, 'and its bill');
select is(pg_temp.visits('meera') -> 2 -> 'bill', 'null'::jsonb, 'null when it has none');
select is(jsonb_array_length(public.patient_visits(pg_temp.id('t1'), pg_temp.id('meera'),
  (public.patient_visits(pg_temp.id('t1'), pg_temp.id('meera'), null, null, 2) #>> '{next,at}')::timestamptz,
  (public.patient_visits(pg_temp.id('t1'), pg_temp.id('meera'), null, null, 2) #>> '{next,id}')::uuid, 2) -> 'items'), 2,
  'the next page goes on from the one before');
select throws_ok($$select public.patient_visits(pg_temp.id('t1'), gen_random_uuid())$$, 'P0002', null, 'of a patient only');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008603'); end $$;
select is(jsonb_array_length(pg_temp.visits('meera')), 3, 'staff do not see another branch''s visits');

-- ── Others ─────────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008604'); end $$;
select is((select count(*)::int from public.clinic_patients), 0, 'an accountant sees no patients');
select throws_ok($$select public.search_patients(pg_temp.id('t1'))$$, '42501', null, 'nor searches them');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000008602'); end $$;
select throws_ok($$select public.register_patient(pg_temp.id('t2'), '{"customer": {"full_name": "Z"}}')$$, '22023',
  'this needs the Clinic Management module', 'the module is needed');
select throws_ok($$select public.patient_visits(pg_temp.id('t1'), pg_temp.id('meera'))$$, '42501', null,
  'another business sees nothing');

select * from finish();
rollback;
