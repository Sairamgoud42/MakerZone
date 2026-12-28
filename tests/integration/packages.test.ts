/**
 * Task 11.1: packages through the real API and PostgREST, and billed.
 * (Sharing the price, and who may do what, are covered by pgTAP 083.)
 *
 *   Pia owns "Rose" (Professional: Salon) with Facial and Cut. Quin owns
 *   "Plain" on Starter, which has no Salon.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as postInvoice } from "@/app/api/v1/invoices/route";
import {
  DELETE as deletePackage,
  GET as getPackage,
  PATCH as patchPackage,
} from "@/app/api/v1/packages/[id]/route";
import { GET as getPackages, POST as postPackage } from "@/app/api/v1/packages/route";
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

describe.skipIf(!INTEGRATION)("packages", () => {
  let pia: TestUser, quin: TestUser;
  let rose: string, plain: string, main: string, facial: string, cut: string;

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
    call(postPackage, "/api/v1/packages", { ...as(pia, rose), method: "POST", body });

  beforeAll(async () => {
    [pia, quin] = await Promise.all([createUser("pia"), createUser("quin")]);
    [rose, plain] = await Promise.all([
      provision(pia, "Rose", "professional"),
      provision(quin, "Plain", "starter"),
    ]);
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", rose)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;
    const add = async (name: string, price: string) => {
      const res = await call(postService, "/api/v1/services", {
        ...as(pia, rose),
        method: "POST",
        body: { name, durationMin: "30", price },
      });
      expect(res.status).toBe(201);
      return res.json.id as string;
    };
    facial = await add("Facial", "1500");
    cut = await add("Cut", "500");
  });

  it("adds, reads, changes, bills and removes a package", async () => {
    const created = await post({
      name: "Glow",
      price: "1,600",
      items: [{ serviceId: facial }, { serviceId: cut }],
    });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({
      name: "Glow",
      price: 1600,
      isActive: true,
      items: [
        { serviceId: facial, qty: 1 },
        { serviceId: cut, qty: 1 },
      ],
    });
    const id = created.json.id as string;
    expect(
      (await post({ name: "glow", price: 1, items: [{ serviceId: cut, qty: 2 }] })).status,
    ).toBe(409);

    const one = { ...as(pia, rose), params: { id } };
    const patched = await call(patchPackage, `/api/v1/packages/${id}`, {
      ...one,
      method: "PATCH",
      body: { price: 1800 },
    });
    expect(patched.status).toBe(200);
    expect(patched.json).toMatchObject({ name: "Glow", price: 1800 });

    const bill = await call(postInvoice, "/api/v1/invoices", {
      ...as(pia, rose),
      method: "POST",
      body: { branchId: main, lines: [{ packageId: id, qty: 1 }] },
    });
    expect(bill.status).toBe(201);
    const lines = await adminClient()
      .from("invoice_items")
      .select("description, unit_price")
      .eq("package_id", id)
      .order("position");
    if (lines.error) throw lines.error;
    expect(lines.data.map((l) => [l.description, Number(l.unit_price)])).toEqual([
      ["Glow: Facial", 1350],
      ["Glow: Cut", 450],
    ]);

    const removed = await call(deletePackage, `/api/v1/packages/${id}`, {
      ...one,
      method: "DELETE",
    });
    expect(removed.status).toBe(204);
    expect((await call(getPackage, `/api/v1/packages/${id}`, one)).status).toBe(404);
    const list = await call(getPackages, "/api/v1/packages", as(pia, rose));
    expect(list.json.data).toEqual([]);
  });

  it("is refused without the Salon module, and across businesses", async () => {
    expect((await call(getPackages, "/api/v1/packages", as(quin, plain))).status).toBe(403);
    expect((await call(getPackages, "/api/v1/packages", as(quin, rose))).status).toBe(403);
  });
});
