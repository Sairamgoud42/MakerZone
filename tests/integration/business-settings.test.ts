/**
 * Task 5.3: business profile and settings through the real API and PostgREST.
 *
 *   Priya owns "Lotus"; Vik owns another business and tries to reach it.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { PATCH as patchSettings } from "@/app/api/v1/business/settings/route";
import { GET as getBusiness, PATCH as patchBusiness } from "@/app/api/v1/business/route";
import { provisionTenant } from "@/modules/tenants/server";

import { INTEGRATION, call, createUser, slug, userClient, type TestUser } from "./support";

// Outside a Next.js request there is no after().
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

describe.skipIf(!INTEGRATION)("business profile and settings", () => {
  let priya: TestUser;
  let vik: TestUser;
  let lotus: string;

  beforeAll(async () => {
    [priya, vik] = await Promise.all([createUser("priya"), createUser("vik")]);
    ({ tenantId: lotus } = await provisionTenant(userClient(priya.token), {
      slug: slug("lotus"),
      legalName: "Lotus Clinic LLP",
      displayName: "Lotus",
      businessType: "clinic",
    }));
    await provisionTenant(userClient(vik.token), {
      slug: slug("vik"),
      legalName: "Vik",
      displayName: "Vik",
      businessType: "fitness",
    });
  });

  it("the owner reads the profile and settings", async () => {
    const res = await call(getBusiness, "/api/v1/business", {
      token: priya.token,
      tenantId: lotus,
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      profile: { displayName: "Lotus", businessType: "clinic" },
      settings: { timezone: "Asia/Kolkata", fyStartMonth: 4 },
    });
  });

  it("the owner updates the profile", async () => {
    const res = await call(patchBusiness, "/api/v1/business", {
      method: "PATCH",
      token: priya.token,
      tenantId: lotus,
      body: {
        displayName: "Lotus Health",
        pan: "abcde1234f",
        phone: "+91 98765 43210",
        address: { line1: "4 Park Street", city: "Kolkata" },
      },
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      profile: {
        displayName: "Lotus Health",
        legalName: "Lotus Clinic LLP",
        pan: "ABCDE1234F",
        phone: "+919876543210",
        address: { line1: "4 Park Street", city: "Kolkata" },
      },
    });
  });

  it("the owner updates the settings", async () => {
    const res = await call(patchSettings, "/api/v1/business/settings", {
      method: "PATCH",
      token: priya.token,
      tenantId: lotus,
      body: { dateFormat: "YYYY-MM-DD", fyStartMonth: 1, invoiceResetYearly: true },
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      settings: { dateFormat: "YYYY-MM-DD", fyStartMonth: 1, invoiceResetYearly: true },
    });
  });

  it("rejects bad input with field issues", async () => {
    const res = await call(patchBusiness, "/api/v1/business", {
      method: "PATCH",
      token: priya.token,
      tenantId: lotus,
      body: { pan: "123", slug: "new-address" },
    });
    expect(res.status).toBe(422);
    expect(res.json.error?.code).toBe("VALIDATION_FAILED");
  });

  it("keeps other businesses out", async () => {
    for (const handler of [getBusiness, patchBusiness]) {
      const res = await call(handler, "/api/v1/business", {
        method: handler === getBusiness ? "GET" : "PATCH",
        token: vik.token,
        tenantId: lotus,
        body: handler === getBusiness ? undefined : { displayName: "Mine" },
      });
      expect(res.status).toBe(403);
    }
    const after = await call(getBusiness, "/api/v1/business", {
      token: priya.token,
      tenantId: lotus,
    });
    expect((after.json.profile as { displayName: string }).displayName).toBe("Lotus Health");
  });
});
