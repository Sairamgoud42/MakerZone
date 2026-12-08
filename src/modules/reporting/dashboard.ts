/**
 * The business dashboard's figures (Task 8.2, FR-RPT-01): the periods it
 * offers, the query and what comes back. Dates are the business's calendar
 * dates (YYYY-MM-DD), never instants.
 */
import { z } from "zod";

export const DASHBOARD_PERIODS = ["today", "7d", "30d", "month"] as const;
export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number];

export const DASHBOARD_PERIOD_LABELS: Record<DashboardPeriod, string> = {
  today: "Today",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  month: "This month",
};

export const isDashboardPeriod = (value: unknown): value is DashboardPeriod =>
  DASHBOARD_PERIODS.includes(value as DashboardPeriod);

/** The longest period, in days (the database's limit too). */
export const DASHBOARD_MAX_DAYS = 366;

const DAY_MS = 86_400_000;
const utc = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** A calendar date moved by whole days. */
export function addDays(date: string, days: number): string {
  return new Date(utc(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** How many days from `from` to `to`, both counted. */
export function daysBetween(from: string, to: string): number {
  return Math.round((utc(to) - utc(from)) / DAY_MS) + 1;
}

/** Today's date on the business's clock. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  // en-CA writes dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** The dates a period covers, up to and including today. */
export function periodRange(period: DashboardPeriod, today: string): { from: string; to: string } {
  switch (period) {
    case "today":
      return { from: today, to: today };
    case "7d":
      return { from: addDays(today, -6), to: today };
    case "30d":
      return { from: addDays(today, -29), to: today };
    case "month":
      return { from: `${today.slice(0, 8)}01`, to: today };
  }
}

/** What a period of `days` days is compared with: the same length just before. */
export const comparedWith = (days: number) =>
  days === 1 ? "yesterday" : `the ${days} days before`;

/**
 * The change from `previous` to `current` as a fraction (0.25: a quarter
 * more); null when there was nothing before to compare with.
 */
export function change(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return (current - previous) / previous;
}

export interface DashboardDay {
  date: string;
  invoiced: number;
  collected: number;
}

/** GET /api/v1/reports/dashboard. */
export interface DashboardSummary {
  from: string;
  to: string;
  /** The period of the same length just before, compared with. */
  previousFrom: string;
  previousTo: string;
  sales: {
    /** Invoices not cancelled, by invoice date. */
    invoiced: number;
    invoices: number;
    /** Payments not reversed, by the day received. */
    collected: number;
    /** Still owed on invoices not cancelled, now (whatever the period). */
    due: number;
    dueInvoices: number;
    previous: { invoiced: number; invoices: number; collected: number };
    /** Every day of the period, oldest first. */
    days: DashboardDay[];
  };
  /** By the day they start; null without the Appointments module. */
  appointments: {
    /** All but the cancelled. */
    booked: number;
    completed: number;
    noShows: number;
    cancelled: number;
    /** Booked or confirmed, still ahead. */
    upcoming: number;
    previous: { booked: number; completed: number; noShows: number; cancelled: number };
  } | null;
  /** The whole business, whatever the branch. */
  customers: { added: number; previousAdded: number; total: number };
}

const isoDate = z.iso.date({ error: "Use a date (YYYY-MM-DD)." });
/** The range checks run only on two real dates (a bad date has its own message). */
const bothDates = (q: { from: string; to: string }) =>
  isoDate.safeParse(q.from).success && isoDate.safeParse(q.to).success;

export const dashboardQuerySchema = z
  .object({
    from: isoDate,
    to: isoDate,
    branchId: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z.uuid({ error: "Use a branch id." }).optional(),
    ),
  })
  .refine((q) => !bothDates(q) || q.to >= q.from, {
    path: ["to"],
    error: "End on or after the start.",
  })
  .refine(
    (q) => !bothDates(q) || q.to < q.from || daysBetween(q.from, q.to) <= DASHBOARD_MAX_DAYS,
    {
      path: ["to"],
      error: `Pick at most ${DASHBOARD_MAX_DAYS} days.`,
    },
  );

export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;
