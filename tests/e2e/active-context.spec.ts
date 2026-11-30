import { expect, test } from "@playwright/test";

// The resolution rules are covered by unit tests (active-context, tenant-context)
// and pgTAP (015_my_workspaces). Here: the API without a session.
test.describe("active business and branch", () => {
  test("the API needs a session", async ({ request }) => {
    expect((await request.get("/api/v1/me")).status()).toBe(401);
    expect((await request.get("/api/v1/me/context")).status()).toBe(401);

    const put = await request.put("/api/v1/me/active-context", {
      data: { tenantId: "6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11" },
    });
    expect(put.status()).toBe(401);
    expect(put.headers()["set-cookie"] ?? "").not.toContain("mz_tenant");
  });

  test("signed-out visitors see no switcher", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(page.getByTestId("workspace-switcher")).toHaveCount(0);
  });
});
