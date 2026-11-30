import { expect, test } from "@playwright/test";

// Auth pages without a real Supabase project: rendering, client-side
// validation and navigation. Full sign-up / sign-in flows run against the dev
// project (manual) until the CI database job gains Supabase Auth.

test.describe("auth pages", () => {
  test("sign in validates the form before calling the server", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();

    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await expect(page.getByText("Enter your password.")).toBeVisible();
    await expect(page.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");
  });

  test("an expired email link is explained on the sign-in page", async ({ page }) => {
    await page.goto("/login?error=link_expired");
    // Next.js renders its own route announcer with role="alert" too, so match by text.
    await expect(
      page.getByRole("alert").filter({ hasText: "expired or was already used" }),
    ).toBeVisible();
  });

  test("sign up enforces the password policy in the browser", async ({ page }) => {
    await page.goto("/signup");
    await page.getByLabel("Your name").fill("Asha Rao");
    await page.getByLabel("Work email").fill("asha@example.com");
    await page.getByLabel("Password").fill("short1");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Use at least 10 characters.")).toBeVisible();
  });

  test("the auth pages link to each other", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Reset your password" }),
    ).toBeVisible();

    await page.getByRole("link", { name: "Back to sign in" }).click();
    await page.getByRole("link", { name: "Create an account" }).click();
    await expect(page).toHaveURL(/\/signup$/);
  });

  test("reset password checks that the passwords match", async ({ page }) => {
    await page.goto("/reset-password");
    await page.getByLabel("New password", { exact: true }).fill("salon2026ok");
    await page.getByLabel("Confirm new password").fill("salon2026no");
    await page.getByRole("button", { name: "Save new password" }).click();
    await expect(page.getByText("The passwords do not match.")).toBeVisible();
  });
});

test.describe("session plumbing (proxy)", () => {
  test("signed-out visitors see a sign-in link on the home page", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  });

  test("every page response carries a request id from the proxy", async ({ request }) => {
    const response = await request.get("/login");
    expect(response.headers()["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);

    const traced = await request.get("/login", { headers: { "x-request-id": "trace-12345678" } });
    expect(traced.headers()["x-request-id"]).toBe("trace-12345678");
  });
});
