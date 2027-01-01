import { expect, test } from "@playwright/test";

// Security headers and CSRF refusal (requirements §26.1) on a production build.

test.describe("security", () => {
  test("pages carry the CSP and refuse framing; API responses don't need them", async ({
    request,
  }) => {
    const page = await request.get("/login");
    const headers = page.headers();
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["content-security-policy"]).toContain("object-src 'none'");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["x-powered-by"]).toBeUndefined();

    const api = await request.get("/api/health");
    expect(api.headers()["x-content-type-options"]).toBe("nosniff");
    expect(api.headers()["content-security-policy"]).toBeUndefined();
    expect(api.headers()["x-powered-by"]).toBeUndefined();
  });

  test("the app runs under its CSP without violations", async ({ page }) => {
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as unknown as { cspViolations: string[] }).cspViolations = seen;
      document.addEventListener("securitypolicyviolation", (e) => {
        seen.push(
          `${e.violatedDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}:${e.columnNumber}`,
        );
      });
    });
    await page.goto("/login");

    // Client-side validation only works once the page's scripts have run.
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();

    const violations = await page.evaluate(
      () => (window as unknown as { cspViolations: string[] }).cspViolations,
    );
    expect(violations).toEqual([]);
  });

  test("a state-changing API request from another site is refused", async ({ request }) => {
    const res = await request.post("/api/v1/customers", {
      headers: { origin: "https://evil.example", "content-type": "text/plain" },
      data: JSON.stringify({ fullName: "Mallory" }),
    });
    expect(res.status()).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
  });
});
