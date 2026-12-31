import { expect, test } from "@playwright/test";

// The deletion rules are covered by pgTAP (099), the job by unit tests and a
// whole deletion by the integration tests. Here: the API without a session,
// and the job without the cron secret (Task 12.7).
test.describe("account deletion", () => {
  const tenant = { "x-tenant-id": "6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11" };
  const admin = "/api/v1/admin/tenants/6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11/deletion";

  test("the API needs a session", async ({ request }) => {
    expect((await request.get("/api/v1/account-deletion", { headers: tenant })).status()).toBe(401);
    const asked = await request.post("/api/v1/account-deletion", {
      headers: tenant,
      data: { confirm: "glow-salon" },
    });
    expect(asked.status()).toBe(401);
    expect((await request.delete("/api/v1/account-deletion", { headers: tenant })).status()).toBe(
      401,
    );
    expect((await request.get(admin)).status()).toBe(401);
    const cancelled = await request.post(`${admin}/cancel`, {
      data: { reason: "The owner called" },
    });
    expect(cancelled.status()).toBe(401);
  });

  test("the deletion job is hidden without the cron secret", async ({ request }) => {
    expect((await request.get("/api/internal/account-deletions/run")).status()).toBe(404);
    const guessed = await request.get("/api/internal/account-deletions/run", {
      headers: { authorization: "Bearer not-the-secret-at-all" },
    });
    expect(guessed.status()).toBe(404);
  });
});
