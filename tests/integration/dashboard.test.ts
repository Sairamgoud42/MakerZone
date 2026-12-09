/**
 * Task 8.2: the dashboard's figures through the real API and PostgREST.
 * (Branch scope, local days, the period before and each role are covered by pgTAP 062.)
 *
 *   Tara owns "Fern" (Growth, with Reports & Analytics): Asha did Priya's
 *   massage an hour ago; it is billed and part paid. Uma owns "Umas" (Starter).
 */
import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as postAppointmentInvoice } from "@/app/api/v1/appointments/[id]/invoice/route";
import { POST as postCustomer } from "@/app/api/v1/customers/route";
import { POST as recordPayments } from "@/app/api/v1/invoices/[id]/payments/route";
import { GET as getDashboard } from "@/app/api/v1/reports/dashboard/route";
import { POST as postService } from "@/app/api/v1/services/route";
import { POST as postStaff } from "@/app/api/v1/staff/route";
import type { AppointmentInvoice } from "@/modules/appointments";
import { addDays, todayIn, type DashboardSummary } from "@/modules/reporting";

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

describe.skipIf(!INTEGRATION)("dashboard figures", () => {
  let tara: TestUser, uma: TestUser;
  let fern: string, umas: string, main: string;
  let invoice: AppointmentInvoice;
  // Yesterday and today on the business's clock, so the visit an hour ago is in.
  const today = todayIn("Asia/Kolkata");
  const yesterday = addDays(today, -1);

  const as = (user: TestUser = tara, tenantId = fern) => ({ token: user.token, tenantId });
  const created = async (res: Awaited<ReturnType<typeof call>>) => {
    expect(res.status).toBe(201);
    return res.json.id as string;
  };
  const dashboard = (query: string, user?: TestUser, tenantId?: string) =>
    call(getDashboard, `/api/v1/reports/dashboard${query}`, as(user, tenantId));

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

  it("counts what was invoiced, collected and is due, the visit and the new customer", async () => {
    const res = await dashboard(`?from=${yesterday}&to=${today}`);
    expect(res.status).toBe(200);
    const summary = res.json as unknown as DashboardSummary;
    expect(summary).toMatchObject({
      from: yesterday,
      to: today,
      previousFrom: addDays(today, -3),
      previousTo: addDays(today, -2),
      sales: {
        invoiced: invoice.grandTotal,
        invoices: 1,
        collected: 500,
        due: invoice.grandTotal - 500,
        dueInvoices: 1,
        previous: { invoiced: 0, invoices: 0, collected: 0 },
      },
      appointments: { booked: 1, completed: 1, noShows: 0, cancelled: 0, upcoming: 0 },
      customers: { added: 1, previousAdded: 0, total: 1 },
    });
    expect(summary.sales.days).toEqual([
      { date: yesterday, invoiced: 0, collected: 0 },
      { date: today, invoiced: invoice.grandTotal, collected: 500 },
    ]);
  });

  it("narrows to a branch of the caller's, and no other", async () => {
    const own = await dashboard(`?from=${today}&to=${today}&branchId=${main}`);
    expect(own.status).toBe(200);
    expect((own.json as unknown as DashboardSummary).sales.invoiced).toBe(invoice.grandTotal);

    const other = await dashboard(`?from=${today}&to=${today}&branchId=${randomUUID()}`);
    expect(other.status).toBe(403);
    expect(other.json.error?.code).toBe("FORBIDDEN");
  });

  it("asks for a period that ends after it starts, of at most 366 days", async () => {
    const backwards = await dashboard(`?from=${today}&to=${yesterday}`);
    expect(backwards.status).toBe(422);
    expect(backwards.json.error?.code).toBe("VALIDATION_FAILED");
    const long = await dashboard(`?from=${addDays(today, -366)}&to=${today}`);
    expect(long.status).toBe(422);
    const missing = await dashboard("");
    expect(missing.status).toBe(422);
  });

  it("is Fern's own: not another business's, not through PostgREST", async () => {
    const res = await dashboard(`?from=${today}&to=${today}`, uma);
    expect(res.status).toBe(403);
    expect(res.json.error?.code).toBe("NOT_A_MEMBER");
    const direct = await userClient(uma.token).rpc("dashboard_summary", {
      p_tenant_id: fern,
      p_from: today,
      p_to: today,
    });
    expect(direct.error?.code).toBe("42501");
  });

  it("needs Reports & Analytics in the plan", async () => {
    const res = await dashboard(`?from=${today}&to=${today}`, uma, umas);
    expect(res.status).toBe(403);
    expect(res.json.error?.code).toBe("MODULE_NOT_ENTITLED");
  });
});
