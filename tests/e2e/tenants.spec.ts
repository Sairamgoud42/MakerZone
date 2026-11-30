import { expect, test } from "@playwright/test";

// Provisioning itself is covered by pgTAP (013_provision_tenant) and unit tests;
// here: the API refuses callers without a session.
test.describe("tenant API without a session", () => {
  test("creating a business needs a signed-in user", async ({ request }) => {
    const response = await request.post("/api/v1/tenants", {
      data: { slug: "glow-salon", legalName: "Glow", displayName: "Glow", businessType: "salon" },
    });
    expect(response.status()).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: "UNAUTHENTICATED" } });
  });

  test("checking a slug needs a signed-in user", async ({ request }) => {
    const response = await request.get("/api/v1/tenants/slug-availability?slug=glow-salon");
    expect(response.status()).toBe(401);
  });
});
