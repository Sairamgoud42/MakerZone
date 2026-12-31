/**
 * Reports as PDFs (FR-RPT-07): real PDFs from report fixtures (fonts from
 * src/services/pdf/fonts); the database is mocked. Text inside a PDF is
 * compressed, so these check the heading handed to the layout, the page
 * size and count, the fonts and the document's metadata.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { formatReportCell, PDF_MAX_ROWS, reportDocument } from "../pdf/report-document";
import { exportReport } from "./reports";

vi.mock("../pdf/report-document", async (original) => {
  const actual = await original<typeof import("../pdf/report-document")>();
  return { ...actual, reportDocument: vi.fn(actual.reportDocument) };
});

type Reply = { data?: unknown; error?: unknown };

/** Functions answer by name; tables (read with .maybeSingle()) by table name. */
function client(rpcs: Record<string, Reply>, tables: Record<string, Reply> = {}) {
  const rpc = vi.fn(async (fn: string) => ({
    data: rpcs[fn]?.data ?? null,
    error: rpcs[fn]?.error ?? null,
  }));
  const filters: Record<string, [string, unknown][]> = {};
  const from = vi.fn((table: string) => {
    filters[table] = [];
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        filters[table].push([column, value]);
        return query;
      },
      maybeSingle: async () => ({
        data: tables[table]?.data ?? null,
        error: tables[table]?.error ?? null,
      }),
    };
    return query;
  });
  return { rpc, from, filters, client: { rpc, from } as unknown as SupabaseClient<Database> };
}

const query = { from: "2026-12-01", to: "2026-12-31", interval: "day" as const };
const now = new Date("2026-12-31T09:45:00Z");

const sales = {
  from: "2026-12-01",
  to: "2026-12-31",
  interval: "day",
  periods: [
    { period: "2026-12-01", invoices: 2, invoiced: 1770, discount: 100, tax: 270, collected: 1770 },
  ],
  methods: [{ method: "upi", payments: 2, amount: 1770 }],
  branches: [
    { branch_id: "b-1", name: "Main", invoices: 2, invoiced: 1770, collected: 1770, due: 0 },
  ],
  totals: {
    invoices: 2,
    invoiced: 1770,
    discount: 100,
    tax: 270,
    collected: 1770,
    due: 0,
    cancelled: 0,
    cancelled_amount: 0,
  },
};

const staff = {
  from: "2026-12-01",
  to: "2026-12-31",
  rows: [
    {
      staff_id: "s-1",
      name: "Asha",
      is_active: true,
      appointments: 2,
      services: 1,
      no_shows: 0,
      billed: 1180,
      booked_minutes: 90,
      working_minutes: 480,
    },
  ],
};

const customers = (n: number) => ({
  from: "2026-12-01",
  to: "2026-12-31",
  summary: { added: n, visiting: n, new: n, returning: 0 },
  top: Array.from({ length: n }, (_, i) => ({
    customer_id: `c-${i}`,
    name: `Customer ${i}`,
    phone: "+919876543210",
    visits: 1,
    invoices: 1,
    spent: 500,
    last_at: "2026-12-01",
  })),
});

