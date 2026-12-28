import { describe, expect, it } from "vitest";

import {
  clearedSessionCookie,
  cookieValue,
  customerCaller,
  customerToken,
  sessionCookie,
  siteTenantId,
} from "./customer-session";

describe("cookieValue", () => {
  it("finds one cookie among others", () => {
    expect(cookieValue("a=1; mz_customer=abc ; b=2", "mz_customer")).toBe("abc");
    expect(cookieValue("mz_customer_x=1", "mz_customer")).toBeUndefined();
    expect(cookieValue("mz_customer=", "mz_customer")).toBeUndefined();
    expect(cookieValue(null, "mz_customer")).toBeUndefined();
  });
});

describe("the session cookie", () => {
  const https = new Request("https://glow.example.com/api/public/customer/otp/verify");
  const http = new Request("http://glow.localhost/api/public/customer/otp/verify");

  it("is httpOnly, Lax and this host's only, until the session ends", () => {
    const expiresAt = new Date(Date.now() + 3600_000).toISOString();
    const cookie = sessionCookie(https, "tok", expiresAt);
    expect(cookie).toMatch(
      /^mz_customer=tok; Path=\/; Max-Age=(3599|3600); HttpOnly; SameSite=Lax; Secure$/,
    );
    expect(cookie).not.toMatch(/Domain/);
  });

  it("is Secure over HTTPS only (outside production)", () => {
    expect(sessionCookie(http, "tok", new Date().toISOString())).not.toMatch(/Secure/);
  });

  it("is removed on signing out", () => {
    expect(clearedSessionCookie(https)).toBe(
      "mz_customer=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
    );
  });

  it("is read from the request", () => {
    const request = new Request("http://glow.localhost/", {
      headers: { cookie: "mz_customer=xyz" },
    });
    expect(customerToken(request)).toBe("xyz");
  });
});

describe("the site's business", () => {
  it("is the proxy's, else NOT_FOUND", () => {
    expect(
      siteTenantId(new Request("http://x/", { headers: { "x-mz-site-tenant-id": "t-1" } })),
    ).toBe("t-1");
    expect(() => siteTenantId(new Request("http://x/"))).toThrow(
      expect.objectContaining({ code: "NOT_FOUND" }),
    );
  });

  it("knows who is asking", () => {
    const request = new Request("http://x/", {
      headers: { "x-forwarded-for": "203.0.113.7", "user-agent": "Mozilla/5.0" },
    });
    expect(customerCaller(request)).toEqual({ ip: "203.0.113.7", userAgent: "Mozilla/5.0" });
  });
});
