/**
 * Task 8.3: reports and their downloads through the real API and PostgREST.
 * (Branch scope, local days, working hours, new and returning customers, each
 * role and the download's audit are covered by pgTAP 063.)
 *
 *   Tara owns "Fern" (Growth, with Reports & Analytics): Asha did Priya's
 *   massage an hour ago; it is billed and part paid in cash. Uma owns "Umas"
 *   (Starter).
 */
import { randomUUID } from "node:crypto";

import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as postAppointmentInvoice } from "@/app/api/v1/appointments/[id]/invoice/route";
import { POST as postCustomer } from "@/app/api/v1/customers/route";
import { POST as recordPayments } from "@/app/api/v1/invoices/[id]/payments/route";
import { GET as exportReport } from "@/app/api/v1/reports/[report]/export/route";
import { GET as getReport } from "@/app/api/v1/reports/[report]/route";
import { POST as postService } from "@/app/api/v1/services/route";
import { POST as postStaff } from "@/app/api/v1/staff/route";
import type { AppointmentInvoice } from "@/modules/appointments";
import {
  addDays,
  todayIn,
  type AppointmentsReport,
  type CustomersReport,
  type SalesReport,
  type ServicesReport,
  type StaffReport,
} from "@/modules/reporting";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  slug,
  userClient,
  type TestUser,
} from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

