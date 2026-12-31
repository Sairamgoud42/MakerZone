import { expect, test } from "@playwright/test";

// The export rules are covered by pgTAP (098), the job by unit tests and a
// whole export by the integration tests. Here: the page, the API without a
// session, and the job without the cron secret (Task 12.6).
test.describe("data exports", () => {
  const tenant = { "x-tenant-id": "6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11" };
  const part = "/api/v1/data-exports/0b5d1c2e-3f4a-4b6c-8d7e-9f0a1b2c3d4e/parts/1";

  test("the page needs a session", async ({ page }) => {
    await page.goto("/settings/data");
    await expect(page).toHaveURL(/\/login\?next=%2Fsettings%2Fdata$/);
  });

  test("the API needs a session", async ({ request }) => {
    expect((await request.get("/api/v1/data-exports", { headers: tenant })).status()).toBe(401);
    expect((await request.post("/api/v1/data-exports", { headers: tenant })).status()).toBe(401);
    const download = await request.get(part, { headers: tenant, maxRedirects: 0 });
    expect(download.status()).toBe(401);
  });

  test("the export job is hidden without the cron secret", async ({ request }) => {
    expect((await request.get("/api/internal/data-exports/run")).status()).toBe(404);
    const guessed = await request.get("/api/internal/data-exports/run", {
      headers: { authorization: "Bearer not-the-secret-at-all" },
    });
    expect(guessed.status()).toBe(404);
  });
});
