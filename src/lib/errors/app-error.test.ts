import { describe, expect, it } from "vitest";
import { z } from "zod";

import { AppError, ERROR_CODES, isErrorCode, toAppError, validationError } from ".";

describe("ERROR_CODES", () => {
  it("has the 15 standard codes from §19.1 plus SUBSCRIPTION_INACTIVE and MFA_REQUIRED", () => {
    expect(Object.keys(ERROR_CODES).sort()).toEqual(
      [
        "UNAUTHENTICATED",
        "FORBIDDEN",
        "MFA_REQUIRED",
        "NOT_A_MEMBER",
        "MODULE_NOT_ENTITLED",
        "MODULE_DISABLED",
        "FEATURE_DISABLED",
        "QUOTA_EXCEEDED",
        "SUBSCRIPTION_READ_ONLY",
        "SUBSCRIPTION_INACTIVE",
        "VALIDATION_FAILED",
        "NOT_FOUND",
        "CONFLICT",
        "SLOT_UNAVAILABLE",
        "INSUFFICIENT_STOCK",
        "RATE_LIMITED",
        "INTERNAL",
      ].sort(),
    );
  });

  it("uses 402 for quota and read-only subscriptions, and 429 only for rate limits", () => {
    expect(ERROR_CODES.QUOTA_EXCEEDED.status).toBe(402);
    expect(ERROR_CODES.SUBSCRIPTION_READ_ONLY.status).toBe(402);
    const with429 = Object.entries(ERROR_CODES).filter(([, v]) => v.status === 429);
    expect(with429.map(([code]) => code)).toEqual(["RATE_LIMITED"]);
  });

  it("maps the guard checks to the statuses in §14", () => {
    expect(ERROR_CODES.UNAUTHENTICATED.status).toBe(401);
    expect(ERROR_CODES.MODULE_NOT_ENTITLED.status).toBe(403);
    expect(ERROR_CODES.MODULE_DISABLED.status).toBe(403);
    expect(ERROR_CODES.FEATURE_DISABLED.status).toBe(404);
    expect(ERROR_CODES.INTERNAL.status).toBe(500);
  });

  it("recognises only known codes", () => {
    expect(isErrorCode("CONFLICT")).toBe(true);
    expect(isErrorCode("conflict")).toBe(false);
    expect(isErrorCode("toString")).toBe(false);
    expect(isErrorCode(42)).toBe(false);
  });
});

describe("AppError", () => {
  it("takes status and default message from the code", () => {
    const error = new AppError("SLOT_UNAVAILABLE");
    expect(error).toBeInstanceOf(Error);
    expect(error.status).toBe(409);
    expect(error.message).toBe(ERROR_CODES.SLOT_UNAVAILABLE.message);
    expect(error.isServerError).toBe(false);
  });

  it("keeps a custom message, details and cause", () => {
    const cause = new Error("unique_violation");
    const error = new AppError("CONFLICT", {
      message: "Email already used",
      details: { field: "email" },
      cause,
    });
    expect(error.message).toBe("Email already used");
    expect(error.details).toEqual({ field: "email" });
    expect(error.cause).toBe(cause);
  });

  it("treats INTERNAL as a server error", () => {
    expect(new AppError("INTERNAL").isServerError).toBe(true);
  });
});

describe("toAppError", () => {
  it("returns an AppError unchanged", () => {
    const error = new AppError("NOT_FOUND");
    expect(toAppError(error)).toBe(error);
  });

  it("turns a Zod error into VALIDATION_FAILED with dotted issue paths", () => {
    const schema = z.object({ items: z.array(z.object({ qty: z.number().positive() })) });
    const result = schema.safeParse({ items: [{ qty: 1 }, { qty: -2 }] });
    expect(result.success).toBe(false);

    const error = toAppError(result.error);
    expect(error.code).toBe("VALIDATION_FAILED");
    expect(error.status).toBe(422);
    expect(error.details).toEqual({
      issues: [{ path: "items.1.qty", message: expect.any(String) }],
    });
  });

  it("turns anything else into INTERNAL and keeps it as the cause", () => {
    const original = new TypeError("boom");
    const error = toAppError(original);
    expect(error.code).toBe("INTERNAL");
    expect(error.cause).toBe(original);
    expect(toAppError("a string").code).toBe("INTERNAL");
  });

  it("validationError allows a custom message", () => {
    const result = z.string().safeParse(1);
    if (result.success) throw new Error("expected failure");
    expect(validationError(result.error, "Bad name").message).toBe("Bad name");
  });
});
