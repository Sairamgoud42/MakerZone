/**
 * Task 6.1: customers through the real API and PostgREST.
 *
 *   Kiran owns "Fern"; Lina owns another business.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  DELETE as deleteCustomer,
  GET as getCustomer,
  PATCH as patchCustomer,
} from "@/app/api/v1/customers/[id]/route";
import { GET as listCustomers, POST as postCustomer } from "@/app/api/v1/customers/route";

import { INTEGRATION, call, createUser, slug, userClient, type TestUser } from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

describe.skipIf(!INTEGRATION)("customers", () => {
  let kiran: TestUser, lina: TestUser;
  let fern: string;
  let ashaId: string;

  beforeAll(async () => {
    [kiran, lina] = await Promise.all([createUser("kiran"), createUser("lina")]);
    const created = await userClient(kiran.token).rpc("provision_tenant", {
      p_slug: slug("fern"),
      p_legal_name: "Fern",
      p_display_name: "Fern",
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    fern = created.data;
    await userClient(lina.token).rpc("provision_tenant", {
      p_slug: slug("lina"),
      p_legal_name: "Lina",
      p_display_name: "Lina",
      p_business_type: "clinic",
    });
  });

  const as = (user: TestUser) => ({ token: user.token, tenantId: fern });

  it("adds a customer with the phone as typed", async () => {
    const res = await call(postCustomer, "/api/v1/customers", {
      ...as(kiran),
      method: "POST",
      body: { fullName: "Asha Rao", phone: "98765 43210", email: "Asha@Example.com" },
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({
      fullName: "Asha Rao",
      phone: "+919876543210",
      email: "asha@example.com",
      source: "manual",
      warnings: [],
    });
    ashaId = res.json.id as string;
  });

  it("refuses a duplicate phone and names the existing customer", async () => {
    const res = await call(postCustomer, "/api/v1/customers", {
      ...as(kiran),
      method: "POST",
      body: { fullName: "Asha R", phone: "+91 98765 43210" },
    });
    expect(res.status).toBe(409);
    expect(res.json.error).toMatchObject({
      code: "CONFLICT",
      details: { duplicate: { id: ashaId, name: "Asha Rao", field: "phone" } },
    });
  });

  it("finds the customer by phone digits", async () => {
    const res = await call(listCustomers, "/api/v1/customers?q=43210", as(kiran));
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ total: 1, items: [{ id: ashaId, fullName: "Asha Rao" }] });
  });

  it("edits and clears fields", async () => {
    const res = await call(patchCustomer, `/api/v1/customers/${ashaId}`, {
      ...as(kiran),
      method: "PATCH",
      params: { id: ashaId },
      body: { email: null, notes: "Prefers mornings", marketingConsent: true },
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      email: null,
      notes: "Prefers mornings",
      marketingConsent: true,
    });
    expect(res.json.consentAt).toEqual(expect.any(String));
  });

  it("keeps customers inside their business", async () => {
    const res = await call(getCustomer, `/api/v1/customers/${ashaId}`, {
      ...as(lina),
      params: { id: ashaId },
    });
    expect(res.status).toBe(403);
    expect(res.json.error?.code).toBe("NOT_A_MEMBER");
  });

  it("deletes the customer, after which it is gone", async () => {
    const res = await call(deleteCustomer, `/api/v1/customers/${ashaId}`, {
      ...as(kiran),
      method: "DELETE",
      params: { id: ashaId },
    });
    expect(res.status).toBe(204);
    const after = await call(getCustomer, `/api/v1/customers/${ashaId}`, {
      ...as(kiran),
      params: { id: ashaId },
    });
    expect(after.status).toBe(404);
  });
});
