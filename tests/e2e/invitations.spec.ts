import { expect, test } from "@playwright/test";

// The invitation rules are covered by pgTAP (014_invitations) and unit tests.
// Here: the accept page's token handling and the API without a session.
test.describe("invitations", () => {
  test("the accept page asks for the email link when there is no token", async ({ page }) => {
    await page.goto("/invitations/accept");
    await expect(page.getByText("Open the link from your invitation email")).toBeVisible();
  });

  test("the token is removed from the address bar right away", async ({ page }) => {
    await page.goto(`/invitations/accept#token=${"a".repeat(43)}`);
    await expect(page).toHaveURL(/\/invitations\/accept$/);
    const stored = await page.evaluate(() => localStorage.getItem("makerzone.invitation"));
    expect(stored).toContain("a".repeat(43));
  });

  test("the API needs a session to invite or accept", async ({ request }) => {
    const invite = await request.post("/api/v1/invitations", {
      headers: { "x-tenant-id": "6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11" },
      data: { email: "n@example.com", roleIds: [], allBranches: true },
    });
    expect(invite.status()).toBe(401);

    const accept = await request.post("/api/v1/invitations/accept", {
      data: { token: "a".repeat(43) },
    });
    expect(accept.status()).toBe(401);
  });

  test("a malformed token is rejected before any lookup", async ({ request }) => {
    const response = await request.post("/api/v1/invitations/preview", {
      data: { token: "short" },
    });
    expect(response.status()).toBe(422);
  });
});
