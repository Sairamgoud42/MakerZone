import { describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";

import { toAppErrorFromDatabase, violatedConstraint } from "./errors";

const dbError = (code: string, message = "boom", details: string | null = null) => ({
  code,
  message,
  details,
  hint: null,
});

describe("toAppErrorFromDatabase", () => {
  it.each([
    ["28000", "UNAUTHENTICATED"],
    ["PGRST301", "UNAUTHENTICATED"],
    ["42501", "FORBIDDEN"],
    ["23505", "CONFLICT"],
    ["23P01", "CONFLICT"],
    ["23514", "VALIDATION_FAILED"],
    ["22P02", "VALIDATION_FAILED"],
    ["P0002", "NOT_FOUND"],
    ["XX000", "INTERNAL"],
  ])("maps SQLSTATE %s to %s", (sqlstate, expected) => {
    expect(toAppErrorFromDatabase(dbError(sqlstate)).code).toBe(expected);
  });

  it("puts a known constraint on its form field", () => {
    const error = toAppErrorFromDatabase(
      dbError("23505", 'duplicate key value violates unique constraint "tenants_slug_key"'),
      { fields: { tenants_slug_key: { path: "slug", message: "This address is already taken." } } },
    );
    expect(error).toMatchObject({
      code: "CONFLICT",
      message: "This address is already taken.",
      details: {
        issues: [{ path: "slug", message: "This address is already taken." }],
        constraint: "tenants_slug_key",
      },
    });
  });

  it("uses custom handlers for codes raised on purpose", () => {
    const error = toAppErrorFromDatabase(dbError("MZ001"), {
      codes: { MZ001: () => new AppError("FORBIDDEN", { message: "Limit reached." }) },
    });
    expect(error).toMatchObject({ code: "FORBIDDEN", message: "Limit reached." });
  });

  it("keeps the original error as the cause (logged, never sent)", () => {
    const original = dbError("XX000", "secret internals");
    expect(toAppErrorFromDatabase(original).cause).toBe(original);
  });
});

describe("violatedConstraint", () => {
  it("reads the constraint from the message or the details", () => {
    expect(violatedConstraint(dbError("23514", 'violates check constraint "a_check"'))).toBe(
      "a_check",
    );
    expect(violatedConstraint(dbError("23514", "x", 'Key violates constraint "b_check"'))).toBe(
      "b_check",
    );
    expect(violatedConstraint(dbError("23514", "no name here"))).toBeUndefined();
  });
});
