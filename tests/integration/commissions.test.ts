/**
 * Task 11.3: staff commissions through the real API and PostgREST: a rule, a
 * bill paid, what it earned, and taking it back. (The rules are covered by
 * pgTAP 085.)
 *
 *   Mia owns "Lotus" (Professional: Salon) with Cut and Asha. Noor owns "Bare"
 *   on Starter, which has no Salon.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { DELETE as deleteRule, PATCH as patchRule } from "@/app/api/v1/commission-rules/[id]/route";
import { GET as getRules, POST as postRule } from "@/app/api/v1/commission-rules/route";
import { GET as getCommissions } from "@/app/api/v1/commissions/route";
import { POST as postCancel } from "@/app/api/v1/invoices/[id]/cancel/route";
import { POST as postPayments } from "@/app/api/v1/invoices/[id]/payments/route";
import { POST as postInvoice } from "@/app/api/v1/invoices/route";
import { POST as postService } from "@/app/api/v1/services/route";
import { todayIn } from "@/modules/reporting";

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

describe.skipIf(!INTEGRATION)("commissions", () => {
  let mia: TestUser, noor: TestUser;
  let lotus: string, bare: string, main: string, cut: string, asha: string;

  const provision = async (user: TestUser, name: string, plan: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(`comm-${name.toLowerCase()}`),
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "salon",
      p_plan_key: plan,
    });
    if (created.error) throw created.error;
    return created.data;
  };
  const as = (user: TestUser, tenantId: string) => ({ token: user.token, tenantId });
  const post = (body: unknown) =>
    call(postRule, "/api/v1/commission-rules", { ...as(mia, lotus), method: "POST", body });
  const report = async () => {
    const today = todayIn("Asia/Kolkata");
    const response = await call(
      getCommissions,
      `/api/v1/commissions?from=${today}&to=${today}`,
      as(mia, lotus),
    );
    expect(response.status).toBe(200);
    return response.json;
  };

  beforeAll(async () => {
    [mia, noor] = await Promise.all([createUser("mia-comm"), createUser("noor-comm")]);
    [lotus, bare] = await Promise.all([
      provision(mia, "Lotus", "professional"),
      provision(noor, "Bare", "starter"),
    ]);
    const admin = adminClient();
    const branch = await admin
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", lotus)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;
    const staff = await admin
      .from("staff")
      .insert({ tenant_id: lotus, display_name: "Asha" })
      .select("id")
      .single();
    if (staff.error) throw staff.error;
    asha = staff.data.id;
    const service = await call(postService, "/api/v1/services", {
      ...as(mia, lotus),
      method: "POST",
      body: { name: "Cut", durationMin: "30", price: "500" },
    });
    expect(service.status).toBe(201);
    cut = service.json.id as string;
  });

  it("earns when a bill is paid, by the rule that fits best", async () => {
    expect((await post({ appliesTo: "services", rateType: "percent", rate: "10" })).status).toBe(
      201,
    );
    const own = await post({
      staffId: asha,
      appliesTo: "service",
      serviceId: cut,
      rateType: "percent",
      rate: 20,
    });
    expect(own.status).toBe(201);
    expect(own.json).toMatchObject({ staffId: asha, serviceId: cut, rate: 20 });
    expect((await post({ appliesTo: "services", rateType: "amount", rate: 5 })).status).toBe(409);

    const bill = await call(postInvoice, "/api/v1/invoices", {
      ...as(mia, lotus),
      method: "POST",
      body: { branchId: main, lines: [{ serviceId: cut, staffId: asha }] },
    });
    expect(bill.status).toBe(201);
    expect(await report()).toMatchObject({ rows: [], totals: { amount: 0 } });
    const id = bill.json.id as string;
    const paid = await call(postPayments, `/api/v1/invoices/${id}/payments`, {
      ...as(mia, lotus),
      method: "POST",
      params: { id },
      body: { payments: [{ method: "cash", amount: 500 }] },
    });
    expect(paid.status).toBe(201);
    expect(await report()).toMatchObject({
      rows: [{ staffId: asha, name: "Asha", items: 1, base: 500, amount: 100 }],
      lines: [{ entry: "earned", description: "Cut", rate: 20, amount: 100 }],
    });
  });

  it("changes and removes rules", async () => {
    const rules = (await call(getRules, "/api/v1/commission-rules", as(mia, lotus))).json.data as {
      id: string;
      staffId: string | null;
    }[];
    const { id } = rules.find((r) => r.staffId === asha)!;
    const one = { ...as(mia, lotus), params: { id } };
    const patched = await call(patchRule, `/api/v1/commission-rules/${id}`, {
      ...one,
      method: "PATCH",
      body: { rate: 25 },
    });
    expect(patched.json).toMatchObject({ staffId: asha, rate: 25 });
    expect(await report()).toMatchObject({ totals: { amount: 100 } });
    const remove = () =>
      call(deleteRule, `/api/v1/commission-rules/${id}`, { ...one, method: "DELETE" });
    expect((await remove()).status).toBe(204);
    expect((await remove()).status).toBe(404);
  });

  it("takes back what a cancelled free bill earned", async () => {
    expect(
      (await post({ staffId: asha, appliesTo: "services", rateType: "amount", rate: 30 })).status,
    ).toBe(201);
    const bill = await call(postInvoice, "/api/v1/invoices", {
      ...as(mia, lotus),
      method: "POST",
      body: { branchId: main, lines: [{ serviceId: cut, staffId: asha, unitPrice: 0 }] },
    });
    expect(bill.status).toBe(201);
    expect(await report()).toMatchObject({ totals: { amount: 130 } });
    const id = bill.json.id as string;
    const cancelled = await call(postCancel, `/api/v1/invoices/${id}/cancel`, {
      ...as(mia, lotus),
      method: "POST",
      params: { id },
      body: { reason: "Mistake" },
    });
    expect(cancelled.status).toBeLessThan(300);
    expect(await report()).toMatchObject({ totals: { earned: 130, reversed: 30, amount: 100 } });
  });

  it("is refused without the Salon module, and across businesses", async () => {
    const rules = (tenantId: string) =>
      call(getRules, "/api/v1/commission-rules", as(noor, tenantId));
    expect((await rules(bare)).status).toBe(403);
    expect((await rules(lotus)).status).toBe(403);
  });
});
