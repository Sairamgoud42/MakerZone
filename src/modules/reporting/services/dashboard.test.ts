import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { getDashboardSummary } from "./dashboard";

const client = (rpc: { data?: unknown; error?: unknown }) => {
  const fn = vi.fn().mockResolvedValue({ data: rpc.data ?? null, error: rpc.error ?? null });
  return { rpc: fn, client: { rpc: fn } as unknown as SupabaseClient<Database> };
};

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

const query = { from: "2026-12-07", to: "2026-12-08" };

const row = {
  from: "2026-12-07",
  to: "2026-12-08",
  previous_from: "2026-12-05",
  previous_to: "2026-12-06",
  sales: {
    invoiced: 2270,
    invoices: 2,
    collected: 1500.5,
    due: 770,
    due_invoices: 1,
    previous: { invoiced: 1000, invoices: 1, collected: 0 },
    days: [
      { date: "2026-12-07", invoiced: 1770, collected: 1000.5 },
      { date: "2026-12-08", invoiced: 500, collected: 500 },
    ],
  },
  appointments: {
    booked: 4,
    completed: 2,
    no_shows: 1,
    cancelled: 1,
    upcoming: 1,
    previous: { booked: 3, completed: 3, no_shows: 0, cancelled: 0 },
  },
  customers: { added: 2, previous: { added: 1 }, total: 40 },
};

describe("getDashboardSummary", () => {
  it("asks for the dates and branch, and maps the figures", async () => {
    const c = client({ data: row });
    const summary = await getDashboardSummary(c.client, "t-1", { ...query, branchId: "b-1" });
    expect(c.rpc).toHaveBeenCalledWith("dashboard_summary", {
      p_tenant_id: "t-1",
      p_from: "2026-12-07",
      p_to: "2026-12-08",
      p_branch_id: "b-1",
    });
    expect(summary).toEqual({
      from: "2026-12-07",
      to: "2026-12-08",
      previousFrom: "2026-12-05",
      previousTo: "2026-12-06",
      sales: {
        invoiced: 2270,
        invoices: 2,
        collected: 1500.5,
        due: 770,
        dueInvoices: 1,
        previous: { invoiced: 1000, invoices: 1, collected: 0 },
        days: row.sales.days,
      },
      appointments: {
        booked: 4,
        completed: 2,
        noShows: 1,
        cancelled: 1,
        upcoming: 1,
        previous: { booked: 3, completed: 3, noShows: 0, cancelled: 0 },
      },
      customers: { added: 2, previousAdded: 1, total: 40 },
    });
  });

  it("turns the function's refusals into readable errors", async () => {
    await rejectsWith(
      getDashboardSummary(
        client({ error: { code: "22023", message: "to: on or after from" } }).client,
        "t-1",
        query,
      ),
      (e) => e.code === "VALIDATION_FAILED" && e.message === "To: on or after from.",
    );
    await rejectsWith(
      getDashboardSummary(
        client({
          error: { code: "42501", message: "you may not see reports for that branch" },
        }).client,
        "t-1",
        query,
      ),
      (e) => e.code === "FORBIDDEN",
    );
  });

  it("refuses a shape it doesn't know", async () => {
    await rejectsWith(
      getDashboardSummary(client({ data: { ...row, sales: null } }).client, "t-1", query),
      (e) => e.code === "INTERNAL",
    );
  });
});
