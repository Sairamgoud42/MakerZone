-- Phase 12 · PDF report export (FR-RPT-07).
--
-- Reports download as PDF too: the same tables as the Excel file, laid out
-- on A4 by the app (src/modules/reporting/pdf). record_report_export, which
-- checks reporting.report.export and audits each download, now accepts
-- 'pdf' as well as 'csv' and 'xlsx'. Everything else is as before
-- (20261209090000_reports).
--
-- Error codes: 22023 invalid input · 42501 not allowed.

create or replace function public.record_report_export(
  p_tenant_id uuid, p_report text, p_format text, p_from date, p_to date, p_rows integer, p_branch_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.require_permission(p_tenant_id, 'reporting.report.export');
  if p_report is null or p_report not in ('sales', 'appointments', 'staff', 'services', 'customers') then
    raise exception 'report: unknown report' using errcode = '22023';
  end if;
  if p_format is null or p_format not in ('csv', 'xlsx', 'pdf') then
    raise exception 'format: csv, xlsx or pdf' using errcode = '22023';
  end if;
  perform app_private.report_branches(p_tenant_id, p_from, p_to, p_branch_id);
  perform app_private.record_audit(p_tenant_id, 'user', (select auth.uid()), 'report.exported', 'report',
    p_report, jsonb_build_object('format', p_format, 'from', p_from, 'to', p_to, 'branch_id', p_branch_id,
                                 'rows', p_rows));
end;
$$;

revoke all on function public.record_report_export(uuid, text, text, date, date, integer, uuid) from public, anon;
grant execute on function public.record_report_export(uuid, text, text, date, date, integer, uuid) to authenticated;
