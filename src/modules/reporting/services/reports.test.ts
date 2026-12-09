import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { exportReport, getReport, reportSheets } from "./reports";

type Reply = { data?: unknown; error?: unknown };

/** A client whose functions answer by name. */
const client = (replies: Record<string, Reply>) => {
  const rpc = vi.fn(async (fn: string) => ({
    data: replies[fn]?.data ?? null,
    error: replies[fn]?.error ?? null,
  }));
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

const query = { from: "2026-12-01", to: "2026-12-02", interval: "day" as const };

const sales = {
  from: "2026-12-01",
  to: "2026-12-02",
  interval: "day",
  periods: [
    { period: "2026-12-01", invoices: 2, invoiced: 1770, discount: 100, tax: 270, collected: 1000 },
    { period: "2026-12-02", invoices: 0, invoiced: 0, discount: 0, tax: 0, collected: 770 },
  ],
  methods: [
    { method: "upi", payments: 2, amount: 1270 },
    { method: "cash", payments: 1, amount: 500 },
  ],
  branches: [
    {
      branch_id: "b-1",
      name: "Main",
      invoices: 2,
      invoiced: 1770,
      collected: 1770,
      due: 0,
    },
  ],
  totals: {
    invoices: 2,
    invoiced: 1770,
    discount: 100,
    tax: 270,
    collected: 1770,
    due: 0,
    cancelled: 1,
    cancelled_amount: 500,
  },
};

const counts = { booked: 3, completed: 1, cancelled: 1, no_shows: 1, online: 2 };
const appointments = {
  from: "2026-12-01",
  to: "2026-12-02",
  interval: "day",
  periods: [
    { period: "2026-12-01", ...counts },
    { period: "2026-12-02", booked: 0, completed: 0, cancelled: 0, no_shows: 0, online: 0 },
  ],
  branches: [{ branch_id: "b-1", name: "Main", ...counts }],
  totals: counts,
};

const staff = {
  from: "2026-12-01",
  to: "2026-12-02",
  rows: [
    {
      staff_id: "s-1",
      name: "Asha",
      is_active: true,
      appointments: 2,
      services: 1,
      no_shows: 1,
      billed: 1180,
      booked_minutes: 90,
      working_minutes: 480,
    },
    {
      staff_id: "s-2",
      name: "Ravi",
      is_active: false,
      appointments: 0,
      services: 0,
      no_shows: 0,
      billed: 0,
      booked_minutes: 0,
      working_minutes: 0,
    },
  ],
};

const services = {
  from: "2026-12-01",
  to: "2026-12-02",
  rows: [
    { service_id: "sv-1", name: "Haircut", booked: 2, done: 1, sold: 1, billed: 590 },
    { service_id: null, name: null, booked: 0, done: 0, sold: 2.5, billed: 250 },
  ],
};

const customers = {
  from: "2026-12-01",
  to: "2026-12-02",
  summary: { added: 1, visiting: 2, new: 1, returning: 1 },
  top: [
    {
      customer_id: "c-1",
      name: "Meera",
      phone: "+919876543210",
      visits: 1,
      invoices: 1,
      spent: 1180,
      last_at: "2026-12-01",
    },
  ],
};

describe("getReport", () => {
  it("asks for the dates, branch and split, and maps sales", async () => {
    const c = client({ report_sales: { data: sales } });
    const report = await getReport(c.client, "t-1", "sales", { ...query, branchId: "b-1" });
    expect(c.rpc).toHaveBeenCalledWith("report_sales", {
      p_tenant_id: "t-1",
      p_from: "2026-12-01",
      p_to: "2026-12-02",
      p_branch_id: "b-1",
      p_interval: "day",
    });
    expect(report.branches).toEqual([
      { branchId: "b-1", name: "Main", invoices: 2, invoiced: 1770, collected: 1770, due: 0 },
    ]);
    expect(report.totals).toEqual({
      invoices: 2,
      invoiced: 1770,
      discount: 100,
      tax: 270,
      collected: 1770,
      due: 0,
      cancelled: 1,
      cancelledAmount: 500,
    });
    expect(report.periods).toEqual(sales.periods);
  });

  it("maps appointments, staff and services", async () => {
    const c = client({
      report_appointments: { data: appointments },
      report_staff: { data: staff },
      report_services: { data: services },
    });
    const a = await getReport(c.client, "t-1", "appointments", query);
    expect(a.totals).toEqual({ booked: 3, completed: 1, cancelled: 1, noShows: 1, online: 2 });
    expect(a.branches[0]).toEqual({ branchId: "b-1", name: "Main", ...a.totals });

    const s = await getReport(c.client, "t-1", "staff", query);
    expect(c.rpc).toHaveBeenCalledWith("report_staff", {
      p_tenant_id: "t-1",
      p_from: "2026-12-01",
      p_to: "2026-12-02",
      p_branch_id: undefined,
    });
    expect(s.rows[0]).toEqual({
      staffId: "s-1",
      name: "Asha",
      isActive: true,
      appointments: 2,
      services: 1,
      noShows: 1,
      billed: 1180,
      bookedMinutes: 90,
      workingMinutes: 480,
    });

    const sv = await getReport(c.client, "t-1", "services", query);
    expect(sv.rows[1]).toEqual({
      serviceId: null,
      name: null,
      booked: 0,
      done: 0,
      sold: 2.5,
      billed: 250,
    });
  });

  it("lists the top 20 customers unless told", async () => {
    const c = client({ report_customers: { data: customers } });
    const report = await getReport(c.client, "t-1", "customers", query);
    expect(c.rpc).toHaveBeenCalledWith("report_customers", {
      p_tenant_id: "t-1",
      p_from: "2026-12-01",
      p_to: "2026-12-02",
      p_branch_id: undefined,
      p_limit: 20,
    });
    expect(report.summary).toEqual(customers.summary);
    expect(report.top[0]).toEqual({
      customerId: "c-1",
      name: "Meera",
      phone: "+919876543210",
      visits: 1,
      invoices: 1,
      spent: 1180,
      lastAt: "2026-12-01",
    });
  });

  it("turns the functions' refusals into readable errors", async () => {
    await rejectsWith(
      getReport(
        client({ report_staff: { error: { code: "22023", message: "to: on or after from" } } })
          .client,
        "t-1",
        "staff",
        query,
      ),
      (e) => e.code === "VALIDATION_FAILED" && e.message === "To: on or after from.",
    );
    await rejectsWith(
      getReport(
        client({ report_customers: { error: { code: "42501", message: "permission denied" } } })
          .client,
        "t-1",
        "customers",
        query,
      ),
      (e) => e.code === "FORBIDDEN",
    );
  });

  it("refuses a shape it doesn't know", async () => {
    await rejectsWith(
      getReport(
        client({ report_sales: { data: { ...sales, totals: null } } }).client,
        "t-1",
        "sales",
        query,
      ),
      (e) => e.code === "INTERNAL",
    );
  });
});

describe("reportSheets", () => {
  it("lays sales out by day with a total, then methods and branches", async () => {
    const report = await getReport(
      client({ report_sales: { data: sales } }).client,
      "t-1",
      "sales",
      query,
    );
    const sheets = reportSheets("sales", report);
    expect(sheets.map((s) => s.name)).toEqual(["Sales by day", "Payment methods", "Branches"]);
    expect(sheets[0].rows).toEqual([
      ["Day", "Invoices", "Invoiced", "Discounts", "Tax", "Collected"],
      ["2026-12-01", 2, 1770, 100, 270, 1000],
      ["2026-12-02", 0, 0, 0, 0, 770],
      ["Total", 2, 1770, 100, 270, 1770],
    ]);
    expect(sheets[1].rows).toEqual([
      ["Method", "Payments", "Amount"],
      ["UPI", 2, 1270],
      ["Cash", 1, 500],
    ]);
    expect(sheets.every((s) => s.header)).toBe(true);
  });

  it("writes months as YYYY-MM", async () => {
    const monthly = {
      ...appointments,
      interval: "month",
      periods: [{ period: "2026-12-01", ...counts }],
    };
    const report = await getReport(
      client({ report_appointments: { data: monthly } }).client,
      "t-1",
      "appointments",
      { ...query, interval: "month" },
    );
    const [byMonth] = reportSheets("appointments", report);
    expect(byMonth.name).toBe("Appointments by month");
    expect(byMonth.rows[0]).toEqual([
      "Month",
      "Booked",
      "Completed",
      "Cancelled",
      "No-shows",
      "Online",
    ]);
    expect(byMonth.rows[1]).toEqual(["2026-12", 3, 1, 1, 1, 2]);
  });

  it("gives staff hours and how busy, marking who has left", async () => {
    const report = await getReport(
      client({ report_staff: { data: staff } }).client,
      "t-1",
      "staff",
      query,
    );
    const [sheet] = reportSheets("staff", report);
    expect(sheet.rows.slice(1)).toEqual([
      ["Asha", 2, 1, 1, 1180, 1.5, 8, 18.8],
      ["Ravi (inactive)", 0, 0, 0, 0, 0, 0, null],
    ]);
  });

  it("names items typed on invoices, and formats phones", async () => {
    const c = client({
      report_services: { data: services },
      report_customers: { data: customers },
    });
    const [s] = reportSheets("services", await getReport(c.client, "t-1", "services", query));
    expect(s.rows[2]).toEqual(["Other items", 0, 0, 2.5, 250]);
    const [top, summary] = reportSheets(
      "customers",
      await getReport(c.client, "t-1", "customers", query),
    );
    expect(top.rows[1]).toEqual(["Meera", "+91 98765 43210", 1, 1, 1180, "2026-12-01"]);
    expect(summary.rows).toContainEqual(["Returning", 1]);
  });
});

describe("exportReport", () => {
  it("records the download, then gives the main table as CSV", async () => {
    const c = client({ report_customers: { data: customers }, record_report_export: {} });
    const file = await exportReport(
      c.client,
      "t-1",
      "customers",
      { ...query, branchId: "b-1" },
      "csv",
    );
    expect(c.rpc).toHaveBeenNthCalledWith(
      1,
      "report_customers",
      expect.objectContaining({ p_limit: 5000 }),
    );
    expect(c.rpc).toHaveBeenNthCalledWith(2, "record_report_export", {
      p_tenant_id: "t-1",
      p_report: "customers",
      p_format: "csv",
      p_from: "2026-12-01",
      p_to: "2026-12-02",
      p_rows: 1,
      p_branch_id: "b-1",
    });
    expect(file.fileName).toBe("customers-2026-12-01-to-2026-12-02.csv");
    expect(file.contentType).toContain("text/csv");
    expect(file.rows).toBe(1);
    expect(String(file.body).split("\r\n").slice(0, 2)).toEqual([
      "﻿Customer,Phone,Visits,Invoices,Spent,Last seen",
      // A cell starting "+" could run as a formula: the guard quotes it.
      "Meera,'+91 98765 43210,1,1,1180,2026-12-01",
    ]);
  });

  it("counts the main table's rows without its total, and builds an Excel file", async () => {
    const c = client({ report_sales: { data: sales }, record_report_export: {} });
    const file = await exportReport(c.client, "t-1", "sales", query, "xlsx");
    expect(c.rpc).toHaveBeenLastCalledWith(
      "record_report_export",
      expect.objectContaining({ p_report: "sales", p_format: "xlsx", p_rows: 2 }),
    );
    expect(file.fileName).toBe("sales-2026-12-01-to-2026-12-02.xlsx");
    // An Excel file is a zip: it starts "PK".
    expect(Array.from((file.body as Uint8Array).slice(0, 2))).toEqual([0x50, 0x4b]);
  });

  it("gives no file when the download is refused", async () => {
    await rejectsWith(
      exportReport(
        client({
          report_staff: { data: staff },
          record_report_export: { error: { code: "42501", message: "permission denied" } },
        }).client,
        "t-1",
        "staff",
        query,
        "csv",
      ),
      (e) => e.code === "FORBIDDEN",
    );
  });
});
