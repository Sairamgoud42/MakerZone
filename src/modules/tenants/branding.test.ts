import { describe, expect, it } from "vitest";

import {
  brandingFilePath,
  brandingFileProblem,
  brandingSettingsSchema,
  brandingFileKindSchema,
} from "./branding";

const TENANT = "0f8fad5b-d9cb-469f-a165-70867728950e";
const ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

describe("brandingFileProblem", () => {
  it.each([
    ["logo", "image/png", 200_000],
    ["logo", "image/jpeg", 1024 * 1024],
    ["logo", "image/webp", 10],
    ["favicon", "image/png", 4096],
    ["favicon", "image/x-icon", 4096],
    ["favicon", "image/vnd.microsoft.icon", 256 * 1024],
  ] as const)("accepts a %s as %s", (kind, type, size) => {
    expect(brandingFileProblem(kind, { type, size })).toBeNull();
  });

  it("refuses SVG, which can carry script", () => {
    expect(brandingFileProblem("logo", { type: "image/svg+xml", size: 100 })).toBe(
      "Use a PNG, JPEG or WebP image.",
    );
  });

  it("refuses a JPEG favicon", () => {
    expect(brandingFileProblem("favicon", { type: "image/jpeg", size: 100 })).toBe(
      "Use a PNG or ICO image.",
    );
  });

  it("refuses files over the limit, naming the limit", () => {
    expect(brandingFileProblem("logo", { type: "image/png", size: 1024 * 1024 + 1 })).toBe(
      "The image must be at most 1 MB.",
    );
    expect(brandingFileProblem("favicon", { type: "image/png", size: 256 * 1024 + 1 })).toBe(
      "The image must be at most 256 KB.",
    );
  });

  it("refuses an empty file", () => {
    expect(brandingFileProblem("logo", { type: "image/png", size: 0 })).toBe("This file is empty.");
  });
});

describe("brandingFilePath", () => {
  it("builds the only path the database accepts", () => {
    expect(brandingFilePath(TENANT, "logo", "image/jpeg", ID)).toBe(
      `${TENANT}/branding/logo/${ID}.jpg`,
    );
    expect(brandingFilePath(TENANT, "favicon", "image/vnd.microsoft.icon", ID)).toBe(
      `${TENANT}/branding/favicon/${ID}.ico`,
    );
  });

  it("throws for a type the kind does not allow", () => {
    expect(() => brandingFilePath(TENANT, "favicon", "image/webp", ID)).toThrow();
  });
});

describe("brandingSettingsSchema", () => {
  const base = { appName: "", primaryColour: "#ABC", secondaryColour: "", theme: "dark" };

  it("normalises colours and turns blanks into null", () => {
    expect(
      brandingSettingsSchema.parse({ ...base, emailFromName: "  ", invoiceFooter: " Thanks! " }),
    ).toEqual({
      appName: null,
      primaryColour: "#aabbcc",
      secondaryColour: null,
      theme: "dark",
      emailFromName: null,
      invoiceFooter: "Thanks!",
    });
  });

  it("limits the email sender name and invoice footer", () => {
    const result = brandingSettingsSchema.safeParse({
      ...base,
      emailFromName: "x".repeat(101),
      invoiceFooter: "x".repeat(1001),
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path[0])).toEqual(["emailFromName", "invoiceFooter"]);
  });
});

describe("brandingFileKindSchema", () => {
  it("knows logo and favicon only", () => {
    expect(brandingFileKindSchema.safeParse("logo").success).toBe(true);
    expect(brandingFileKindSchema.safeParse("banner").success).toBe(false);
  });
});
