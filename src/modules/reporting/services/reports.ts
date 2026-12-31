/**
 * Reports (Task 8.3): report_sales, report_appointments, report_staff,
 * report_services and report_customers, each needing reporting.report.view
 * (customers also core.customer.view) and counting only the branches where
 * the caller may see reports. exportReport() lays a report out as sheets and
 * downloads it as Excel (every sheet), CSV (the first) or PDF (every sheet,
 * FR-RPT-07), after record_report_export checks reporting.report.export and
 * audits it.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { Download } from "@/lib/http";
import { PAYMENT_METHOD_LABELS, type PaymentMethod } from "@/modules/core";
import { formatPhone } from "@/modules/customers";
import { renderPdf } from "@/services/pdf";
import { CONTENT_TYPES, toCsv, toXlsx, type Cell, type XlsxSheet } from "@/services/spreadsheets";
import type { Database } from "@/types/database";

import {
  REPORT_INTERVALS,
  busyShare,
  type AppointmentCounts,
  type AppointmentsReport,
  type CustomersReport,
  type ReportInterval,
  REPORT_LABELS,
  type ReportExportFormat,
  type ReportKey,
  type ReportQuery,
  type Reports,
  type SalesReport,
  type ServicesReport,
  type StaffReport,
} from "../reports";
import { reportDocument } from "../pdf/report-document";
import { parseResult, reportingError } from "./shared";

type Client = SupabaseClient<Database>;

/** Top customers on screen, and in a download (the database's most). */
const TOP_CUSTOMERS = 20;
const EXPORT_CUSTOMERS = 5000;

const count = z.number().int().nonnegative();
const money = z.number();
const range = { from: z.string(), to: z.string() };
const interval = z.enum(REPORT_INTERVALS);

const appointmentCounts = {
  booked: count,
  completed: count,
  cancelled: count,
  no_shows: count,
  online: count,
};
type AppointmentCountsRow = z.infer<z.ZodObject<typeof appointmentCounts>>;
const counts = (c: AppointmentCountsRow): AppointmentCounts => ({
  booked: c.booked,
  completed: c.completed,
  cancelled: c.cancelled,
  noShows: c.no_shows,
  online: c.online,
});

const salesSchema = z.object({
  ...range,
  interval,
  periods: z.array(
    z.object({
      period: z.string(),
      invoices: count,
      invoiced: money,
      discount: money,
      tax: money,
      collected: money,
    }),
  ),
  methods: z.array(z.object({ method: z.string(), payments: count, amount: money })),
  branches: z.array(
    z.object({
      branch_id: z.string(),
      name: z.string(),
      invoices: count,
      invoiced: money,
      collected: money,
      due: money,
    }),
  ),
  totals: z.object({
    invoices: count,
    invoiced: money,
    discount: money,
    tax: money,
    collected: money,
    due: money,
    cancelled: count,
    cancelled_amount: money,
  }),
});

const appointmentsSchema = z.object({
  ...range,
  interval,
  periods: z.array(z.object({ period: z.string(), ...appointmentCounts })),
  branches: z.array(z.object({ branch_id: z.string(), name: z.string(), ...appointmentCounts })),
  totals: z.object(appointmentCounts),
});

const staffSchema = z.object({
  ...range,
  rows: z.array(
    z.object({
      staff_id: z.string(),
      name: z.string(),
      is_active: z.boolean(),
      appointments: count,
      services: count,
      no_shows: count,
      billed: money,
      booked_minutes: z.number().nonnegative(),
      working_minutes: z.number().nonnegative(),
    }),
  ),
});

const servicesSchema = z.object({
  ...range,
  rows: z.array(
    z.object({
      service_id: z.string().nullable(),
      name: z.string().nullable(),
      booked: count,
      done: count,
      sold: z.number().nonnegative(),
      billed: money,
    }),
  ),
});

const customersSchema = z.object({
  ...range,
  summary: z.object({ added: count, visiting: count, new: count, returning: count }),
  top: z.array(
    z.object({
      customer_id: z.string(),
      name: z.string(),
      phone: z.string().nullable(),
      visits: count,
      invoices: count,
      spent: money,
      last_at: z.string(),
    }),
  ),
});