describe.skipIf(!INTEGRATION)("reports", () => {
  let tara: TestUser, uma: TestUser;
  let fern: string, umas: string, main: string;
  let invoice: AppointmentInvoice;
  // Yesterday and today on the business's clock, so the visit an hour ago is in.
  const today = todayIn("Asia/Kolkata");
  const yesterday = addDays(today, -1);
  const period = `from=${yesterday}&to=${today}`;

  const as = (user: TestUser = tara, tenantId = fern) => ({ token: user.token, tenantId });
  const created = async (res: Awaited<ReturnType<typeof call>>) => {
    expect(res.status).toBe(201);
    return res.json.id as string;
  };
  const report = (name: string, query: string, user?: TestUser, tenantId?: string) =>
    call(getReport, `/api/v1/reports/${name}?${query}`, {
      ...as(user, tenantId),
      params: { report: name },
    });
  /** The download as a Response, for its bytes. */
  const download = (name: string, query: string, user: TestUser = tara, tenantId = fern) =>
    (exportReport as (r: Request, c: unknown) => Promise<Response>)(
      new Request(`http://localhost:3000/api/v1/reports/${name}/export?${query}`, {
        headers: { authorization: `Bearer ${user.token}`, "x-tenant-id": tenantId },
      }),
      { params: Promise.resolve({ report: name }) },
    );

  beforeAll(async () => {
    [tara, uma] = await Promise.all([createUser("tara"), createUser("uma")]);
    const [f, u] = await Promise.all([
      userClient(tara.token).rpc("provision_tenant", {
        p_slug: slug("fern"),
        p_legal_name: "Fern",
        p_display_name: "Fern",
        p_business_type: "salon",
        p_plan_key: "growth",
      }),
      userClient(uma.token).rpc("provision_tenant", {
        p_slug: slug("umas"),
        p_legal_name: "Umas",
        p_display_name: "Umas",
        p_business_type: "salon",
      }),
    ]);
    if (f.error || u.error) throw f.error ?? u.error;
    fern = f.data;
    umas = u.data;
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", fern)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;

    const [asha, massage, priya] = await Promise.all([
      created(
        await call(postStaff, "/api/v1/staff", {
          ...as(),
          method: "POST",
          body: { displayName: "Asha", branchIds: [main] },
        }),
      ),
      created(
        await call(postService, "/api/v1/services", {
          ...as(),
          method: "POST",
          body: { name: "Massage", durationMin: "60", price: "1500" },
        }),
      ),
      created(
        await call(postCustomer, "/api/v1/customers", {
          ...as(),
          method: "POST",
          body: { fullName: "Priya" },
        }),
      ),
    ]);

    // Priya's massage an hour ago, written directly (bookings can't be made in
    // the past), billed through the API (which completes it), then part paid.
    const start = new Date(Date.now() - 3_600_000).toISOString();
    const end = new Date(Date.now() - 60_000).toISOString();
    const appointment = await adminClient()
      .from("appointments")
      .insert({
        tenant_id: fern,
        branch_id: main,
        customer_id: priya,
        primary_staff_id: asha,
        start_at: start,
        end_at: end,
        created_by: tara.id,
      })
      .select("id")
      .single();
    if (appointment.error) throw appointment.error;
    const id = appointment.data.id;
    const line = await adminClient().from("appointment_services").insert({
      tenant_id: fern,
      appointment_id: id,
      position: 1,
      service_id: massage,
      staff_id: asha,
      start_at: start,
      end_at: end,
      blocked_start: start,
      blocked_end: end,
      price: 1500,
    });
    if (line.error) throw line.error;
    const billed = await call(postAppointmentInvoice, `/api/v1/appointments/${id}/invoice`, {
      ...as(),
      method: "POST",
      params: { id },
      body: { version: 1 },
    });
    expect(billed.status).toBe(201);
    invoice = billed.json.invoice as AppointmentInvoice;
    const paid = await call(recordPayments, `/api/v1/invoices/${invoice.id}/payments`, {
      ...as(),
      method: "POST",
      params: { id: invoice.id },
      body: { idempotencyKey: randomUUID(), payments: [{ method: "cash", amount: "500" }] },
    });
    expect(paid.status).toBe(201);
  }, 60_000);

  it("reports sales: each day, each payment method and each branch", async () => {
    const res = await report("sales", period);
    expect(res.status).toBe(200);
    const sales = res.json as unknown as SalesReport;
    expect(sales.totals).toEqual({
      invoices: 1,
      invoiced: invoice.grandTotal,
      discount: 0,
      tax: expect.any(Number),
      collected: 500,
      due: invoice.grandTotal - 500,
      cancelled: 0,
      cancelledAmount: 0,
    });
    expect(sales.periods.map((p) => [p.period, p.invoiced, p.collected])).toEqual([
      [yesterday, 0, 0],
      [today, invoice.grandTotal, 500],
    ]);
    expect(sales.methods).toEqual([{ method: "cash", payments: 1, amount: 500 }]);
    expect(sales.branches).toMatchObject([{ branchId: main, invoices: 1, collected: 500 }]);

    const monthly = (await report("sales", `${period}&interval=month`))
      .json as unknown as SalesReport;
    expect(monthly.interval).toBe("month");
    expect(monthly.periods[0].period).toBe(`${yesterday.slice(0, 8)}01`);
    expect(monthly.periods.reduce((sum, p) => sum + p.invoiced, 0)).toBe(invoice.grandTotal);
  });

  it("reports appointments, staff, services and customers", async () => {
    const appointments = (await report("appointments", period))
      .json as unknown as AppointmentsReport;
    expect(appointments.totals).toEqual({
      booked: 1,
      completed: 1,
      cancelled: 0,
      noShows: 0,
      online: 0,
    });

    const staff = (await report("staff", period)).json as unknown as StaffReport;
    expect(staff.rows).toHaveLength(1);
    expect(staff.rows[0]).toMatchObject({
      name: "Asha",
      isActive: true,
      appointments: 1,
      services: 1,
      noShows: 0,
      bookedMinutes: 59,
    });
    // Billed: the line she did, tax in (the invoice may round off).
    expect(Math.abs(staff.rows[0].billed - invoice.grandTotal)).toBeLessThan(1);

    const services = (await report("services", period)).json as unknown as ServicesReport;
    expect(services.rows).toMatchObject([{ name: "Massage", booked: 1, done: 1, sold: 1 }]);

    const customers = (await report("customers", period)).json as unknown as CustomersReport;
    expect(customers.summary).toEqual({ added: 1, visiting: 1, new: 1, returning: 0 });
    expect(customers.top).toMatchObject([
      { name: "Priya", visits: 1, invoices: 1, spent: invoice.grandTotal, lastAt: today },
    ]);
  });

  it("downloads a report as CSV (the main table), Excel or PDF (every table)", async () => {
    const csv = await download("sales", `${period}&format=csv`);
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-disposition")).toBe(
      `attachment; filename="sales-${yesterday}-to-${today}.csv"`,
    );
    expect(csv.headers.get("cache-control")).toBe("private, no-store");
    const lines = (await csv.text()).split("\r\n");
    expect(lines[0]).toBe("Day,Invoices,Invoiced,Discounts,Tax,Collected");
    expect(lines[1]).toBe(`${yesterday},0,0,0,0,0`);
    expect(lines[3]).toMatch(/^Total,1,/);

    const xlsx = await download("customers", `${period}&format=xlsx&branchId=${main}`);
    expect(xlsx.status).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await xlsx.arrayBuffer());
    expect(workbook.worksheets.map((s) => s.name)).toEqual(["Customers", "Summary"]);
    expect(workbook.worksheets[0].getRow(2).getCell(1).value).toBe("Priya");

    // FR-RPT-07: a PDF, named like the others.
    const pdf = await download("sales", `${period}&format=pdf&branchId=${main}`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(pdf.headers.get("content-disposition")).toBe(
      `attachment; filename="sales-${yesterday}-to-${today}.pdf"`,
    );
    const bytes = Buffer.from(await pdf.arrayBuffer());
    expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(bytes.toString("latin1")).toContain("(Fern)");

    const word = await download("sales", `${period}&format=docx`);
    expect(word.status).toBe(422);
  });

  it("asks for a report we have, dates that make sense, and a branch of the caller's", async () => {
    const unknown = await report("payroll", period);
    expect(unknown.status).toBe(422);
    expect(unknown.json.error?.code).toBe("VALIDATION_FAILED");
    const backwards = await report("staff", `from=${today}&to=${yesterday}`);
    expect(backwards.status).toBe(422);
    const interval = await report("sales", `${period}&interval=week`);
    expect(interval.status).toBe(422);
    const other = await report("services", `${period}&branchId=${randomUUID()}`);
    expect(other.status).toBe(403);
    expect(other.json.error?.code).toBe("FORBIDDEN");
  });

  it("is Fern's own, and needs Reports & Analytics in the plan", async () => {
    const outsider = await report("sales", period, uma);
    expect(outsider.status).toBe(403);
    expect(outsider.json.error?.code).toBe("NOT_A_MEMBER");
    const direct = await userClient(uma.token).rpc("report_customers", {
      p_tenant_id: fern,
      p_from: yesterday,
      p_to: today,
    });
    expect(direct.error?.code).toBe("42501");
    const noExport = await userClient(uma.token).rpc("record_report_export", {
      p_tenant_id: fern,
      p_report: "sales",
      p_format: "csv",
      p_from: yesterday,
      p_to: today,
      p_rows: 1,
    });
    expect(noExport.error?.code).toBe("42501");

    const starter = await report("sales", period, uma, umas);
    expect(starter.status).toBe(403);
    expect(starter.json.error?.code).toBe("MODULE_NOT_ENTITLED");
    const starterFile = await download("sales", `${period}&format=csv`, uma, umas);
    expect(starterFile.status).toBe(403);
  });
});
