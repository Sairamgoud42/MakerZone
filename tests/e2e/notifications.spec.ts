import { expect, test } from "@playwright/test";

// Queueing, claiming, retries and RLS are covered by pgTAP (019) and unit tests.
test.describe("notifications", () => {
  test("in-app notifications need a session", async ({ request }) => {
    expect((await request.get("/api/v1/notifications")).status()).toBe(401);
    expect((await request.patch("/api/v1/notifications", { data: { all: true } })).status()).toBe(
      401,
    );
  });

  test("the dispatcher is hidden without the cron secret", async ({ request }) => {
    const plain = await request.get("/api/internal/notifications/dispatch");
    expect(plain.status()).toBe(404);
    const guessed = await request.get("/api/internal/notifications/dispatch", {
      headers: { authorization: "Bearer not-the-secret-at-all" },
    });
    expect(guessed.status()).toBe(404);
  });
});