const text = (body: Uint8Array | string) => Buffer.from(body as Uint8Array).toString("latin1");
const pageCount = (pdf: string) => Number(/\/Type \/Pages[^>]*?\/Count (\d+)/.exec(pdf)?.[1] ?? 0);
/** The first page's width and height in points (A4: 595 × 842). */
const pageSize = (pdf: string) => {
  const box = /\/MediaBox \[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/.exec(pdf);
  return box ? [Math.round(Number(box[1])), Math.round(Number(box[2]))] : null;
};
const SETTINGS = { tenant_settings: { data: { currency: "INR", timezone: "Asia/Kolkata" } } };

describe("exportReport as PDF", () => {
  it("lays the report out under the business's name, dates and branch", async () => {
    const c = client(
      { report_sales: { data: sales }, record_report_export: {} },
      { ...SETTINGS, tenant_branches: { data: { name: "Indiranagar" } } },
    );
    const file = await exportReport(
      c.client,
      "t-1",
      "sales",
      { ...query, branchId: "b-1" },
      "pdf",
      { businessName: "Glow Salon", now },
    );
    expect(c.rpc).toHaveBeenLastCalledWith(
      "record_report_export",
      expect.objectContaining({
        p_report: "sales",
        p_format: "pdf",
        p_rows: 1,
        p_branch_id: "b-1",
      }),
    );
    expect(c.filters.tenant_branches).toEqual([
      ["tenant_id", "t-1"],
      ["id", "b-1"],
    ]);
    expect(vi.mocked(reportDocument).mock.lastCall?.[0]).toEqual({
      businessName: "Glow Salon",
      title: "Sales report",
      period: "1–31 December 2026",
      scope: "Indiranagar",
      generated: "31 December 2026 at 3:15 pm",
      currency: "INR",
    });

    expect(file.fileName).toBe("sales-2026-12-01-to-2026-12-31.pdf");
    expect(file.contentType).toBe("application/pdf");
    const pdf = text(file.body);
    expect(pdf.startsWith("%PDF-")).toBe(true);
    expect(pageCount(pdf)).toBe(1);
    // A4 portrait; Noto Sans (the ₹ sign), never a standard font.
    expect(pageSize(pdf)).toEqual([595, 842]);
    expect(pdf).toMatch(/\/BaseFont \/[A-Z]{6}\+NotoSans-Regular/);
    expect(pdf).not.toMatch(/\/BaseFont \/Helvetica/);
    // The business's own document (author, creator, producer): no MakerZone
    // or react-pdf in it (white label).
    expect(pdf.match(/\(Glow Salon\)/g)).toHaveLength(3);
    expect(pdf).not.toMatch(/MakerZone|react-pdf/);
  });

  it("turns a wide table sideways, and reads every branch without a lookup", async () => {
    const c = client({ report_staff: { data: staff }, record_report_export: {} }, SETTINGS);
    const file = await exportReport(c.client, "t-1", "staff", query, "pdf", {
      businessName: "Glow Salon",
      now,
    });
    expect(c.from).toHaveBeenCalledTimes(1);
    expect(vi.mocked(reportDocument).mock.lastCall?.[0]).toMatchObject({ scope: "All branches" });
    expect(pageSize(text(file.body))).toEqual([842, 595]);
  });

  it("continues on more pages, and stops a table at its limit", async () => {
    const c = client({ report_customers: { data: customers(1200) }, record_report_export: {} });
    const file = await exportReport(c.client, "t-1", "customers", query, "pdf", {
      businessName: "Glow Salon",
      now,
    });
    expect(file.rows).toBe(1200);
    const pdf = text(file.body);
    expect(pageCount(pdf)).toBeGreaterThan(10);
    // Without settings: rupees and India's time.
    expect(vi.mocked(reportDocument).mock.lastCall?.[0]).toMatchObject({ currency: "INR" });
    expect(PDF_MAX_ROWS).toBe(1000);
  }, 60_000);

  it("gives no file when the settings can't be read", async () => {
    const c = client(
      { report_sales: { data: sales }, record_report_export: {} },
      { tenant_settings: { error: { code: "42501", message: "permission denied" } } },
    );
    await expect(
      exportReport(c.client, "t-1", "sales", query, "pdf", { businessName: "Glow Salon", now }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("formatReportCell", () => {
  it("writes each kind of column", () => {
    expect(formatReportCell(123456.5, "money", "INR")).toBe("₹1,23,456.50");
    expect(formatReportCell(1234567, "count", "INR")).toBe("12,34,567");
    expect(formatReportCell(1.5, "hours", "INR")).toBe("1.5");
    expect(formatReportCell(18.8, "percent", "INR")).toBe("18.8%");
    expect(formatReportCell("+91 98765 43210", "text", "INR")).toBe("+91 98765 43210");
    expect(formatReportCell(null, "percent", "INR")).toBe("");
    expect(formatReportCell(undefined, "money", "INR")).toBe("");
  });
});
