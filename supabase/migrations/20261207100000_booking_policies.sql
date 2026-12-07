-- Task 7.4: booking policies (FR-APT-12, §24.4 `booking_policies`).
--
--   One policy for the business (branch_id null) and optionally one per branch,
--   which replaces it there. Versioned: a change adds a new version and marks
--   the old one superseded, never edits it, so an appointment (7.6) can keep
--   the rules it was booked under. A branch without its own follows the
--   business; a business without one follows the built-in defaults
--   (app_private.default_booking_policy).
--
--   Fields: min_advance_min / max_advance_days (how far ahead customers can
--   book online), cancel_cutoff_hours / reschedule_cutoff_hours (until when
--   before the start customers can cancel / move), max_reschedules (per
--   appointment), slot_interval_min (start times offered every N minutes).
--   Deposits and refund rules come with FR-APT-16 (CR).
--
-- Every member reads them (booking needs them). Written only by
--   set_booking_policy(tenant, {...}, branch | null)  a new version
--   clear_booking_policy(tenant, branch)              the branch follows the business again
-- which need appointments.booking_policy.manage in the branch (all branches
-- for the business policy), and audit.

create table public.booking_policies (
  id                       uuid primary key default gen_random_uuid(),
  tenant_id                uuid not null references public.tenants (id) on delete restrict,
  -- null: the whole business.
  branch_id                uuid,
  version                  integer not null,
  min_advance_min          integer not null,
  max_advance_days         integer not null,
  cancel_cutoff_hours      integer not null,
  reschedule_cutoff_hours  integer not null,
  max_reschedules          integer not null,
  slot_interval_min        integer not null,
  created_at               timestamptz not null default now(),
  created_by               uuid references auth.users (id) on delete set null,
  superseded_at            timestamptz,
  superseded_by            uuid references auth.users (id) on delete set null,

  constraint booking_policies_tenant_id_key unique (tenant_id, id),
  constraint booking_policies_version_key unique nulls not distinct (tenant_id, branch_id, version),
  constraint booking_policies_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete restrict,
  constraint booking_policies_version_positive check (version >= 1),
  constraint booking_policies_min_advance_range check (min_advance_min between 0 and 43200),
  constraint booking_policies_max_advance_range check (max_advance_days between 1 and 365),
  constraint booking_policies_window check (min_advance_min < max_advance_days * 1440),
  constraint booking_policies_cancel_cutoff_range check (cancel_cutoff_hours between 0 and 720),
  constraint booking_policies_reschedule_cutoff_range check (reschedule_cutoff_hours between 0 and 720),
  constraint booking_policies_max_reschedules_range check (max_reschedules between 0 and 20),
  constraint booking_policies_slot_interval check (slot_interval_min in (5, 10, 15, 20, 30, 60))
);

-- One current version per scope (business, or a branch).
create unique index booking_policies_current_key
  on public.booking_policies (tenant_id, branch_id) nulls not distinct
  where superseded_at is null;

comment on table public.booking_policies is
  'Booking rules for the business or a branch (FR-APT-12). Versioned: rows are superseded, never edited.';

alter table public.booking_policies enable row level security;
revoke all on public.booking_policies from authenticated, anon;
grant select on public.booking_policies to authenticated;
grant select, insert, update, delete on public.booking_policies to service_role;
create policy booking_policies_select_member on public.booking_policies
  for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));

-- ── Effective policy ───────────────────────────────────────────────────────
-- The built-in rules, for a business that has not set its own (id null,
-- version 0). Keep in step with BOOKING_POLICY_DEFAULTS (src/modules/appointments).
create or replace function app_private.default_booking_policy(p_tenant_id uuid)
returns public.booking_policies
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_row public.booking_policies;
begin
  v_row.tenant_id := p_tenant_id;
  v_row.version := 0;
  v_row.min_advance_min := 60;
  v_row.max_advance_days := 60;
  v_row.cancel_cutoff_hours := 24;
  v_row.reschedule_cutoff_hours := 24;
  v_row.max_reschedules := 2;
  v_row.slot_interval_min := 15;
  return v_row;
end;
$$;

revoke all on function app_private.default_booking_policy(uuid) from public;

