/**
 * The dashboard's figures (Task 8.2): dashboard_summary, which needs
 * reporting.report.view and counts only the branches where the caller may
 * see reports.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseError } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import type { DashboardQuery, DashboardSummary } from "../dashboard";

type Client = SupabaseClient<Database>;

const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

/** The function's own refusals ("to: on or after from") read as sentences. */
const reportingError = (error: DatabaseError): AppError =>
  toAppErrorFromDatabase(error, {
    codes: {
      "22023": (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message), cause: e }),
    },
  });

const count = z.number().int().nonnegative();
const money = z.number();

const summarySchema = z.object({
  from: z.string(),
  to: z.string(),
  previous_from: z.string(),
  previous_to: z.string(),
  sales: z.object({
    invoiced: money,
    invoices: count,
    collected: money,
    due: money,
    due_invoices: count,
    previous: z.object({ invoiced: money, invoices: count, collected: money }),
    days: z.array(z.object({ date: z.string(), invoiced: money, collected: money })),
  }),
  appointments: z.object({
    booked: count,
    completed: count,
    no_shows: count,
    cancelled: count,
    upcoming: count,
    previous: z.object({ booked: count, completed: count, no_shows: count, cancelled: count }),
  }),
  customers: z.object({ added: count, previous: z.object({ added: count }), total: count }),
});

export async function getDashboardSummary(
  client: Client,
  tenantId: string,
  query: DashboardQuery,
): Promise<DashboardSummary> {
  const { data, error } = await client.rpc("dashboard_summary", {
    p_tenant_id: tenantId,
    p_from: query.from,
    p_to: query.to,
    p_branch_id: query.branchId,
  });
  if (error) throw reportingError(error);
  const parsed = summarySchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("dashboard_summary returned an unexpected shape", { cause: parsed.error }),
    });
  }
  const { sales: s, appointments: a, customers: c, ...range } = parsed.data;
  return {
    from: range.from,
    to: range.to,
    previousFrom: range.previous_from,
    previousTo: range.previous_to,
    sales: {
      invoiced: s.invoiced,
      invoices: s.invoices,
      collected: s.collected,
      due: s.due,
      dueInvoices: s.due_invoices,
      previous: s.previous,
      days: s.days,
    },
    appointments: {
      booked: a.booked,
      completed: a.completed,
      noShows: a.no_shows,
      cancelled: a.cancelled,
      upcoming: a.upcoming,
      previous: {
        booked: a.previous.booked,
        completed: a.previous.completed,
        noShows: a.previous.no_shows,
        cancelled: a.previous.cancelled,
      },
    },
    customers: { added: c.added, previousAdded: c.previous.added, total: c.total },
  };
}