type Loader<K extends ReportKey> = (
  client: Client,
  tenantId: string,
  query: ReportQuery,
  options: { limit?: number },
) => Promise<Reports[K]>;

const loaders: { [K in ReportKey]: Loader<K> } = {
  async sales(client, tenantId, query) {
    const { data, error } = await client.rpc("report_sales", {
      p_tenant_id: tenantId,
      p_from: query.from,
      p_to: query.to,
      p_branch_id: query.branchId,
      p_interval: query.interval,
    });
    if (error) throw reportingError(error);
    const r = parseResult("report_sales", salesSchema, data);
    return {
      from: r.from,
      to: r.to,
      interval: r.interval,
      periods: r.periods,
      methods: r.methods,
      branches: r.branches.map(({ branch_id, ...b }) => ({ branchId: branch_id, ...b })),
      totals: {
        invoices: r.totals.invoices,
        invoiced: r.totals.invoiced,
        discount: r.totals.discount,
        tax: r.totals.tax,
        collected: r.totals.collected,
        due: r.totals.due,
        cancelled: r.totals.cancelled,
        cancelledAmount: r.totals.cancelled_amount,
      },
    };
  },

  async appointments(client, tenantId, query) {
    const { data, error } = await client.rpc("report_appointments", {
      p_tenant_id: tenantId,
      p_from: query.from,
      p_to: query.to,
      p_branch_id: query.branchId,
      p_interval: query.interval,
    });
    if (error) throw reportingError(error);
    const r = parseResult("report_appointments", appointmentsSchema, data);
    return {
      from: r.from,
      to: r.to,
      interval: r.interval,
      periods: r.periods.map((p) => ({ period: p.period, ...counts(p) })),
      branches: r.branches.map((b) => ({ branchId: b.branch_id, name: b.name, ...counts(b) })),
      totals: counts(r.totals),
    };
  },

  async staff(client, tenantId, query) {
    const { data, error } = await client.rpc("report_staff", {
      p_tenant_id: tenantId,
      p_from: query.from,
      p_to: query.to,
      p_branch_id: query.branchId,
    });
    if (error) throw reportingError(error);
    const r = parseResult("report_staff", staffSchema, data);
    return {
      from: r.from,
      to: r.to,
      rows: r.rows.map((s) => ({
        staffId: s.staff_id,
        name: s.name,
        isActive: s.is_active,
        appointments: s.appointments,
        services: s.services,
        noShows: s.no_shows,
        billed: s.billed,
        bookedMinutes: s.booked_minutes,
        workingMinutes: s.working_minutes,
      })),
    };
  },

  async services(client, tenantId, query) {
    const { data, error } = await client.rpc("report_services", {
      p_tenant_id: tenantId,
      p_from: query.from,
      p_to: query.to,
      p_branch_id: query.branchId,
    });
    if (error) throw reportingError(error);
    const r = parseResult("report_services", servicesSchema, data);
    return {
      from: r.from,
      to: r.to,
      rows: r.rows.map(({ service_id, ...s }) => ({ serviceId: service_id, ...s })),
    };
  },

  async customers(client, tenantId, query, { limit = TOP_CUSTOMERS }) {
    const { data, error } = await client.rpc("report_customers", {
      p_tenant_id: tenantId,
      p_from: query.from,
      p_to: query.to,
      p_branch_id: query.branchId,
      p_limit: limit,
    });
    if (error) throw reportingError(error);
    const r = parseResult("report_customers", customersSchema, data);
    return {
      from: r.from,
      to: r.to,
      summary: r.summary,
      top: r.top.map((c) => ({
        customerId: c.customer_id,
        name: c.name,
        phone: c.phone,
        visits: c.visits,
        invoices: c.invoices,
        spent: c.spent,
        lastAt: c.last_at,
      })),
    };
  },
};

/** A report for the dates (and branch), on screen. */
export function getReport<K extends ReportKey>(
  client: Client,
  tenantId: string,
  report: K,
  query: ReportQuery,
  options: { limit?: number } = {},
): Promise<Reports[K]> {
  const load = loaders[report] as Loader<K>;
  return load(client, tenantId, query, options);
}

// ── Spreadsheets ─────────────────────────────────────────────────────────────

/** The period's first column: the day, or the month (YYYY-MM). */
const periodCell = (period: string, by: ReportInterval) =>
  by === "month" ? period.slice(0, 7) : period;
