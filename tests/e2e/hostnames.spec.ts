import { expect, test } from "@playwright/test";

// Hostname resolution (§18.1): unit tests cover the classification and cache,
// pgTAP (017) the lookups. Here: the proxy never serves an unknown host.
test.describe("hostnames", () => {
  for (const host of ["api.localhost:3100", "a.b.localhost:3100", "shop.example.com"]) {
    test(`${host} is not served`, async ({ request }) => {
      const response = await request.get("/", { headers: { host } });
      expect(response.status()).toBe(404);
      expect(await response.text()).toContain("Site not found");
    });
  }

  test("business sites are not reachable on the workspace host", async ({ request }) => {
    const response = await request.get("/sites/glow");
    expect(response.status()).toBe(404);
  });

  test("the workspace host is served as usual", async ({ request }) => {
    expect((await request.get("/login")).status()).toBe(200);
  });
});
