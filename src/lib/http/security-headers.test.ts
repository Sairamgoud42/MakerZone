import { describe, expect, it } from "vitest";

import {
  baseSecurityHeaders,
  contentSecurityPolicy,
  pageSecurityHeaders,
  type SecurityHeaderOptions,
} from "./security-headers";

const production: SecurityHeaderOptions = {
  supabaseUrl: "https://abcd.supabase.co",
  sentryDsn: "https://key123@o42.ingest.us.sentry.io/7",
  development: false,
  secure: true,
};

const directive = (csp: string, name: string) =>
  csp
    .split("; ")
    .find((d) => d === name || d.startsWith(`${name} `))
    ?.split(" ")
    .slice(1);

describe("contentSecurityPolicy", () => {
  it("keeps everything to the app, Supabase and Sentry", () => {
    const csp = contentSecurityPolicy(production);
    expect(directive(csp, "default-src")).toEqual(["'self'"]);
    expect(directive(csp, "connect-src")).toEqual([
      "'self'",
      "https://abcd.supabase.co",
      "wss://abcd.supabase.co",
      "https://o42.ingest.us.sentry.io",
    ]);
    expect(directive(csp, "img-src")).toEqual([
      "'self'",
      "data:",
      "blob:",
      "https://abcd.supabase.co",
    ]);
    expect(csp).not.toContain("key123");
  });

  it("can't be framed, embed plugins, change the base URL or post forms elsewhere", () => {
    const csp = contentSecurityPolicy(production);
    expect(directive(csp, "frame-ancestors")).toEqual(["'none'"]);
    expect(directive(csp, "object-src")).toEqual(["'none'"]);
    expect(directive(csp, "base-uri")).toEqual(["'self'"]);
    expect(directive(csp, "form-action")).toEqual(["'self'"]);
    expect(directive(csp, "upgrade-insecure-requests")).toEqual([]);
  });

  it("loads scripts from the app only, never eval in production", () => {
    expect(directive(contentSecurityPolicy(production), "script-src")).toEqual([
      "'self'",
      "'unsafe-inline'",
    ]);
    expect(directive(contentSecurityPolicy(production), "frame-src")).toBeUndefined();
  });

  it("allows Cloudflare Turnstile's script and frame when the CAPTCHA is configured", () => {
    const csp = contentSecurityPolicy({ ...production, captcha: true });
    expect(directive(csp, "script-src")).toEqual([
      "'self'",
      "'unsafe-inline'",
      "https://challenges.cloudflare.com",
    ]);
    expect(directive(csp, "frame-src")).toEqual(["https://challenges.cloudflare.com"]);
  });

  it("allows Razorpay Checkout's script, frame and calls when payments are configured", () => {
    const csp = contentSecurityPolicy({ ...production, payments: true });
    expect(directive(csp, "script-src")).toEqual([
      "'self'",
      "'unsafe-inline'",
      "https://checkout.razorpay.com",
    ]);
    expect(directive(csp, "frame-src")).toEqual([
      "https://api.razorpay.com",
      "https://checkout.razorpay.com",
    ]);
    expect(directive(csp, "connect-src")).toEqual([
      "'self'",
      "https://abcd.supabase.co",
      "wss://abcd.supabase.co",
      "https://o42.ingest.us.sentry.io",
      "https://api.razorpay.com",
      "https://lumberjack.razorpay.com",
    ]);
    expect(directive(contentSecurityPolicy(production), "script-src")).not.toContain(
      "https://checkout.razorpay.com",
    );
  });

  it("lists every frame source once when both are configured", () => {
    const csp = contentSecurityPolicy({ ...production, captcha: true, payments: true });
    expect(directive(csp, "frame-src")).toEqual([
      "https://challenges.cloudflare.com",
      "https://api.razorpay.com",
      "https://checkout.razorpay.com",
    ]);
    expect(csp.match(/frame-src/g)).toHaveLength(1);
  });

  it("allows eval and the dev server's websocket under next dev, and plain http locally", () => {
    const csp = contentSecurityPolicy({
      supabaseUrl: "http://127.0.0.1:54321",
      development: true,
      secure: false,
    });
    expect(directive(csp, "script-src")).toContain("'unsafe-eval'");
    expect(directive(csp, "connect-src")).toEqual([
      "'self'",
      "http://127.0.0.1:54321",
      "ws://127.0.0.1:54321",
      "ws:",
    ]);
    expect(directive(csp, "upgrade-insecure-requests")).toBeUndefined();
  });
});

describe("security headers", () => {
  const names = (headers: { key: string }[]) => headers.map((h) => h.key);

  it("sends HSTS only over https", () => {
    expect(names(baseSecurityHeaders(production))).toContain("Strict-Transport-Security");
    expect(names(baseSecurityHeaders({ ...production, secure: false }))).not.toContain(
      "Strict-Transport-Security",
    );
  });

  it("stops MIME sniffing and limits the referrer for every response", () => {
    expect(baseSecurityHeaders(production)).toEqual(
      expect.arrayContaining([
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      ]),
    );
  });

  it("gives pages the CSP and refuses framing", () => {
    expect(pageSecurityHeaders(production)).toEqual(
      expect.arrayContaining([
        { key: "Content-Security-Policy", value: contentSecurityPolicy(production) },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      ]),
    );
  });

  it("lets payment popups report back to the page when payments are configured", () => {
    expect(pageSecurityHeaders({ ...production, payments: true })).toContainEqual({
      key: "Cross-Origin-Opener-Policy",
      value: "same-origin-allow-popups",
    });
  });
});
