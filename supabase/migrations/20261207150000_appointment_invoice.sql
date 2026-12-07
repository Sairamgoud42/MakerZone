-- Task 7.9: an appointment billed in one step (FR-APT-17).
--
-- invoice_appointment(appointment, { version, discount?, discount_approval_code?, notes? })
--   1. bills its services at the prices booked, each with who did it (if still
--      active), to its customer at its branch, through create_invoice (GST,
--      gap-free number, the bill discount and its approval);
--   2. links the invoice to it (invoices.source_type 'appointment'; the unique
--      index invoices_source_key keeps one live invoice per appointment);
--   3. completes it if it isn't yet (set_appointment_status: history, audit,
--      not before the appointment's day).
-- One transaction: if the invoice can't be made, the appointment stays as it
-- was. Billed already (an invoice not cancelled): that invoice, nothing new,
-- whatever the version. A service since deleted or no longer offered at the
-- branch is billed as an item of its name, tax rate and SAC code, so work
-- done can still be billed. Cancelled and no-show appointments aren't billed.
-- Needs appointments.appointment.update and core.invoice.create in its branch.
--
-- Returns { created, id, invoice_number, status, grand_total }.

create or replace function public.invoice_appointment(p_appointment_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_appt     public.appointments;
  v_version  integer;
  v_invoice  public.invoices;
  v_line     public.appointment_services;
  v_service  public.services;
  v_lines    jsonb := '[]'::jsonb;
  v_customer uuid;
  v_tz       text;
  v_id       uuid;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_data, array['version', 'discount', 'discount_approval_code', 'notes']);

  -- Locked: two at once bill it once (the second finds the first's invoice).
  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if not found then
    raise exception 'appointment not found' using errcode = 'P0002';
  end if;
  perform app_private.require_branch_permission(v_appt.tenant_id, 'appointments.appointment.update', v_appt.branch_id);
  perform app_private.require_branch_permission(v_appt.tenant_id, 'core.invoice.create', v_appt.branch_id);
  perform app_private.require_active_tenant(v_appt.tenant_id);

  if p_data -> 'version' is null
     or not app_private.json_whole_number_between(p_data -> 'version', 1, 999999) then
    raise exception 'version: send the version you read' using errcode = '22023';
  end if;
  v_version := (p_data ->> 'version')::integer;

  select * into v_invoice from public.invoices
  where tenant_id = v_appt.tenant_id and source_type = 'appointment' and source_id = v_appt.id
    and status <> 'cancelled';
  if found then
    return jsonb_build_object('created', false, 'id', v_invoice.id, 'invoice_number', v_invoice.invoice_number,
      'status', v_invoice.status, 'grand_total', v_invoice.grand_total);
  end if;

  if v_version <> v_appt.version then
    raise exception 'this appointment was changed meanwhile; reload it' using errcode = 'MZ023';
  end if;
  if v_appt.status in ('cancelled', 'no_show') then
    raise exception 'this appointment is %, so it can''t be billed',
      case v_appt.status when 'no_show' then 'a no-show' else v_appt.status end
      using errcode = 'MZ025';
  end if;
  v_tz := app_private.branch_time_zone(v_appt.tenant_id, v_appt.branch_id);
  if (v_appt.start_at at time zone v_tz)::date > (now() at time zone v_tz)::date then
    raise exception 'it can be billed from the day of the appointment' using errcode = 'MZ025';
  end if;

  for v_line in
    select * from public.appointment_services
    where tenant_id = v_appt.tenant_id and appointment_id = v_appt.id
    order by position
  loop
    select * into v_service from public.services
    where tenant_id = v_appt.tenant_id and id = v_line.service_id;
    v_lines := v_lines || jsonb_build_array(jsonb_strip_nulls(
      case
        when v_service.deleted_at is null
             and not exists (select 1 from public.service_branches sb
                             where sb.service_id = v_service.id and sb.branch_id = v_appt.branch_id
                               and not sb.is_offered)
          then jsonb_build_object('service_id', v_service.id)
        else jsonb_build_object('description', v_service.name, 'tax_rate_id', v_service.tax_rate_id,
               'price_includes_tax', v_service.price_includes_tax, 'hsn_sac', v_service.sac_code)
      end
      || jsonb_build_object('qty', 1, 'unit_price', v_line.price,
           'staff_id', (select s.id from public.staff s
                        where s.tenant_id = v_appt.tenant_id and s.id = v_line.staff_id and s.is_active))));
  end loop;

  -- A customer since deleted: billed without one.
  select c.id into v_customer from public.customers c
  where c.tenant_id = v_appt.tenant_id and c.id = v_appt.customer_id and c.deleted_at is null;

  if v_appt.status <> 'completed' then
    perform public.set_appointment_status(v_appt.id,
      jsonb_build_object('status', 'completed', 'version', v_appt.version));
  end if;

  v_id := public.create_invoice(v_appt.tenant_id, jsonb_strip_nulls(jsonb_build_object(
    'branch_id', v_appt.branch_id,
    'customer_id', v_customer,
    'lines', v_lines,
    'notes', p_data -> 'notes',
    'discount', p_data -> 'discount',
    'discount_approval_code', p_data -> 'discount_approval_code')));

  update public.invoices set source_type = 'appointment', source_id = v_appt.id
  where id = v_id
  returning * into v_invoice;

  perform app_private.record_audit(v_appt.tenant_id, 'user', v_user, 'appointment.invoiced', 'appointment',
    v_appt.id::text,
    jsonb_build_object('invoice_id', v_invoice.id, 'invoice_number', v_invoice.invoice_number,
      'grand_total', v_invoice.grand_total));

  return jsonb_build_object('created', true, 'id', v_invoice.id, 'invoice_number', v_invoice.invoice_number,
    'status', v_invoice.status, 'grand_total', v_invoice.grand_total);
end;
$$;

revoke all on function public.invoice_appointment(uuid, jsonb) from public, anon;
grant execute on function public.invoice_appointment(uuid, jsonb) to authenticated;
