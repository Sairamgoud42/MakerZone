/**
 * Task 11.2: memberships through the real API and PostgREST: sold, paid for,
 * used on bills, and given back. (The rules are covered by pgTAP 084.)
 *
 *   Mia owns "Lotus" (Professional: Salon) with Facial. Noor owns "Bare" on
 *   Starter, which has no Salon.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as getHeld } from "@/app/api/v1/customers/[id]/memberships/route";
import { POST as postCustomer } from "@/app/api/v1/customers/route";
import { POST as postCancel } from "@/app/api/v1/invoices/[id]/cancel/route";
import { POST as postPayments } from "@/app/api/v1/invoices/[id]/payments/route";
import { POST as postInvoice } from "@/app/api/v1/invoices/route";
import {
  DELETE as deleteMembership,
  GET as getMembership,
  PATCH as patchMembership,
} from "@/app/api/v1/memberships/[id]/route";
import { GET as getMemberships, POST as postMembership } from "@/app/api/v1/memberships/route";
import { POST as postService } from "@/app/api/v1/services/route";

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

describe.skipIf(!INTEGRATION)("memberships", () => {
  let mia: TestUser, noor: TestUser;
  let lotus: string, bare: string, main: string, facial: string, priya: string;

  const provision = async (user: TestUser, name: string, plan: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(name.toLowerCase()),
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
    call(postMembership, "/api/v1/memberships", { ...as(mia, lotus), method: "POST", body });
  const bill = (line: object) =>
    call(postInvoice, "/api/v1/invoices", {
      ...as(mia, lotus),
      method: "POST",
      body: { branchId: main, customerId: priya, lines: [line] },
    });
  const idOf = (response: { json: Record<string, unknown> }) => response.json.id as string;
  const pay = (id: string, payment: object) =>
    call(postPayments, `/api/v1/invoices/${id}/payments`, {
      ...as(mia, lotus),
      method: "POST",
      params: { id },
      body: { payments: [payment] },
    });
  const cancel = (id: string) =>
    call(postCancel, `/api/v1/invoices/${id}/cancel`, {
      ...as(mia, lotus),
      method: "POST",
      params: { id },
      body: { reason: "Mistake" },
    });
  const held = async (query = "") =>
    (
      await call(getHeld, `/api/v1/customers/${priya}/memberships${query}`, {
        ...as(mia, lotus),
        params: { id: priya },
      })
    ).json.data as { id: string; status: string; balance: number | null; uses: unknown[] }[];

  beforeAll(async () => {
    [mia, noor] = await Promise.all([createUser("mia"), createUser("noor")]);
    [lotus, bare] = await Promise.all([
      provision(mia, "Lotus", "professional"),
      provision(noor, "Bare", "starter"),
    ]);
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", lotus)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;
    const service = await call(postService, "/api/v1/services", {
      ...as(mia, lotus),
      method: "POST",
      body: { name: "Facial", durationMin: "60", price: "1000" },
    });
    expect(service.status).toBe(201);
    facial = service.json.id as string;
    const customer = await call(postCustomer, "/api/v1/customers", {
      ...as(mia, lotus),
      method: "POST",
      body: { fullName: "Priya" },
    });
    expect(customer.status).toBe(201);
    priya = customer.json.id as string;
  });

  it("sells sessions, uses them once paid for, and gives them back", async () => {
    const created = await post({
      kind: "sessions",
      name: "Ten",
      price: "8,000",
      validityDays: 365,
      services: [{ serviceId: facial, sessions: 10 }],
    });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({
      kind: "sessions",
      price: 8000,
      services: [{ serviceId: facial, sessions: 10 }],
    });

    const sale = await bill({ membershipId: created.json.id });
    expect(sale.status).toBe(201);
    expect(sale.json).toMatchObject({ grandTotal: 8000, lines: [{ itemType: "membership" }] });
    const [ten] = await held();
    expect(ten.status).toBe("unpaid");
    expect(await held("?usable=true")).toEqual([]);
    const session = { serviceId: facial, customerMembershipId: ten.id };
    const early = await bill(session);
    expect(early.status).toBe(422);
    expect(early.json.error).toMatchObject({ message: "Line 1: Ten is not paid for yet." });

    expect((await pay(idOf(sale), { method: "cash", amount: 8000 })).status).toBe(201);
    const used = await bill(session);
    expect(used.status).toBe(201);
    expect(used.json).toMatchObject({ grandTotal: 0, status: "paid" });
    expect((await held("?usable=true"))[0]).toMatchObject({
      id: ten.id,
      services: [{ serviceId: facial, name: "Facial", sessions: 10, used: 1 }],
    });

    expect((await cancel(idOf(used))).status).toBeLessThan(300);
    expect((await held())[0]).toMatchObject({
      services: [{ used: 0 }],
      uses: [{ entry: "restored" }, { entry: "redeemed" }],
    });
  });

  it("sells a balance, pays bills from it, and changes and removes what is sold", async () => {
    const created = await post({
      kind: "value",
      name: "Gold",
      price: 500,
      credit: 1200,
      validityDays: 30,
    });
    expect(created.status).toBe(201);
    const id = created.json.id as string;
    const sale = await bill({ membershipId: id });
    expect((await pay(idOf(sale), { method: "upi", amount: 500 })).status).toBe(201);
    const gold = (await held("?usable=true")).find((m) => m.balance !== null)!;
    expect(gold.balance).toBe(1200);

    const visit = await bill({ serviceId: facial });
    const from = { method: "membership", customerMembershipId: gold.id };
    const paid = await pay(idOf(visit), { ...from, amount: 1000 });
    expect(paid.status).toBe(201);
    expect(paid.json).toMatchObject({ status: "paid", balance: 0 });
    const next = await bill({ serviceId: facial });
    const over = await pay(idOf(next), { ...from, amount: 1000 });
    expect(over.status).toBe(422);
    expect(over.json.error).toMatchObject({ message: "Payment 1: Gold has 200.00 left." });

    const one = { ...as(mia, lotus), params: { id } };
    const patched = await call(patchMembership, `/api/v1/memberships/${id}`, {
      ...one,
      method: "PATCH",
      body: { credit: 1500 },
    });
    expect(patched.json).toMatchObject({ name: "Gold", credit: 1500 });
    expect(
      (await call(deleteMembership, `/api/v1/memberships/${id}`, { ...one, method: "DELETE" }))
        .status,
    ).toBe(204);
    expect((await call(getMembership, `/api/v1/memberships/${id}`, one)).status).toBe(404);
    expect((await held()).find((m) => m.id === gold.id)?.balance).toBe(200);
  });

  it("is refused without the Salon module, and across businesses", async () => {
    expect((await call(getMemberships, "/api/v1/memberships", as(noor, bare))).status).toBe(403);
    expect((await call(getMemberships, "/api/v1/memberships", as(noor, lotus))).status).toBe(403);
  });
});
