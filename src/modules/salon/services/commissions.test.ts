import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { commissionSheets, exportCommissions, getCommissionReport } from "./commissions";

const client = (replies: Record<string, { data?: unknown; error?: unknown }>) => {
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    void args;
    return { data: replies[fn]?.data ?? null, error: replies[fn]?.error ?? null };
  });
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

const query = { from: "2026-12-01", to: "2026-12-31" };
const totals = { items: 1, base: 500, earned: 200, reversed: 100, amount: 100 };
const reply = {
  ...query,
  rows: [{ staff_id: "st-1", name: "Bina", is_active: false, ...totals }],
  totals,
  lines: [
    {
      id: "e-1",
      date: "2026-12-07",
      entry: "reversed",
      staff_id: "st-1",
      name: "Bina",
      invoice_id: "i-1",
      invoice_number: "INV/1",
      description: "Cut",
      qty: 1,
      base: -500,
      rate_type: "percent",
      rate: 20,
      amount: -100,
    },
  ],
};

describe("getCommissionReport", () => {
  it("reads the report", async () => {
    const { client: c, rpc } = client({ report_commissions: { data: reply } });
    const report = await getCommissionReport(c, "t-1", { ...query, staffId: "st-1" }, { lines: 5 });
    expect(report.rows).toEqual([{ staffId: "st-1", name: "Bina", isActive: false, ...totals }]);
    expect(report.lines[0]).toMatchObject({
      staffId: "st-1",
      invoiceNumber: "INV/1",
      rateType: "percent",
      amount: -100,
    });
    expect(rpc).toHaveBeenCalledWith(
      "report_commissions",
      expect.objectContaining({ p_staff_id: "st-1", p_limit: 5 }),
    );
  });

  it("refuses an unexpected shape", async () => {
    const { client: c } = client({ report_commissions: { data: { rows: [] } } });
    await expect(getCommissionReport(c, "t-1", query)).rejects.toSatisfy(
      (e: unknown) => isAppError(e) && e.code === "INTERNAL",
    );
  });

  it("explains a branch they may not see", async () => {
    const { client: c } = client({
      report_commissions: {
        error: { code: "42501", message: "you may not see commissions for that branch" },
      },
    });
    await expect(getCommissionReport(c, "t-1", query)).rejects.toSatisfy(
      (e: unknown) =>
        isAppError(e) &&
        e.code === "FORBIDDEN" &&
        e.message === "You can't see commissions for that branch.",
    );
  });
});

describe("exporting", () => {
  it("lays out the totals, then the lines", async () => {
    const { client: c } = client({ report_commissions: { data: reply } });
    const [staff, lines] = commissionSheets(await getCommissionReport(c, "t-1", query));
    expect(staff.rows).toEqual([
      ["Staff", "Items", "Sales before GST", "Earned", "Taken back", "Commission"],
      ["Bina (inactive)", 1, 500, 200, 100, 100],
      ["Total", 1, 500, 200, 100, 100],
    ]);
    expect(lines.rows[1]).toEqual(["Bina", "2026-12-07", "INV/1", "Cut", 1, -500, "20%", -100]);
  });

  it("audits a CSV of the totals", async () => {
    const { client: c, rpc } = client({ report_commissions: { data: reply } });
    const file = await exportCommissions(c, "t-1", query, "csv");
    expect(file.fileName).toBe("commissions-2026-12-01-to-2026-12-31.csv");
    expect(rpc).toHaveBeenCalledWith(
      "record_commission_export",
      expect.objectContaining({ p_format: "csv", p_rows: 1 }),
    );
  });

  it("gives no file when the download isn't allowed", async () => {
    const { client: c } = client({
      report_commissions: { data: reply },
      record_commission_export: { error: { code: "42501", message: "you are not allowed" } },
    });
    await expect(exportCommissions(c, "t-1", query, "csv")).rejects.toSatisfy(
      (e: unknown) => isAppError(e) && e.code === "FORBIDDEN",
    );
  });
});