-- The rules in force at a branch (null: the business's): the branch's own,
-- else the business's, else the built-in ones.
create or replace function app_private.effective_booking_policy(p_tenant_id uuid, p_branch_id uuid)
returns public.booking_policies
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row public.booking_policies;
begin
  select * into v_row from public.booking_policies
  where tenant_id = p_tenant_id and superseded_at is null
    and (branch_id = p_branch_id or branch_id is null)
  order by branch_id nulls last
  limit 1;
  if found then
    return v_row;
  end if;
  return app_private.default_booking_policy(p_tenant_id);
end;
$$;

revoke all on function app_private.effective_booking_policy(uuid, uuid) from public;

-- A whole number from p_min to p_max, or null (absent); 22023 otherwise.
create or replace function app_private.json_policy_number(p_value jsonb, p_label text, p_min integer, p_max integer)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return null;
  end if;
  if not app_private.json_whole_number_between(p_value, p_min, p_max) then
    raise exception '%: use a whole number from % to %', p_label, p_min, p_max using errcode = '22023';
  end if;
  return (p_value #>> '{}')::integer;
end;
$$;

revoke all on function app_private.json_policy_number(jsonb, text, integer, integer) from public;

-- ── set_booking_policy ─────────────────────────────────────────────────────
-- p_policy: any of { min_advance_min, max_advance_days, cancel_cutoff_hours,
-- reschedule_cutoff_hours, max_reschedules, slot_interval_min }; absent keys
-- keep the rules in force there now. Returns the current version's id (the
-- same one when nothing changes). p_branch_id null: the business's rules.
create or replace function public.set_booking_policy(p_tenant_id uuid, p_policy jsonb, p_branch_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_current public.booking_policies;
  v_before  public.booking_policies;
  v_after   public.booking_policies;
begin
  if p_policy is null or jsonb_typeof(p_policy) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_policy, array['min_advance_min', 'max_advance_days',
    'cancel_cutoff_hours', 'reschedule_cutoff_hours', 'max_reschedules', 'slot_interval_min']);
  perform app_private.require_branch_permission(p_tenant_id, 'appointments.booking_policy.manage', p_branch_id);
  perform app_private.require_active_tenant(p_tenant_id);
  if p_branch_id is not null and not exists (
    select 1 from public.tenant_branches where tenant_id = p_tenant_id and id = p_branch_id and is_active
  ) then
    raise exception 'choose an active branch of this business' using errcode = '22023';
  end if;
  -- One change at a time per scope.
  perform pg_advisory_xact_lock(hashtextextended(
    'booking_policy:' || p_tenant_id::text || ':' || coalesce(p_branch_id::text, 'business'), 0));

  select * into v_current from public.booking_policies
  where tenant_id = p_tenant_id and branch_id is not distinct from p_branch_id and superseded_at is null;
  v_before := case when found then v_current else app_private.effective_booking_policy(p_tenant_id, p_branch_id) end;

  v_after := v_before;
  v_after.min_advance_min := coalesce(app_private.json_policy_number(p_policy -> 'min_advance_min',
    'min_advance_min', 0, 43200), v_before.min_advance_min);
  v_after.max_advance_days := coalesce(app_private.json_policy_number(p_policy -> 'max_advance_days',
    'max_advance_days', 1, 365), v_before.max_advance_days);
  v_after.cancel_cutoff_hours := coalesce(app_private.json_policy_number(p_policy -> 'cancel_cutoff_hours',
    'cancel_cutoff_hours', 0, 720), v_before.cancel_cutoff_hours);
  v_after.reschedule_cutoff_hours := coalesce(app_private.json_policy_number(p_policy -> 'reschedule_cutoff_hours',
    'reschedule_cutoff_hours', 0, 720), v_before.reschedule_cutoff_hours);
  v_after.max_reschedules := coalesce(app_private.json_policy_number(p_policy -> 'max_reschedules',
    'max_reschedules', 0, 20), v_before.max_reschedules);
  v_after.slot_interval_min := coalesce(app_private.json_policy_number(p_policy -> 'slot_interval_min',
    'slot_interval_min', 5, 60), v_before.slot_interval_min);
  if v_after.slot_interval_min not in (5, 10, 15, 20, 30, 60) then
    raise exception 'slot_interval_min: use 5, 10, 15, 20, 30 or 60 minutes' using errcode = '22023';
  end if;
  if v_after.min_advance_min >= v_after.max_advance_days * 1440 then
    raise exception 'the earliest booking must come before the latest' using errcode = '22023';
  end if;

  -- Nothing changes: keep the current version.
  if v_current.id is not null
     and row(v_after.min_advance_min, v_after.max_advance_days, v_after.cancel_cutoff_hours,
             v_after.reschedule_cutoff_hours, v_after.max_reschedules, v_after.slot_interval_min)
         = row(v_current.min_advance_min, v_current.max_advance_days, v_current.cancel_cutoff_hours,
               v_current.reschedule_cutoff_hours, v_current.max_reschedules, v_current.slot_interval_min) then
    return v_current.id;
  end if;

  if v_current.id is not null then
    update public.booking_policies set superseded_at = now(), superseded_by = v_user where id = v_current.id;
  end if;
  v_after.id := gen_random_uuid();
  v_after.branch_id := p_branch_id;
  v_after.version := coalesce((select max(version) from public.booking_policies
                               where tenant_id = p_tenant_id and branch_id is not distinct from p_branch_id), 0) + 1;
  insert into public.booking_policies (id, tenant_id, branch_id, version, min_advance_min, max_advance_days,
    cancel_cutoff_hours, reschedule_cutoff_hours, max_reschedules, slot_interval_min, created_by)
  values (v_after.id, p_tenant_id, p_branch_id, v_after.version, v_after.min_advance_min, v_after.max_advance_days,
    v_after.cancel_cutoff_hours, v_after.reschedule_cutoff_hours, v_after.max_reschedules,
    v_after.slot_interval_min, v_user);

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'booking_policy.changed', 'booking_policy',
    v_after.id::text, jsonb_build_object('branch_id', p_branch_id, 'version', v_after.version,
      'before', jsonb_build_object('version', v_before.version, 'min_advance_min', v_before.min_advance_min,
        'max_advance_days', v_before.max_advance_days, 'cancel_cutoff_hours', v_before.cancel_cutoff_hours,
        'reschedule_cutoff_hours', v_before.reschedule_cutoff_hours, 'max_reschedules', v_before.max_reschedules,
        'slot_interval_min', v_before.slot_interval_min),
      'after', jsonb_build_object('min_advance_min', v_after.min_advance_min,
        'max_advance_days', v_after.max_advance_days, 'cancel_cutoff_hours', v_after.cancel_cutoff_hours,
        'reschedule_cutoff_hours', v_after.reschedule_cutoff_hours, 'max_reschedules', v_after.max_reschedules,
        'slot_interval_min', v_after.slot_interval_min)));
  return v_after.id;
