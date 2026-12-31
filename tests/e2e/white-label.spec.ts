import { expect, test } from "@playwright/test";

// White label (Task 12.5) without a database: pgTAP (097) covers the lookups,
// unit and API tests the image route and the Send Email Hook. Here: what
// needs no business.
test.describe("white label", () => {
  test("the Send Email Hook is hidden without its secret", async ({ request }) => {
    const response = await request.post("/api/hooks/auth/send-email", {
      data: { user: { id: "u-1" }, email_data: { email_action_type: "recovery" } },
    });
    expect(response.status()).toBe(404);
  });

  test("only logos and favicons are served", async ({ request }) => {
    expect((await request.get("/api/branding/glow/banner")).status()).toBe(404);
  });

  test("a sign-in page naming a business it can't find is the plain one", async ({ page }) => {
    await page.goto("/login?business=no-such-business");
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Create an account" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Forgot password?" })).toHaveAttribute(
      "href",
      "/forgot-password",
    );
  });

  test("a business's /login is only reached through its own host", async ({ request }) => {
    expect((await request.get("/sites/glow/login", { maxRedirects: 0 })).status()).toBe(404);
  });
});
