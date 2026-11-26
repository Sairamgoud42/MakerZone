import { expect, test } from "@playwright/test";

test("GET /api/health answers ok", async ({ request }) => {
  const res = await request.get("/api/health");

  expect(res.status()).toBe(200);
  expect(res.headers()["x-request-id"]).toBeTruthy();
  expect(await res.json()).toMatchObject({ status: "ok" });
});
