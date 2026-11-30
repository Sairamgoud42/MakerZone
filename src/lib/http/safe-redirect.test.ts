import { describe, expect, it } from "vitest";

import { safeNextPath } from "./safe-redirect";

describe("safeNextPath", () => {
  it.each([
    ["/dashboard", "/dashboard"],
    ["/appointments?date=2026-12-01#today", "/appointments?date=2026-12-01#today"],
    ["/a/../b", "/b"],
  ])("keeps the same-site path %s", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    "",
    "dashboard",
    "//evil.com",
    "/\\evil.com",
    "https://evil.com",
    "javascript:alert(1)",
    "/%5C%5Cevil.com".replace("%5C%5C", "\\\\"),
  ])("falls back for %j", (input) => {
    expect(safeNextPath(input, "/home")).toBe("/home");
  });
});