end;
$$;

-- ── clear_booking_policy ───────────────────────────────────────────────────
-- The branch follows the business's rules again (its versions stay).
create or replace function public.clear_booking_policy(p_tenant_id uuid, p_branch_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_current public.booking_policies;
begin
  if p_branch_id is null then
    raise exception 'the business''s own rules can be changed, not removed' using errcode = '22023';
  end if;
  perform app_private.require_branch_permission(p_tenant_id, 'appointments.booking_policy.manage', p_branch_id);
  perform app_private.require_active_tenant(p_tenant_id);
  perform pg_advisory_xact_lock(hashtextextended(
    'booking_policy:' || p_tenant_id::text || ':' || p_branch_id::text, 0));

  select * into v_current from public.booking_policies
  where tenant_id = p_tenant_id and branch_id = p_branch_id and superseded_at is null;
  if not found then
    return;
  end if;
  update public.booking_policies set superseded_at = now(), superseded_by = v_user where id = v_current.id;
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'booking_policy.cleared', 'booking_policy',
    v_current.id::text, jsonb_build_object('branch_id', p_branch_id, 'version', v_current.version));
end;
$$;

revoke all on function public.set_booking_policy(uuid, jsonb, uuid) from public, anon;
revoke all on function public.clear_booking_policy(uuid, uuid) from public, anon;
grant execute on function public.set_booking_policy(uuid, jsonb, uuid) to authenticated;
grant execute on function public.clear_booking_policy(uuid, uuid) to authenticated;
