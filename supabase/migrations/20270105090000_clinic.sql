-- Phase 11 · Task 11.4: the clinic pack (FR-CLN-01 to 04, §24.6
-- `consultation_types`, `clinic_patients`).
--
--   consultation_types       which services are consultations: a new visit, a
--                            follow-up or a procedure
--   clinic_patients          customers registered as patients: their number,
--                            blood group and emergency contact
--   clinic_patient_counters  the last patient number given out
--
-- Administrative data only (§26, D9): no diagnosis, notes on treatment or
-- prescriptions. Those belong to a separate Clinical Records module.
--
-- A consultation type is a service of the catalogue: its duration, fee, tax,
-- doctors and rooms are the service's, so it is booked and billed like any other.
--
-- A patient is a customer (name, phone, gender, date of birth and address are
-- the customer's), known by the customer's id. One registration each.
--
-- Visit history is worked out from appointments and bills, in the branches
-- where the caller may see each. Bills made for a patient say their number.
--
-- Permissions: clinic.patient.view / create / update / delete (business-wide,
-- as customers are); consultation types use core.service.view / update.
-- The audit log says which of a patient's details changed, not what they were.

-- ── Existing businesses get the new permission ─────────────────────────────
-- Roles are copied from the templates when a business is created; the
-- catalogue sync before this one only changed the templates.
insert into public.role_permissions (tenant_id, role_id, permission_key, scope)
select r.tenant_id, r.id, t.permission_key, t.scope
from public.roles r
join platform.role_template_permissions t on t.role_template_key = r.template_key
where r.is_system and t.permission_key like 'clinic.patient.%'
on conflict do nothing;

-- ── public.consultation_types ──────────────────────────────────────────────
create table public.consultation_types (
  tenant_id   uuid not null references public.tenants (id) on delete restrict,
  service_id  uuid not null,
  -- new · follow_up · procedure
  kind        text not null,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete set null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users (id) on delete set null,

  constraint consultation_types_pkey primary key (tenant_id, service_id),
  constraint consultation_types_service_fkey foreign key (tenant_id, service_id)
    references public.services (tenant_id, id) on delete restrict,
  constraint consultation_types_kind_check check (kind in ('new', 'follow_up', 'procedure'))
);

create trigger set_updated_at before update on public.consultation_types
  for each row execute function app_private.set_updated_at();

comment on table public.consultation_types is
  'Services that are consultations: new visit, follow-up or procedure (FR-CLN-01). Written only by set_consultation_type.';

-- ── public.clinic_patients ─────────────────────────────────────────────────
create table public.clinic_patients (
  tenant_id                  uuid not null references public.tenants (id) on delete restrict,
  customer_id                uuid not null,
  patient_number             text not null,
  blood_group                text,
  emergency_contact_name     text,
  emergency_contact_phone    text,
  -- "Mother", "Husband", …
  emergency_contact_relation text,
  created_at                 timestamptz not null default now(),
  created_by                 uuid references auth.users (id) on delete set null,
  updated_at                 timestamptz not null default now(),
  updated_by                 uuid references auth.users (id) on delete set null,

  constraint clinic_patients_pkey primary key (tenant_id, customer_id),
  constraint clinic_patients_customer_fkey foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete restrict,
  constraint clinic_patients_number_format check (patient_number ~ '^[A-Za-z0-9/_-]{1,20}$'),
  constraint clinic_patients_blood_group_check check (
    blood_group in ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')
  ),
  constraint clinic_patients_contact_name_length check (char_length(emergency_contact_name) <= 200),
  constraint clinic_patients_contact_phone_format check (emergency_contact_phone ~ '^\+[1-9][0-9]{6,14}$'),
  constraint clinic_patients_contact_relation_length check (char_length(emergency_contact_relation) <= 40)
);

-- "p-00012" and "P-00012" are the same number.
create unique index clinic_patients_number_key on public.clinic_patients (tenant_id, upper(patient_number));
create index clinic_patients_recent_idx on public.clinic_patients (tenant_id, created_at desc);

create trigger set_updated_at before update on public.clinic_patients
  for each row execute function app_private.set_updated_at();

comment on table public.clinic_patients is
  'Customers registered as patients (FR-CLN-02). Administrative data only, nothing medical. Written only by its RPCs.';

-- ── public.clinic_patient_counters ─────────────────────────────────────────
create table public.clinic_patient_counters (
  tenant_id   uuid primary key references public.tenants (id) on delete restrict,
  last_number bigint not null,

  constraint clinic_patient_counters_positive check (last_number > 0)
);

comment on table public.clinic_patient_counters is
  'The last patient number given out, so one is never used twice. Internal: no access through the API.';

-- ── Access ─────────────────────────────────────────────────────────────────
alter table public.consultation_types enable row level security;
alter table public.clinic_patients enable row level security;
alter table public.clinic_patient_counters enable row level security;

revoke all on public.consultation_types, public.clinic_patients, public.clinic_patient_counters
  from anon, authenticated;
grant select on public.consultation_types, public.clinic_patients to authenticated;
grant select, insert, update, delete
  on public.consultation_types, public.clinic_patients, public.clinic_patient_counters to service_role;

create policy consultation_types_select_permitted on public.consultation_types
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('core.service.view')));
create policy clinic_patients_select_permitted on public.clinic_patients
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('clinic.patient.view')));

