import { expect, test } from "@playwright/test";

// Admin access rules: unit tests (admin-context, proxy), pgTAP (020) and the
// integration suite (real TOTP). Here: routing of the admin host.
const admin = { host: "admin.localhost:3100" };

test.describe("admin portal", () => {
  test("the admin API needs a session", async ({ request }) => {
    expect((await request.get("/api/v1/admin/me")).status()).toBe(401);
    expect((await request.get("/api/v1/admin/dashboard")).status()).toBe(401);
  });

  test("the portal is not reachable on the workspace host", async ({ request }) => {
    expect((await request.get("/super-admin")).status()).toBe(404);
    expect((await request.get("/super-admin/mfa")).status()).toBe(404);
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
