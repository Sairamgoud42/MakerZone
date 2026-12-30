import { expect, test } from "@playwright/test";

// The domain rules are covered by pgTAP (096), the job's steps by unit tests
// and the routes by the API tests. Here: the API without a session, and the
// job without the cron secret (Task 12.4).
test.describe("custom domains", () => {
  const tenant = { "x-tenant-id": "6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11" };
  const domain = "/api/v1/domains/0b5d1c2e-3f4a-4b6c-8d7e-9f0a1b2c3d4e";

  test("the API needs a session", async ({ request }) => {
    expect((await request.get("/api/v1/domains", { headers: tenant })).status()).toBe(401);
    expect(
      (
        await request.post("/api/v1/domains", {
          headers: tenant,
          data: { hostname: "book.glow.in" },
        })
      ).status(),
    ).toBe(401);
    expect((await request.delete(domain, { headers: tenant })).status()).toBe(401);
    expect((await request.post(`${domain}/check`, { headers: tenant })).status()).toBe(401);
    expect(
      (
        await request.put("/api/v1/domains/primary", {
          headers: tenant,
          data: { domainId: null },
        })
      ).status(),
    ).toBe(401);
  });

  test("the domain job is hidden without the cron secret", async ({ request }) => {
    expect((await request.get("/api/internal/domains/check")).status()).toBe(404);
    const guessed = await request.get("/api/internal/domains/check", {
      headers: { authorization: "Bearer not-the-secret-at-all" },
    });
    expect(guessed.status()).toBe(404);
  });
});
