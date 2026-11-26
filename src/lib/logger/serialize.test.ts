import { describe, expect, it } from "vitest";

import { isSensitiveKey, REDACTED, sanitizeFields } from "./serialize";

describe("isSensitiveKey", () => {
  it.each([
    "password",
    "newPassword",
    "pass",
    "client_secret",
    "access_token",
    "refreshToken",
    "authorization",
    "Cookie",
    "set-cookie",
    "apiKey",
    "x-api-key",
    "otp",
    "cvv",
    "card_number",
  ])("redacts %s", (key) => {
    expect(isSensitiveKey(key)).toBe(true);
  });

  it.each(["email", "tenant_id", "status", "route", "duration_ms"])("keeps %s", (key) => {
    expect(isSensitiveKey(key)).toBe(false);
  });
});

describe("sanitizeFields", () => {
  it("redacts sensitive keys at any depth, including inside arrays", () => {
    expect(
      sanitizeFields({
        user: { email: "a@b.c", password: "x" },
        headers: [{ authorization: "Bearer t" }],
      }),
    ).toEqual({
      user: { email: "a@b.c", password: REDACTED },
      headers: [{ authorization: REDACTED }],
    });
  });

  it("expands errors with code, status, details, stack and cause", () => {
    const cause = new Error("root cause");
    const error = Object.assign(new Error("top", { cause }), {
      code: "23505",
      details: { token: "t" },
    });
    const out = sanitizeFields({ err: error }).err as Record<string, unknown>;

    expect(out).toMatchObject({ name: "Error", message: "top", code: "23505" });
    expect(out.details).toEqual({ token: REDACTED });
    expect(out.stack).toContain("top");
    expect(out.cause).toMatchObject({ name: "Error", message: "root cause" });
  });

  it("marks real cycles but writes shared objects in full", () => {
    const shared = { id: 1 };
    const cyclic: Record<string, unknown> = { name: "loop" };
    cyclic.self = cyclic;

    expect(sanitizeFields({ a: shared, b: shared })).toEqual({ a: { id: 1 }, b: { id: 1 } });
    expect(sanitizeFields({ cyclic })).toEqual({ cyclic: { name: "loop", self: "[Circular]" } });
  });

  it("cuts very deep objects", () => {
    const deep = { a: { b: { c: { d: { e: { f: { g: { h: 1 } } } } } } } };
    expect(JSON.stringify(sanitizeFields(deep))).toContain("[Truncated]");
  });

  it("makes dates, bigints and functions JSON-safe", () => {
    const out = sanitizeFields({
      at: new Date("2026-01-02T03:04:05.000Z"),
      big: BigInt(10),
      fn: function namedFn() {},
    });
    expect(out).toEqual({ at: "2026-01-02T03:04:05.000Z", big: "10", fn: "[Function namedFn]" });
    expect(() => JSON.stringify(out)).not.toThrow();
  });
});
