import { expect, test } from "@playwright/test";

// Admin access rules: unit tests (admin-context, proxy), pgTAP (020) and the
// integration suite (real TOTP). Here: routing of the admin host.
const admin = { host: "admin.localhost:3100" };

test.describe("admin portal", () => {
  test("the admin API needs a session", async ({ request }) => {
    expect((await request.get("/api/v1/admin/me")).status()).toBe(401);
    expect((await request.get("/api/v1/admin/dashboard")).status()).toBe(401);
    expect((await request.get("/api/v1/admin/tenants")).status()).toBe(401);
    expect((await request.get("/api/v1/admin/modules")).status()).toBe(401);
    expect((await request.get("/api/v1/admin/plans")).status()).toBe(401);
    expect((await request.get("/api/v1/admin/usage-alerts")).status()).toBe(401);
    expect((await request.get("/api/v1/admin/flags")).status()).toBe(401);
    expect((await request.get("/api/v1/admin/platform-users")).status()).toBe(401);
    expect((await request.get("/api/v1/admin/settings")).status()).toBe(401);
    expect((await request.get("/api/v1/admin/audit-logs")).status()).toBe(401);
    expect((await request.get("/api/v1/admin/help")).status()).toBe(401);
    expect(
      (
        await request.post("/api/v1/admin/help/categories", { data: { slug: "x-y", name: "X" } })
      ).status(),
    ).toBe(401);
    expect((await request.get("/api/v1/admin/domains")).status()).toBe(401);
    const domain = "/api/v1/admin/domains/6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b12";
    expect((await request.post(`${domain}/check`)).status()).toBe(401);
    expect((await request.delete(domain, { data: { reason: "Not theirs" } })).status()).toBe(401);
    const subscription = "/api/v1/admin/tenants/6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11/subscription";
    expect((await request.get(subscription)).status()).toBe(401);
    expect(
      (
        await request.post(`${subscription}/comp`, { data: { days: 7, reason: "Credit" } })
      ).status(),
    ).toBe(401);
    expect(
      (
        await request.put("/api/v1/admin/plans/growth/prices/monthly", { data: { amount: 1 } })
      ).status(),
    ).toBe(401);
    expect(
      (await request.patch("/api/v1/admin/modules/crm", { data: { isActive: false } })).status(),
    ).toBe(401);
    const suspend = "/api/v1/admin/tenants/6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11/suspend";
    expect((await request.post(suspend, { data: { reason: "Spam" } })).status()).toBe(401);
  });

  test("anyone can read the maintenance banner", async ({ request }) => {
    const response = await request.get("/api/v1/platform/notice");
    expect(response.status()).toBe(200);
    expect(await response.json()).toHaveProperty("notice");
  });

  test("the portal is not reachable on the workspace host", async ({ request }) => {
    expect((await request.get("/super-admin")).status()).toBe(404);
    expect((await request.get("/super-admin/mfa")).status()).toBe(404);
    expect((await request.get("/super-admin/tenants")).status()).toBe(404);
  });

  test("the admin host serves the sign-in page", async ({ request }) => {
    const response = await request.get("/login", { headers: admin });
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain("Sign in");
  });

  test("the admin host does not double-prefix /super-admin", async ({ request }) => {
    expect((await request.get("/super-admin", { headers: admin })).status()).toBe(404);
  });
});
