import { describe, expect, it } from "vitest";

import { brandStyle } from "./brand";

describe("brandStyle", () => {
  it("re-points --primary at the brand, which :root has already resolved", () => {
    expect(brandStyle("#0D9488")).toEqual({
      "--brand": "#0d9488",
      "--brand-foreground": "#171717",
      "--primary": "var(--brand)",
      "--primary-foreground": "var(--brand-foreground)",
    });
  });

  it("keeps the platform default for a missing or invalid colour", () => {
    expect(brandStyle(null)).toBeUndefined();
    expect(brandStyle("red; background: url(x)")).toBeUndefined();
  });
});
