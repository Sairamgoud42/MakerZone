-- Task 5.3: business profile and settings (migration 20261201130000_business_profile).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(30);

-- A owns T1 · B owns T2 · S is staff in T1
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000003201', 'a@example.com', now()),
  ('00000000-0000-0000-0000-000000003202', 'b@example.com', now()),
  ('00000000-0000-0000-0000-000000003203', 's@example.com', now());

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.login(uuid) to authenticated;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003201'); end $$;
insert into ids values ('t1', public.provision_tenant('bp-one', 'One Pvt Ltd', 'One', 'salon'));
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003202'); end $$;
insert into ids values ('t2', public.provision_tenant('bp-two', 'Two', 'Two', 'clinic'));
reset role;

insert into public.tenant_users (id, tenant_id, user_id, all_branches, joined_at)
select '00000000-0000-0000-0000-00000000d203'::uuid, id, '00000000-0000-0000-0000-000000003203'::uuid, true, now()
from ids where name = 't1';
insert into public.user_roles (tenant_id, tenant_user_id, role_id)
select r.tenant_id, '00000000-0000-0000-0000-00000000d203'::uuid, r.id
from public.roles r where r.tenant_id = (select id from ids where name = 't1') and r.key = 'staff';

select function_privs_are('public', 'update_tenant_profile', array['uuid', 'jsonb'], 'anon', array[]::text[],
  'anon cannot change a business profile');

-- ── update_tenant_profile ──────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003201'); end $$;
select lives_ok(
  $$ select public.update_tenant_profile((select id from ids where name = 't1'),
       '{"legal_name": " Glow Beauty Pvt Ltd ", "display_name": "Glow", "business_type": "spa",
         "pan": "abcde1234f", "email": " Hello@Glow.IN ", "phone": "+91 98765-43210",
         "address": {"line1": "12 MG Road", "city": "Bengaluru", "state": "Karnataka", "pincode": "560001"}}') $$,
  'the owner updates the profile');
select ok(
  (select legal_name = 'Glow Beauty Pvt Ltd' and display_name = 'Glow' and business_type = 'spa'
          and pan = 'ABCDE1234F' and email = 'hello@glow.in' and phone = '+919876543210'
          and address ->> 'city' = 'Bengaluru'
   from public.tenants where id = (select id from ids where name = 't1')),
  'values are trimmed and normalised');
select ok(
  (select slug::text = 'bp-one' from public.tenants where id = (select id from ids where name = 't1')),
  'the booking-page address is unchanged');
select lives_ok(
  $$ select public.update_tenant_profile((select id from ids where name = 't1'), '{"pan": "", "address": null}') $$,
  'optional fields can be cleared');
select ok(
  (select pan is null and address = '{}'::jsonb and email = 'hello@glow.in'
   from public.tenants where id = (select id from ids where name = 't1')),
  'cleared fields are empty; others kept');

select throws_ok(
  $$ select public.update_tenant_profile((select id from ids where name = 't1'), '{"slug": "taken"}') $$,
  '22023', null, 'the slug cannot be changed here');
select throws_ok(
  $$ select public.update_tenant_profile((select id from ids where name = 't1'), '{"pan": "12345"}') $$,
  '23514', null, 'PAN has the ABCDE1234F format');
select throws_ok(
  $$ select public.update_tenant_profile((select id from ids where name = 't1'), '{"email": "not-an-email"}') $$,
  '23514', null, 'the email must look like one');
select throws_ok(
  $$ select public.update_tenant_profile((select id from ids where name = 't1'), '{"phone": "call me"}') $$,
  '23514', null, 'the phone number is digits');
select throws_ok(
  $$ select public.update_tenant_profile((select id from ids where name = 't1'), '{"business_type": "bakery"}') $$,
  '23514', null, 'the business type is one of the supported ones');
select throws_ok(
  $$ select public.update_tenant_profile((select id from ids where name = 't1'), '{"legal_name": "  "}') $$,
  '23514', null, 'the legal name cannot be blank');
select throws_ok(
  $$ select public.update_tenant_profile((select id from ids where name = 't1'), '{"display_name": null}') $$,
  '23502', null, 'the display name cannot be removed');
select throws_ok(
  $$ select public.update_tenant_profile((select id from ids where name = 't1'), '{"address": {"street": "x"}}') $$,
  '23514', null, 'addresses have known fields only');
select throws_ok(
  $$ select public.update_tenant_profile((select id from ids where name = 't1'), '{"address": {"pincode": 560001}}') $$,
  '23514', null, 'address values are text');
select throws_ok(
  $$ update public.tenants set display_name = 'X' where id = (select id from ids where name = 't1') $$,
  '42501', null, 'the profile is not written directly');
select throws_ok(
  $$ select public.update_tenant_profile((select id from ids where name = 't2'), '{"display_name": "Mine"}') $$,
  '42501', null, 'another business''s profile cannot be changed');
reset role;

select ok(
  exists (select 1 from audit.logs
          where tenant_id = (select id from ids where name = 't1') and action = 'tenant.updated'
            and changes -> 'before' ->> 'display_name' = 'One'
            and changes -> 'after' ->> 'display_name' = 'Glow'),
  'profile changes are audited with before and after');

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003203'); end $$;
select throws_ok(
  $$ select public.update_tenant_profile((select id from ids where name = 't1'), '{"display_name": "Staff"}') $$,
  '42501', null, 'staff (no settings.update) cannot change the profile');
reset role;

-- ── update_tenant_settings (FR-BA-11) ──────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003201'); end $$;
select lives_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'),
       '{"locale": "en-GB", "date_format": "YYYY-MM-DD", "first_day_of_week": 0, "fy_start_month": 1,
         "invoice_settings": {"prefix": "GLW", "reset_yearly": true}}') $$,
  'the owner changes language, formats, financial year and invoice numbering');
select ok(
  (select locale = 'en-GB' and date_format = 'YYYY-MM-DD' and first_day_of_week = 0 and fy_start_month = 1
          and invoice_settings = '{"prefix": "GLW", "reset_yearly": true}'
   from public.tenant_settings where tenant_id = (select id from ids where name = 't1')),
  'the settings are stored');
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"invoice_settings": {"reset_yearly": "yes"}}') $$,
  '23514', null, 'reset_yearly is true or false');
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"invoice_settings": {"next_number": 9}}') $$,
  '22023', null, 'unknown invoice settings are still rejected');
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"date_format": "D/M/YY"}') $$,
  '23514', null, 'date formats are from the supported list');
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"locale": "english"}') $$,
  '23514', null, 'the language is a locale code');
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"fy_start_month": 13}') $$,
  '23514', null, 'the financial year starts in a real month');
select throws_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"first_day_of_week": 7}') $$,
  '23514', null, 'the week starts on a real day');
select lives_ok(
  $$ select public.update_tenant_settings((select id from ids where name = 't1'), '{"invoice_settings": {"reset_yearly": null}}') $$,
  'null removes the yearly reset');
select is(
  (select invoice_settings from public.tenant_settings where tenant_id = (select id from ids where name = 't1')),
  '{"prefix": "GLW"}'::jsonb, 'and keeps the prefix');
reset role;

-- ── A suspended business is read-only ──────────────────────────────────────
update public.tenants set status = 'suspended' where id = (select id from ids where name = 't1');
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000003201'); end $$;
select throws_ok(
  $$ select public.update_tenant_profile((select id from ids where name = 't1'), '{"display_name": "Back"}') $$,
  'MZ005', null, 'the profile of a suspended business cannot be changed');
reset role;

select * from finish();
rollback;
