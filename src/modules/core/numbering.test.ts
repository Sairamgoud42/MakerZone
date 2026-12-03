import { describe, expect, it } from "vitest";

import { documentSeriesSchema, formatDocumentNumber, fyPart } from "./numbering";

describe("formatDocumentNumber", () => {
  it("joins prefix, year and padded value", () => {
    expect(fyPart("2026-27")).toBe("26-27/");
    expect(
      formatDocumentNumber({ prefix: "GLW/", includeFy: true, padding: 4 }, "2026-27", 7),
    ).toBe("GLW/26-27/0007");
    expect(
      formatDocumentNumber({ prefix: "NTH-", includeFy: false, padding: 3 }, "2026-27", 12),
    ).toBe("NTH-012");
  });

  it("never truncates a value longer than the padding", () => {
    expect(
      formatDocumentNumber({ prefix: "A/", includeFy: false, padding: 2 }, "2026-27", 1234),
    ).toBe("A/1234");
  });
});

describe("documentSeriesSchema", () => {
  const base = { includeFy: true, padding: "4", resetYearly: true };

  it("upper-cases the prefix and coerces digits", () => {
    expect(documentSeriesSchema.parse({ ...base, prefix: " glw/ " })).toEqual({
      prefix: "GLW/",
      includeFy: true,
      padding: 4,
      resetYearly: true,
    });
  });

  it("refuses a prefix ending in a digit (numbers could collide)", () => {
    const result = documentSeriesSchema.safeParse({ ...base, prefix: "GLW1" });
    expect(result.error?.issues[0]?.message).toBe(
      "End with a letter, / or - so numbers stay unique.",
    );
  });

  it("refuses characters GST doesn't allow", () => {
    expect(documentSeriesSchema.safeParse({ ...base, prefix: "GLW_" }).success).toBe(false);
  });

  it("keeps a number within 16 characters", () => {
    // 7 + "26-27/" = 13 > 12: the prefix is too long with the year.
    expect(
      documentSeriesSchema.safeParse({ ...base, prefix: "ABCDEF/" }).error?.issues[0],
    ).toMatchObject({ path: ["prefix"], message: "With the year, use up to 6 characters." });
    // 6 + 6 + 5 = 17: too many digits.
    expect(
      documentSeriesSchema.safeParse({ ...base, prefix: "ABCDE/", padding: 5 }).error?.issues[0],
    ).toMatchObject({
      path: ["padding"],
      message: "GST allows 16 characters: use at most 4 digits.",
    });
    // Without the year there is room.
    expect(
      documentSeriesSchema.safeParse({ ...base, prefix: "ABCDEF/", includeFy: false, padding: 5 })
        .success,
    ).toBe(true);
  });
});
