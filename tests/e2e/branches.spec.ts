import { expect, test } from "@playwright/test";

// The branch rules (scope, plan limit, default branch) are covered by pgTAP
// (016_branches) and unit tests. Here: the API without a session.
test.describe("branches", () => {
  const tenant = { "x-tenant-id": "6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11" };
  const branch = "/api/v1/branches/0b5d1c2e-3f4a-4b6c-8d7e-9f0a1b2c3d4e";

  test("the API needs a session", async ({ request }) => {
    expect((await request.get("/api/v1/branches", { headers: tenant })).status()).toBe(401);
    expect(
      (
        await request.post("/api/v1/branches", {
          headers: tenant,
          data: { name: "North", code: "NORTH" },
        })
      ).status(),
    ).toBe(401);
    expect((await request.get(branch)).status()).toBe(401);
    expect((await request.patch(branch, { data: { name: "X" } })).status()).toBe(401);
  });
});