-- ── Helpers ────────────────────────────────────────────────────────────────
-- Whether the business has the Clinic module, on.
create or replace function app_private.has_clinic_module(p_tenant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.tenant_entitlements te
                 where te.tenant_id = p_tenant_id and te.module_key = 'clinic'
                   and (te.valid_until is null or te.valid_until > now()))
     and exists (select 1 from public.tenant_modules tm
                 where tm.tenant_id = p_tenant_id and tm.module_key = 'clinic' and tm.is_enabled)
$$;

revoke all on function app_private.has_clinic_module(uuid) from public;

create or replace function app_private.require_clinic_module(p_tenant_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.has_clinic_module(p_tenant_id) then
    raise exception 'this needs the Clinic Management module' using errcode = '22023';
  end if;
end;
$$;

revoke all on function app_private.require_clinic_module(uuid) from public;

-- The next patient number: P-00001, P-00002, … skipping any typed in by hand.
-- One at a time per business (the counter's row is locked until commit).
create or replace function app_private.next_patient_number(p_tenant_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last   bigint;
  v_number text;
begin
  loop
    insert into public.clinic_patient_counters as c (tenant_id, last_number) values (p_tenant_id, 1)
    on conflict (tenant_id) do update set last_number = c.last_number + 1
    returning c.last_number into v_last;
    v_number := 'P-' || lpad(v_last::text, greatest(5, char_length(v_last::text)), '0');
    exit when not exists (select 1 from public.clinic_patients
                          where tenant_id = p_tenant_id and upper(patient_number) = v_number);
  end loop;
  return v_number;
end;
$$;

revoke all on function app_private.next_patient_number(uuid) from public;

-- Applies a patient's details from json onto a row (keys present only; null
-- or blank clears) and checks them: 22023 with a readable message.
create or replace function app_private.apply_patient_fields(p_row public.clinic_patients, p_fields jsonb)
returns public.clinic_patients
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_row public.clinic_patients := p_row;
  v_key text;
begin
  foreach v_key in array array['patient_number', 'blood_group', 'emergency_contact_name', 'emergency_contact_phone',
                               'emergency_contact_relation'] loop
    if p_fields ? v_key and jsonb_typeof(p_fields -> v_key) not in ('string', 'null') then
      raise exception '%: expected text', v_key using errcode = '22023';
    end if;
  end loop;
  if p_fields ? 'patient_number' then
    v_row.patient_number := nullif(btrim(p_fields ->> 'patient_number'), '');
  end if;
  if p_fields ? 'blood_group' then
    v_row.blood_group := nullif(btrim(p_fields ->> 'blood_group'), '');
  end if;
  if p_fields ? 'emergency_contact_name' then
    v_row.emergency_contact_name := nullif(btrim(p_fields ->> 'emergency_contact_name'), '');
  end if;
  if p_fields ? 'emergency_contact_phone' then
    v_row.emergency_contact_phone := nullif(btrim(p_fields ->> 'emergency_contact_phone'), '');
  end if;
  if p_fields ? 'emergency_contact_relation' then
    v_row.emergency_contact_relation := nullif(btrim(p_fields ->> 'emergency_contact_relation'), '');
  end if;

  if v_row.patient_number !~ '^[A-Za-z0-9/_-]{1,20}$' then
    raise exception 'patient_number: use up to 20 letters, digits, /, _ or -' using errcode = '22023';
  end if;
  if v_row.blood_group <> all (array['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']) then
    raise exception 'blood_group: choose a blood group from the list' using errcode = '22023';
  end if;
  if char_length(v_row.emergency_contact_name) > 200 then
    raise exception 'emergency_contact_name: use up to 200 characters' using errcode = '22023';
  end if;
  if v_row.emergency_contact_phone !~ '^\+[1-9][0-9]{6,14}$' then
    raise exception 'emergency_contact_phone: enter a valid phone number' using errcode = '22023';
  end if;
  if char_length(v_row.emergency_contact_relation) > 40 then
    raise exception 'emergency_contact_relation: use up to 40 characters' using errcode = '22023';
  end if;
  return v_row;
end;
$$;

revoke all on function app_private.apply_patient_fields(public.clinic_patients, jsonb) from public;

-- ── set_consultation_type ──────────────────────────────────────────────────
-- Says what kind of consultation a service is; p_kind null: not one.
create or replace function public.set_consultation_type(p_tenant_id uuid, p_service_id uuid, p_kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_before text;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'core.service.update');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.require_clinic_module(p_tenant_id);
  if p_kind <> all (array['new', 'follow_up', 'procedure']) then
    raise exception 'kind: choose new, follow_up or procedure' using errcode = '22023';
  end if;
  -- Locked, so two changes at once are recorded one after the other.
  perform 1 from public.services
  where tenant_id = p_tenant_id and id = p_service_id and deleted_at is null
  for update;
  if not found then
    raise exception 'service not found' using errcode = 'P0002';
  end if;
  select kind into v_before from public.consultation_types
  where tenant_id = p_tenant_id and service_id = p_service_id;
  if v_before is not distinct from p_kind then
    return;
  end if;

  if p_kind is null then
    delete from public.consultation_types where tenant_id = p_tenant_id and service_id = p_service_id;
  else
    insert into public.consultation_types (tenant_id, service_id, kind, created_by, updated_by)
    values (p_tenant_id, p_service_id, p_kind, v_user, v_user)
    on conflict (tenant_id, service_id) do update set kind = excluded.kind, updated_by = excluded.updated_by;
  end if;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'consultation_type.changed', 'service',
    p_service_id::text, jsonb_build_object('before', v_before, 'after', p_kind));
end;
$$;

-- ── register_patient ───────────────────────────────────────────────────────
-- p_data: customer_id (someone already a customer) or customer (a new one:
-- create_customer's fields, with its permission, plan limit and duplicate
-- check), patient_number? (blank: the next one), blood_group?,
-- emergency_contact_name?, _phone?, _relation?. Returns the customer's id.
create or replace function public.register_patient(p_tenant_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_new      boolean := coalesce(jsonb_typeof(p_data -> 'customer'), 'null') <> 'null';
  v_customer uuid;
  v_row      public.clinic_patients;
begin
  perform app_private.require_permission(p_tenant_id, 'clinic.patient.create');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.require_clinic_module(p_tenant_id);
  perform app_private.reject_unknown_keys(p_data, array[
    'customer_id', 'customer', 'patient_number', 'blood_group', 'emergency_contact_name',
    'emergency_contact_phone', 'emergency_contact_relation']);
  v_customer := app_private.json_uuid(p_data -> 'customer_id');
  if v_new = (v_customer is not null) then
    raise exception 'customer_id: choose a customer, or give a new one''s details' using errcode = '22023';
  end if;
  v_row := app_private.apply_patient_fields(v_row, p_data);

  if v_new then
    v_customer := public.create_customer(p_tenant_id, p_data -> 'customer');
  else
    perform app_private.visible_customer(p_tenant_id, v_customer);
  end if;

  insert into public.clinic_patients (tenant_id, customer_id, patient_number, blood_group, emergency_contact_name,
                                      emergency_contact_phone, emergency_contact_relation, created_by, updated_by)
  values (p_tenant_id, v_customer, coalesce(v_row.patient_number, app_private.next_patient_number(p_tenant_id)),
          v_row.blood_group, v_row.emergency_contact_name, v_row.emergency_contact_phone,
          v_row.emergency_contact_relation, v_user, v_user)
  returning * into v_row;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'patient.registered', 'patient', v_customer::text,
    jsonb_build_object('patient_number', v_row.patient_number));
  return v_customer;
end;
$$;

-- ── update_patient ─────────────────────────────────────────────────────────
-- p_changes: register_patient's fields except the customer. Absent keys are
-- kept; null or blank clears one (a patient always has a number).
create or replace function public.update_patient(p_tenant_id uuid, p_customer_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_before  public.clinic_patients;
  v_after   public.clinic_patients;
  v_changed jsonb;
begin
  perform app_private.require_permission(p_tenant_id, 'clinic.patient.update');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.require_clinic_module(p_tenant_id);
  perform app_private.reject_unknown_keys(p_changes, array[
    'patient_number', 'blood_group', 'emergency_contact_name', 'emergency_contact_phone',
    'emergency_contact_relation']);
  perform app_private.visible_customer(p_tenant_id, p_customer_id);
  select * into v_before from public.clinic_patients
  where tenant_id = p_tenant_id and customer_id = p_customer_id
  for update;
  if not found then
    raise exception 'patient not found' using errcode = 'P0002';
  end if;
  v_after := app_private.apply_patient_fields(v_before, p_changes);
  if v_after.patient_number is null then
    raise exception 'patient_number: a patient needs a number' using errcode = '22023';
  end if;
  select jsonb_agg(a.key order by a.key) into v_changed
  from jsonb_each(to_jsonb(v_after)) a
  where a.value is distinct from to_jsonb(v_before) -> a.key;
  if v_changed is null then
    return;
  end if;

  update public.clinic_patients
  set patient_number = v_after.patient_number, blood_group = v_after.blood_group,
      emergency_contact_name = v_after.emergency_contact_name,
      emergency_contact_phone = v_after.emergency_contact_phone,
      emergency_contact_relation = v_after.emergency_contact_relation, updated_by = v_user
  where tenant_id = p_tenant_id and customer_id = p_customer_id;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'patient.updated', 'patient', p_customer_id::text,
    jsonb_build_object('patient_number', v_after.patient_number, 'changed', v_changed));
end;
$$;

-- ── delete_patient ─────────────────────────────────────────────────────────
-- Undoes a registration made by mistake: the details go for good, the
-- customer, their appointments and bills stay. The number isn't given out again.
create or replace function public.delete_patient(p_tenant_id uuid, p_customer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_number text;
begin
  perform app_private.require_permission(p_tenant_id, 'clinic.patient.delete');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.require_clinic_module(p_tenant_id);
  perform app_private.visible_customer(p_tenant_id, p_customer_id);
  delete from public.clinic_patients
  where tenant_id = p_tenant_id and customer_id = p_customer_id
  returning patient_number into v_number;
  if not found then
    raise exception 'patient not found' using errcode = 'P0002';
  end if;
  perform app_private.record_audit(p_tenant_id, 'user', (select auth.uid()), 'patient.removed', 'patient',
    p_customer_id::text, jsonb_build_object('patient_number', v_number));
end;
$$;

-- ── search_patients ────────────────────────────────────────────────────────
-- { items: [{ customer_id, patient_number, full_name, phone_e164, gender, dob,
--   registered_at, last_visit_at }], total }. p_query matches the number
-- (prefix; exact first), name (contains) and phone digits (3+, when it has no
-- letters). No query:
-- newest registration first. last_visit_at: the last completed appointment in
-- the branches where the caller may see them.
create or replace function public.search_patients(
  p_tenant_id uuid, p_query text default null, p_limit integer default 25, p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q      text := nullif(btrim(p_query), '');
  v_like   text := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');
  v_digits text := nullif(regexp_replace(v_q, '\D', '', 'g'), '');
  v_result jsonb;
begin
  perform app_private.require_permission(p_tenant_id, 'clinic.patient.view');
  -- With letters it's a name or a number (P-00001), not a phone.
  if char_length(v_digits) < 3 or v_q ~ '[[:alpha:]]' then
    v_digits := null;
  end if;

  with matches as (
    select p.customer_id, p.patient_number, p.created_at, c.full_name, c.phone_e164, c.gender, c.dob,
           coalesce(upper(p.patient_number) = upper(v_q), false) as exact
    from public.clinic_patients p
    join public.customers c on c.tenant_id = p.tenant_id and c.id = p.customer_id and c.deleted_at is null
    where p.tenant_id = p_tenant_id
      and (v_q is null
           or p.patient_number ilike v_like || '%'
           or c.full_name ilike '%' || v_like || '%'
           or c.phone_e164 like '%' || v_digits || '%')
  ),
  page as (
    select m.*, row_number() over (order by m.exact desc, case when v_q is null then m.created_at end desc nulls last,
                                            m.full_name, m.customer_id) as ord
    from matches m
    order by ord
    limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from matches),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'customer_id', g.customer_id, 'patient_number', g.patient_number, 'full_name', g.full_name,
        'phone_e164', g.phone_e164, 'gender', g.gender, 'dob', g.dob, 'registered_at', g.created_at,
        'last_visit_at', (
          select max(a.start_at) from public.appointments a
          where a.tenant_id = p_tenant_id and a.customer_id = g.customer_id and a.status = 'completed'
            and a.branch_id in (select app_private.branch_ids_with_permission('appointments.appointment.view')))
        ) order by g.ord)
      from page g), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

