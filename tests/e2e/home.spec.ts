import { expect, test } from "@playwright/test";

test.describe("home page (UI kit preview)", () => {
  test("renders with the app title", async ({ page }) => {
    await page.goto("/");

    await expect(page).toHaveTitle(/MakerZone/);
    await expect(page.getByRole("heading", { level: 1, name: "MakerZone" })).toBeVisible();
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