const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
const methodLabel = (method: string) => PAYMENT_METHOD_LABELS[method as PaymentMethod] ?? method;

/** How a column's numbers read in a PDF (a spreadsheet keeps them as numbers). */
export type ReportColumnKind = "text" | "count" | "money" | "hours" | "percent";

/** A report's table: a spreadsheet sheet, with what each column holds. */
export interface ReportSheet extends XlsxSheet {
  kinds: readonly ReportColumnKind[];
  /** Its last row is the total. */
  total: boolean;
}

/**
 * A sheet: its header row, then its rows; columns at least as wide as their
 * names. Columns are counts unless named in `kinds` (the first is text).
 */
const sheet = (
  name: string,
  header: string[],
  rows: Cell[][],
  kinds: Partial<Record<number, ReportColumnKind>> = {},
  total = false,
): ReportSheet => ({
  name,
  rows: [header, ...rows],
  widths: header.map((h, i) => (i === 0 ? 24 : Math.max(12, h.length + 4))),
  header: true,
  kinds: header.map((_, i) => kinds[i] ?? (i === 0 ? "text" : "count")),
  total,
});

const countColumns = ["Booked", "Completed", "Cancelled", "No-shows", "Online"];
const countCells = (c: AppointmentCounts): Cell[] => [
  c.booked,
  c.completed,
  c.cancelled,
  c.noShows,
  c.online,
];

const layouts: { [K in ReportKey]: (report: Reports[K]) => ReportSheet[] } = {
  sales: (r: SalesReport) => [
    sheet(
      r.interval === "month" ? "Sales by month" : "Sales by day",
      [
        r.interval === "month" ? "Month" : "Day",
        "Invoices",
        "Invoiced",
        "Discounts",
        "Tax",
        "Collected",
      ],
      [
        ...r.periods.map((p) => [
          periodCell(p.period, r.interval),
          p.invoices,
          p.invoiced,
          p.discount,
          p.tax,
          p.collected,
        ]),
        [
          "Total",
          r.totals.invoices,
          r.totals.invoiced,
          r.totals.discount,
          r.totals.tax,
          r.totals.collected,
        ],
      ],
      { 2: "money", 3: "money", 4: "money", 5: "money" },
      true,
    ),
    sheet(
      "Payment methods",
      ["Method", "Payments", "Amount"],
      r.methods.map((m) => [methodLabel(m.method), m.payments, m.amount]),
      { 2: "money" },
    ),
    sheet(
      "Branches",
      ["Branch", "Invoices", "Invoiced", "Collected", "Due"],
      r.branches.map((b) => [b.name, b.invoices, b.invoiced, b.collected, b.due]),
      { 2: "money", 3: "money", 4: "money" },
    ),
  ],

  appointments: (r: AppointmentsReport) => [
    sheet(
      r.interval === "month" ? "Appointments by month" : "Appointments by day",
      [r.interval === "month" ? "Month" : "Day", ...countColumns],
      [
        ...r.periods.map((p) => [periodCell(p.period, r.interval), ...countCells(p)]),
        ["Total", ...countCells(r.totals)],
      ],
      {},
      true,
    ),
    sheet(
      "Branches",
      ["Branch", ...countColumns],
      r.branches.map((b) => [b.name, ...countCells(b)]),
    ),
  ],

  staff: (r: StaffReport) => [
    sheet(
      "Staff",
      [
        "Staff",
        "Appointments",
        "Services done",
        "No-shows",
        "Billed",
        "Booked hours",
        "Working hours",
        "Busy %",
      ],
      r.rows.map((s) => {
        const busy = busyShare(s.bookedMinutes, s.workingMinutes);
        return [
          s.isActive ? s.name : `${s.name} (inactive)`,
          s.appointments,
          s.services,
          s.noShows,
          s.billed,
          hours(s.bookedMinutes),
          hours(s.workingMinutes),
          busy === null ? null : Math.round(busy * 1000) / 10,
        ];
      }),
      { 4: "money", 5: "hours", 6: "hours", 7: "percent" },
    ),
  ],

  services: (r: ServicesReport) => [
    sheet(
      "Services",
      ["Service", "Booked", "Done", "Sold", "Billed"],
      r.rows.map((s) => [s.name ?? "Other items", s.booked, s.done, s.sold, s.billed]),
      { 4: "money" },
    ),
  ],

  customers: (r: CustomersReport) => [
    sheet(
      "Customers",
      ["Customer", "Phone", "Visits", "Invoices", "Spent", "Last seen"],
      r.top.map((c) => [c.name, formatPhone(c.phone), c.visits, c.invoices, c.spent, c.lastAt]),
      { 1: "text", 4: "money", 5: "text" },
    ),
    sheet(
      "Summary",
      ["Customers", "Count"],
      [
        ["Visited or billed", r.summary.visiting],
        ["New", r.summary.new],
        ["Returning", r.summary.returning],
        ["Added to the customer list", r.summary.added],
      ],
    ),
  ],
};

