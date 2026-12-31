import { expect, test } from "@playwright/test";

// Task 12.8 without a real Supabase project: the Terms and Privacy Policy
// render (their contact details fall back without the database), sign-up
// needs them accepted, and the customer-facing consent API exists only on a
// business's own host. The consent itself runs in tests/integration/consent.

const TOKEN = "Xy7Qp2Lm9Rt4Vb6Nc8Kd1Hf3Gj5Sw0Za";

test.describe("terms and privacy policy", () => {
  test("the documents render with their version and contact", async ({ page }) => {
    await page.goto("/legal/terms");
    await expect(page.getByRole("heading", { level: 1, name: "Terms of Service" })).toBeVisible();
    await expect(
      page.getByText(/Version 2026-12-31, in effect from 31 December 2026/),
    ).toBeVisible();
    await expect(page.getByRole("note")).toContainText("working draft");
    await expect(page.getByTestId("legal-contact")).toBeVisible();

    await page
      .getByRole("navigation", { name: "Legal" })
      .getByRole("link", { name: "Privacy" })
      .click();
    await expect(page).toHaveURL(/\/legal\/privacy$/);
    await expect(page.getByRole("heading", { level: 1, name: "Privacy Policy" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Your rights" })).toBeVisible();
  });

  test("the home and sign-in pages link to them", async ({ page }) => {
    await page.goto("/");
    const footer = page.getByRole("contentinfo");
    await expect(footer.getByRole("link", { name: "Terms of Service" })).toHaveAttribute(
      "href",
      "/legal/terms",
    );
    await page.goto("/login");
    await expect(
      page.getByRole("contentinfo").getByRole("link", { name: "Privacy Policy" }),
    ).toHaveAttribute("href", "/legal/privacy");
  });

  test("sign up needs them accepted", async ({ page }) => {
    await page.goto("/signup");
    await page.getByLabel("Your name").fill("Asha Rao");
    await page.getByLabel("Work email").fill("asha@example.com");
    await page.getByLabel("Password").fill("salon-2026-ok");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(
      page.getByText("Agree to the Terms of Service and the Privacy Policy to create an account."),
    ).toBeVisible();
    await expect(page.getByLabel(/I agree to the Terms of Service/)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });
});

test.describe("customers' consent links", () => {
  test("are answered only on a business's own host", async ({ request }) => {
    expect((await request.get(`/api/public/consent/${TOKEN}`)).status()).toBe(404);
    expect(
      (await request.put(`/api/public/consent/${TOKEN}`, { data: { marketing: false } })).status(),
    ).toBe(404);
    expect(
      (
        await request.post(`/api/public/unsubscribe/${TOKEN}`, {
          form: { "List-Unsubscribe": "One-Click" },
        })
      ).status(),
    ).toBe(404);
  });
});