-- ── patient_visits ─────────────────────────────────────────────────────────
-- { items: [visit], next: { at, id } | null }, latest first; "next" is
-- p_before_at / p_before_id of the page before. A visit is
--   appointment  { kind, id, at, status, upcoming, branch_name, services:
--                [{ name, staff_name, consultation }], bill, sees_bills }
--   bill         one made without an appointment: { kind, id, at, branch_name,
--                services, bill }
-- where bill is { id, invoice_number, status, grand_total, amount_paid } or
-- null, and consultation is new, follow_up, procedure or null. Appointments
-- and bills are those of the branches where the caller may see each;
-- sees_bills says whether a missing bill means it wasn't billed.
create or replace function public.patient_visits(
  p_tenant_id uuid, p_customer_id uuid, p_before_at timestamptz default null, p_before_id uuid default null,
  p_limit integer default 20
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_items jsonb;
  v_count integer;
  v_last  jsonb;
begin
  perform app_private.require_permission(p_tenant_id, 'clinic.patient.view');
  perform app_private.visible_customer(p_tenant_id, p_customer_id);
  if not exists (select 1 from public.clinic_patients
                 where tenant_id = p_tenant_id and customer_id = p_customer_id) then
    raise exception 'patient not found' using errcode = 'P0002';
  end if;
  if (p_before_at is null) <> (p_before_id is null) then
    raise exception 'before: give both its time and id' using errcode = '22023';
  end if;

  with bills as (
    select i.id, i.issued_at, i.branch_id, i.status,
           case when i.source_type = 'appointment' then i.source_id end as appointment_id,
           jsonb_build_object('id', i.id, 'invoice_number', i.invoice_number, 'status', i.status,
                              'grand_total', i.grand_total, 'amount_paid', i.amount_paid) as bill
    from public.invoices i
    where i.tenant_id = p_tenant_id and i.customer_id = p_customer_id
      and i.branch_id in (select app_private.branch_ids_with_permission('core.invoice.view'))
  ),
  visits as (
    select a.start_at as at, a.id,
           jsonb_build_object(
             'kind', 'appointment', 'id', a.id, 'at', a.start_at, 'status', a.status,
             'upcoming', a.status in ('booked', 'confirmed') and a.start_at > now(),
             'branch_name', b.name,
             'services', coalesce((
               select jsonb_agg(jsonb_build_object('name', s.name, 'staff_name', st.display_name,
                                                   'consultation', ct.kind) order by l.position)
               from public.appointment_services l
               join public.services s on s.tenant_id = l.tenant_id and s.id = l.service_id
               left join public.staff st on st.tenant_id = l.tenant_id and st.id = l.staff_id
               left join public.consultation_types ct on ct.tenant_id = l.tenant_id and ct.service_id = l.service_id
               where l.tenant_id = a.tenant_id and l.appointment_id = a.id), '[]'::jsonb),
             'bill', (select x.bill from bills x where x.appointment_id = a.id and x.status <> 'cancelled'),
             'sees_bills', a.branch_id in (select app_private.branch_ids_with_permission('core.invoice.view'))
           ) as item
    from public.appointments a
    join public.tenant_branches b on b.tenant_id = a.tenant_id and b.id = a.branch_id
    where a.tenant_id = p_tenant_id and a.customer_id = p_customer_id
      and a.branch_id in (select app_private.branch_ids_with_permission('appointments.appointment.view'))
    union all
    select x.issued_at, x.id,
           jsonb_build_object(
             'kind', 'bill', 'id', x.id, 'at', x.issued_at, 'branch_name', b.name,
             'services', coalesce((
               select jsonb_agg(jsonb_build_object('name', l.description, 'staff_name', st.display_name,
                                                   'consultation', ct.kind) order by l.position)
               from public.invoice_items l
               left join public.staff st on st.tenant_id = l.tenant_id and st.id = l.staff_id
               left join public.consultation_types ct
                 on l.item_type = 'service' and ct.tenant_id = l.tenant_id and ct.service_id = l.item_id
               where l.tenant_id = p_tenant_id and l.invoice_id = x.id), '[]'::jsonb),
             'bill', x.bill)
    from bills x
    join public.tenant_branches b on b.tenant_id = p_tenant_id and b.id = x.branch_id
    where x.appointment_id is null
  ),
  numbered as (
    select v.*, row_number() over (order by v.at desc, v.id desc) as n
    from visits v
    where p_before_at is null or (v.at, v.id) < (p_before_at, p_before_id)
    order by n
    limit v_limit + 1
  )
  select coalesce(jsonb_agg(n.item order by n.n) filter (where n.n <= v_limit), '[]'::jsonb),
         count(*)::integer,
         (select jsonb_build_object('at', x.at, 'id', x.id) from numbered x where x.n = v_limit)
  into v_items, v_count, v_last
  from numbered n;

  return jsonb_build_object('items', v_items, 'next', case when v_count > v_limit then v_last end);
end;
$$;

-- ── Bills say the patient's number ─────────────────────────────────────────
alter table public.invoices
  add column patient_number text,
  add constraint invoices_patient_number_length check (char_length(patient_number) <= 20);

comment on column public.invoices.patient_number is
  'The buyer''s patient number when it was billed (Clinic module), printed on it.';

create or replace function app_private.set_invoice_patient_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.customer_id is not null and app_private.has_clinic_module(new.tenant_id) then
    select patient_number into new.patient_number from public.clinic_patients
    where tenant_id = new.tenant_id and customer_id = new.customer_id;
  end if;
  return new;
end;
$$;

revoke all on function app_private.set_invoice_patient_number() from public;

create trigger patient_number before insert on public.invoices
  for each row execute function app_private.set_invoice_patient_number();

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.set_consultation_type(uuid, uuid, text) from public, anon;
revoke all on function public.register_patient(uuid, jsonb) from public, anon;
revoke all on function public.update_patient(uuid, uuid, jsonb) from public, anon;
revoke all on function public.delete_patient(uuid, uuid) from public, anon;
revoke all on function public.search_patients(uuid, text, integer, integer) from public, anon;
revoke all on function public.patient_visits(uuid, uuid, timestamptz, uuid, integer) from public, anon;
grant execute on function public.set_consultation_type(uuid, uuid, text) to authenticated;
grant execute on function public.register_patient(uuid, jsonb) to authenticated;
grant execute on function public.update_patient(uuid, uuid, jsonb) to authenticated;
grant execute on function public.delete_patient(uuid, uuid) to authenticated;
grant execute on function public.search_patients(uuid, text, integer, integer) to authenticated;
grant execute on function public.patient_visits(uuid, uuid, timestamptz, uuid, integer) to authenticated;
