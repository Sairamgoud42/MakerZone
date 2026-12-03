import { expect, test } from "@playwright/test";

test.describe("home page", () => {
  test("welcomes signed-out visitors with sign-in and sign-up", async ({ page }) => {
    await page.goto("/");

    await expect(page).toHaveTitle(/MakerZone/);
    await expect(page.getByRole("heading", { level: 1, name: "MakerZone" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Create your business" })).toHaveAttribute(
      "href",
      "/signup",
    );
  });

  test("switches to dark mode and keeps it after a reload", async ({ page }) => {
    await page.goto("/");
    const html = page.locator("html");

    await page.getByRole("button", { name: "Change theme" }).click();
    await page.getByRole("menuitemradio", { name: "Dark" }).click();
    await expect(html).toHaveClass(/\bdark\b/);

    await page.reload();
    await expect(html).toHaveClass(/\bdark\b/);
  });
});

test.describe("workspace (signed out)", () => {
  test("the dashboard sends you to sign in and back", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);
  });

  test("onboarding needs a session", async ({ page }) => {
    await page.goto("/onboarding");
    await expect(page).toHaveURL(/\/login\?next=\/onboarding$/);
  });

  test("payments need a session", async ({ page }) => {
    await page.goto("/payments");
    await expect(page).toHaveURL(/\/login\?next=%2Fpayments$/);
  });

  test("invoices need a session", async ({ page }) => {
    await page.goto("/invoices");
    await expect(page).toHaveURL(/\/login\?next=%2Finvoices$/);
  });

  test("numbering needs a session", async ({ page }) => {
    await page.goto("/settings/numbering");
    await expect(page).toHaveURL(/\/login\?next=%2Fsettings%2Fnumbering$/);
  });

  test("tax settings need a session", async ({ page }) => {
    await page.goto("/settings/tax");
    await expect(page).toHaveURL(/\/login\?next=%2Fsettings%2Ftax$/);
  });

  test("services need a session", async ({ page }) => {
    await page.goto("/services");
    await expect(page).toHaveURL(/\/login\?next=%2Fservices$/);
  });

  test("staff need a session", async ({ page }) => {
    await page.goto("/staff");
    await expect(page).toHaveURL(/\/login\?next=%2Fstaff$/);
  });

  test("customers need a session", async ({ page }) => {
    await page.goto("/customers");
    await expect(page).toHaveURL(/\/login\?next=%2Fcustomers$/);
  });

  test("branding needs a session", async ({ page }) => {
    await page.goto("/settings/branding");
    await expect(page).toHaveURL(/\/login\?next=%2Fsettings%2Fbranding$/);
  });

  test("the subscription page needs a session", async ({ page }) => {
    await page.goto("/settings/subscription");
    await expect(page).toHaveURL(/\/login\?next=%2Fsettings%2Fsubscription$/);
  });

  test("modules need a session", async ({ page }) => {
    await page.goto("/settings/modules");
    await expect(page).toHaveURL(/\/login\?next=%2Fsettings%2Fmodules$/);
  });

  test("roles need a session", async ({ page }) => {
    await page.goto("/settings/roles");
    await expect(page).toHaveURL(/\/login\?next=%2Fsettings%2Froles$/);
  });

  test("users need a session", async ({ page }) => {
    await page.goto("/settings/users");
    await expect(page).toHaveURL(/\/login\?next=%2Fsettings%2Fusers$/);
  });

  test("branches need a session", async ({ page }) => {
    await page.goto("/settings/branches/new");
    await expect(page).toHaveURL(/\/login\?next=%2Fsettings%2Fbranches%2Fnew$/);
  });

  test("business settings need a session", async ({ page }) => {
    await page.goto("/settings/business");
    await expect(page).toHaveURL(/\/login\?next=%2Fsettings%2Fbusiness$/);
  });

  test("the setup wizard sends you to sign in and back", async ({ page }) => {
    await page.goto("/setup/modules");
    await expect(page).toHaveURL(/\/login\?next=%2Fsetup$/);
  });
});

test.describe("UI kit preview", () => {
  test("is still available for development", async ({ page }) => {
    await page.goto("/ui-kit");
    await expect(page.getByText("UI kit preview")).toBeVisible();
  });
});
