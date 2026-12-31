/**
 * Reports (Task 8.3, FR-RPT-02 – FR-RPT-06): sales, appointments, staff,
 * services and customers for the business's dates from..to, all branches the
 * caller may see reports for or one of them, on screen or downloaded as Excel,
 * CSV or PDF (FR-RPT-07). Dates are the business's calendar dates
 * (YYYY-MM-DD), never instants.
 */
import { z } from "zod";

import { addDays, dashboardQuerySchema } from "./dashboard";

export const REPORT_KEYS = ["sales", "appointments", "staff", "services", "customers"] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];

export const REPORT_LABELS: Record<ReportKey, string> = {
  sales: "Sales",
  appointments: "Appointments",
  staff: "Staff",
  services: "Services",
  customers: "Customers",
};

export const isReportKey = (value: unknown): value is ReportKey =>
  REPORT_KEYS.includes(value as ReportKey);

export const reportKeySchema = z.enum(REPORT_KEYS, { error: "Use a report we have." });

/** Excel has every table, CSV the main one, PDF every table to print or send. */
export const REPORT_EXPORT_FORMATS = ["xlsx", "csv", "pdf"] as const;
export type ReportExportFormat = (typeof REPORT_EXPORT_FORMATS)[number];

export const reportExportFormatSchema = z
  .enum(REPORT_EXPORT_FORMATS, { error: "Use xlsx, csv or pdf." })
  .default("xlsx");

/** Sales and appointments are split by day or by month. */
export const REPORT_INTERVALS = ["day", "month"] as const;
export type ReportInterval = (typeof REPORT_INTERVALS)[number];

export const reportHasInterval = (report: ReportKey) =>
  report === "sales" || report === "appointments";

/** Longer periods read better month by month. */
export const defaultInterval = (days: number): ReportInterval => (days > 62 ? "month" : "day");

export const REPORT_PRESETS = ["7d", "30d", "month", "last_month", "year"] as const;
export type ReportPreset = (typeof REPORT_PRESETS)[number];

export const REPORT_PRESET_LABELS: Record<ReportPreset, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  month: "This month",
  last_month: "Last month",
  year: "This year",
};

export const isReportPreset = (value: unknown): value is ReportPreset =>
  REPORT_PRESETS.includes(value as ReportPreset);

/** The dates a preset covers, up to and including today. */
export function presetRange(preset: ReportPreset, today: string): { from: string; to: string } {
  switch (preset) {
    case "7d":
      return { from: addDays(today, -6), to: today };
    case "30d":
      return { from: addDays(today, -29), to: today };
    case "month":
      return { from: `${today.slice(0, 8)}01`, to: today };
    case "last_month": {
      const end = addDays(`${today.slice(0, 8)}01`, -1);
      return { from: `${end.slice(0, 8)}01`, to: end };
    }
    case "year":
      return { from: `${today.slice(0, 5)}01-01`, to: today };
  }
}

/** The preset a range is, if any (to show it as chosen). */
export const presetOf = (from: string, to: string, today: string): ReportPreset | undefined =>
  REPORT_PRESETS.find((p) => {
    const range = presetRange(p, today);
    return range.from === from && range.to === to;
  });

/**
 * How busy someone was: booked time over working time (0.5: half their hours
 * booked); null when they had no working hours.
 */
export const busyShare = (bookedMinutes: number, workingMinutes: number): number | null =>
  workingMinutes > 0 ? bookedMinutes / workingMinutes : null;

/** GET /api/v1/reports/{report}?from=&to=&branchId=&interval= */
export const reportQuerySchema = dashboardQuerySchema.safeExtend({
  interval: z.enum(REPORT_INTERVALS, { error: "Use day or month." }).default("day"),
});

export type ReportQuery = z.infer<typeof reportQuerySchema>;

interface Range {
  from: string;
  to: string;
}

export interface SalesPeriod {
  /** The day, or the first of the month. */
  period: string;
  invoices: number;
  invoiced: number;
  discount: number;
  tax: number;
  collected: number;
}

/** FR-RPT-02: invoices not cancelled (by invoice date) and payments not reversed (by day received). */
export interface SalesReport extends Range {
  interval: ReportInterval;
  periods: SalesPeriod[];
  /** Most collected first. */
  methods: { method: string; payments: number; amount: number }[];
  branches: {
    branchId: string;
    name: string;
    invoices: number;
    invoiced: number;
    collected: number;
    /** Still owed on the period's invoices. */
    due: number;
  }[];
  totals: {
    invoices: number;
    invoiced: number;
    discount: number;
    tax: number;
    collected: number;
    due: number;
    /** The period's invoices cancelled since. */
    cancelled: number;
    cancelledAmount: number;
  };
}

export interface AppointmentCounts {
  /** All but the cancelled. */
  booked: number;
  completed: number;
  cancelled: number;
  noShows: number;
  /** Booked through the booking page (not cancelled). */
  online: number;
}

/** FR-RPT-03: appointments by the day they start on their branch's clock. */
export interface AppointmentsReport extends Range {
  interval: ReportInterval;
  periods: (AppointmentCounts & { period: string })[];
  branches: (AppointmentCounts & { branchId: string; name: string })[];
  totals: AppointmentCounts;
}

export interface StaffReportRow {
  staffId: string;
  name: string;
  isActive: boolean;
  /** Appointments they took part in (not cancelled). */
  appointments: number;
  /** Services they did in completed appointments. */
  services: number;
  noShows: number;
  /** Invoice lines they did, tax in. */
  billed: number;
  /** Their services' time in appointments neither cancelled nor missed. */
  bookedMinutes: number;
  /** Their hours at the branches less breaks, approved leave and holidays. */
  workingMinutes: number;
}

/** FR-RPT-04: most billed first; staff with nothing in the period are left out. */
export interface StaffReport extends Range {
  rows: StaffReportRow[];
}

export interface ServiceReportRow {
  /** null: items typed in on invoices (not from the catalogue). */
  serviceId: string | null;
  name: string | null;
  /** In appointments not cancelled. */
  booked: number;
  /** In completed appointments. */
  done: number;
  /** Quantity on invoices not cancelled. */
  sold: number;
  /** Amount on invoices not cancelled, tax in. */
  billed: number;
}

/** FR-RPT-05: most billed first. */
export interface ServicesReport extends Range {
  rows: ServiceReportRow[];
}

export interface TopCustomer {
  customerId: string;
  name: string;
  phone: string | null;
  /** Completed appointments in the period. */
  visits: number;
  invoices: number;
  spent: number;
  /** Their last visit or invoice in the period. */
  lastAt: string;
}

/** FR-RPT-06: also needs core.customer.view. */
export interface CustomersReport extends Range {
  summary: {
    /** New records, the whole business. */
    added: number;
    /** With a visit or an invoice in the period. */
    visiting: number;
    /** Of those, their first at these branches. */
    new: number;
    returning: number;
  };
  /** By spend, then visits. */
  top: TopCustomer[];
}

export interface Reports {
  sales: SalesReport;
  appointments: AppointmentsReport;
  staff: StaffReport;
  services: ServicesReport;
  customers: CustomersReport;
}

export type AnyReport = Reports[ReportKey];
