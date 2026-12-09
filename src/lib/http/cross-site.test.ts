import { describe, expect, it } from "vitest";

import { isCrossSiteRequest } from "./cross-site";

const send = (method: string, headers: Record<string, string> = {}) =>
  new Request("https://app.makerzone.in/api/v1/customers", {
    method,
    headers: { host: "app.makerzone.in", ...headers },
  });

describe("isCrossSiteRequest", () => {
  it("lets reads through from anywhere", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      expect(isCrossSiteRequest(send(method, { "sec-fetch-site": "cross-site" }))).toBe(false);
    }
  });

  it("lets the app's own pages change things", () => {
    expect(isCrossSiteRequest(send("POST", { "sec-fetch-site": "same-origin" }))).toBe(false);
    expect(
      isCrossSiteRequest(
        send("PATCH", { "sec-fetch-site": "same-origin", origin: "https://app.makerzone.in" }),
      ),
    ).toBe(false);
  });

  it("refuses another site, and a business's site on the same domain", () => {
    expect(isCrossSiteRequest(send("POST", { "sec-fetch-site": "cross-site" }))).toBe(true);
    expect(
      isCrossSiteRequest(
        send("DELETE", { "sec-fetch-site": "same-site", origin: "https://glow.makerzone.in" }),
      ),
    ).toBe(true);
  });

  it("goes by Origin when the browser doesn't send Sec-Fetch-Site", () => {
    expect(isCrossSiteRequest(send("POST", { origin: "https://app.makerzone.in" }))).toBe(false);
    expect(isCrossSiteRequest(send("POST", { origin: "https://evil.example" }))).toBe(true);
    expect(isCrossSiteRequest(send("PUT", { origin: "null" }))).toBe(true);
  });

  it("accepts the forwarded host behind a proxy", () => {
    const request = new Request("http://internal/api/v1/customers", {
      method: "POST",
      headers: {
        host: "internal:3000",
        "x-forwarded-host": "app.makerzone.in, edge",
        origin: "https://app.makerzone.in",
      },
    });
    expect(isCrossSiteRequest(request)).toBe(false);
  });

  it("lets through clients that aren't browsers (no Origin, no Sec-Fetch-Site)", () => {
    expect(isCrossSiteRequest(send("POST", { authorization: "Bearer token" }))).toBe(false);
  });

  it("allows a user's own typed-in navigation", () => {
    expect(isCrossSiteRequest(send("POST", { "sec-fetch-site": "none" }))).toBe(false);
  });
});
