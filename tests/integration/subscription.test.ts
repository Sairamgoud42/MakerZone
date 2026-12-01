/**
 * Task 5.8: the subscription overview through the real API and PostgREST.
 *
 *   Uma owns "Leaf" on Growth; Vani owns another business.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as getSubscription } from "@/app/api/v1/subscription/route";

import { INTEGRATION, call, createUser, slug, userClient, type TestUser } from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

describe.skipIf(!INTEGRATION)("subscription overview", () => {
  let uma: TestUser, vani: TestUser;
  let leaf: string;

  beforeAll(async () => {
    [uma, vani] = await Promise.all([createUser("uma"), createUser("vani")]);
    const created = await userClient(uma.token).rpc("provision_tenant", {
      p_slug: slug("leaf"),
      p_legal_name: "Leaf",
      p_display_name: "Leaf",
      p_business_type: "spa",
      p_plan_key: "growth",
    });
    if (created.error) throw created.error;
    leaf = created.data;
    await userClient(vani.token).rpc("provision_tenant", {
      p_slug: slug("vani"),
      p_legal_name: "Vani",
      p_display_name: "Vani",
      p_business_type: "retail",
    });
  });

  it("shows the owner their plan, price and usage", async () => {
    const res = await call(getSubscription, "/api/v1/subscription", {
      token: uma.token,
      tenantId: leaf,
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      plan: { key: "growth" },
      status: "trialing",
      price: { amount: 999, currency: "INR" },
    });
    const users = (res.json.limits as { metric: string; used: number; hard: number }[]).find(
      (l) => l.metric === "users",
    );
    expect(users).toMatchObject({ used: 1, hard: 10 });
  });

  it("is not visible to another business", async () => {
    const res = await call(getSubscription, "/api/v1/subscription", {
      token: vani.token,
      tenantId: leaf,
    });
    expect(res.status).toBe(403);
  });
});