/** A report as sheets: the main table first (a CSV holds only that one). */
export function reportSheets<K extends ReportKey>(report: K, data: Reports[K]): ReportSheet[] {
  const layout = layouts[report] as (r: Reports[K]) => ReportSheet[];
  return layout(data);
}

/** The main table's rows, without its header and total. */
const dataRows = (sheets: ReportSheet[]) => sheets[0].rows.length - 1 - (sheets[0].total ? 1 : 0);

const LONG_DATE = (timeZone: string) =>
  new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone });
const asDate = (day: string) => new Date(`${day}T00:00:00Z`);

/** What a PDF names on top: the business's currency, zone and the branch. */
async function pdfHeading(
  client: Client,
  tenantId: string,
  report: ReportKey,
  query: ReportQuery,
  businessName: string,
  now: Date,
) {
  const [settings, branch] = await Promise.all([
    client
      .from("tenant_settings")
      .select("currency, timezone")
      .eq("tenant_id", tenantId)
      .maybeSingle(),
    query.branchId
      ? client
          .from("tenant_branches")
          .select("name")
          .eq("tenant_id", tenantId)
          .eq("id", query.branchId)
          .maybeSingle()
      : null,
  ]);
  if (settings.error) throw reportingError(settings.error);
  if (branch?.error) throw reportingError(branch.error);
  const timeZone = settings.data?.timezone ?? "Asia/Kolkata";
  const days = LONG_DATE("UTC");
  return {
    businessName,
    title: `${REPORT_LABELS[report]} report`,
    period:
      query.from === query.to
        ? days.format(asDate(query.from))
        : days.formatRange(asDate(query.from), asDate(query.to)),
    scope: branch?.data?.name ?? "All branches",
    generated: new Intl.DateTimeFormat("en-IN", {
      dateStyle: "long",
      timeStyle: "short",
      timeZone,
    }).format(now),
    currency: settings.data?.currency ?? "INR",
  };
}

/** For the PDF's heading; Excel and CSV need nothing more. */
export interface ReportExportOptions {
  businessName: string;
  now?: Date;
}

/** A report as a file: every sheet in Excel, the main table in CSV. Audited. */
export async function exportReport(
  client: Client,
  tenantId: string,
  report: ReportKey,
  query: ReportQuery,
  format: ReportExportFormat,
  options: ReportExportOptions = { businessName: "" },
): Promise<Download & { rows: number }> {
  const data = await getReport(client, tenantId, report, query, { limit: EXPORT_CUSTOMERS });
  const sheets = reportSheets(report, data);
  const rows = dataRows(sheets);
  const { error } = await client.rpc("record_report_export", {
    p_tenant_id: tenantId,
    p_report: report,
    p_format: format,
    p_from: query.from,
    p_to: query.to,
    p_rows: rows,
    p_branch_id: query.branchId,
  });
  if (error) throw reportingError(error);

  const fileName = `${report}-${query.from}-to-${query.to}.${format}`;
  if (format === "csv") {
    return { fileName, contentType: CONTENT_TYPES.csv, body: toCsv(sheets[0].rows), rows };
  }
  if (format === "pdf") {
    const heading = await pdfHeading(
      client,
      tenantId,
      report,
      query,
      options.businessName,
      options.now ?? new Date(),
    );
    const body = await renderPdf(reportDocument(heading, sheets));
    return { fileName, contentType: "application/pdf", body: new Uint8Array(body), rows };
  }
  return { fileName, contentType: CONTENT_TYPES.xlsx, body: await toXlsx(sheets), rows };
}
