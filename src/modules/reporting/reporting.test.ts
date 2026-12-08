import { describe, expect, it } from "vitest";

import {
  addDays,
  change,
  comparedWith,
  dashboardQuerySchema,
  daysBetween,
  periodRange,
  todayIn,
} from "./dashboard";

describe("dates", () => {
  it("move by whole days across months and years", () => {
    expect(addDays("2026-12-08", -6)).toBe("2026-12-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-12-02", "2026-12-08")).toBe(7);
    expect(daysBetween("2026-12-08", "2026-12-08")).toBe(1);
  });

  it("take today from the business's clock", () => {
    // 20:00 UTC on 8 Dec is already 9 Dec in India, still 8 Dec in New York.
    const now = new Date("2026-12-08T20:00:00Z");
    expect(todayIn("Asia/Kolkata", now)).toBe("2026-12-09");
    expect(todayIn("America/New_York", now)).toBe("2026-12-08");
  });
});

describe("periodRange", () => {
  it("ends every period today", () => {
    expect(periodRange("today", "2026-12-08")).toEqual({ from: "2026-12-08", to: "2026-12-08" });
    expect(periodRange("7d", "2026-12-08")).toEqual({ from: "2026-12-02", to: "2026-12-08" });
    expect(periodRange("30d", "2026-12-08")).toEqual({ from: "2026-11-09", to: "2026-12-08" });
    expect(periodRange("month", "2026-12-08")).toEqual({ from: "2026-12-01", to: "2026-12-08" });
  });

  it("names what it is compared with", () => {
    expect(comparedWith(1)).toBe("yesterday");
    expect(comparedWith(7)).toBe("the 7 days before");
  });
});

describe("change", () => {
  it("is a fraction of what came before, or null after nothing", () => {
    expect(change(150, 100)).toBe(0.5);
    expect(change(50, 100)).toBe(-0.5);
    expect(change(0, 0)).toBeNull();
    expect(change(10, 0)).toBeNull();
  });
});

describe("dashboardQuerySchema", () => {
  it("takes two dates and an optional branch", () => {
    expect(
      dashboardQuerySchema.parse({ from: "2026-12-01", to: "2026-12-08", branchId: "" }),
    ).toEqual({ from: "2026-12-01", to: "2026-12-08" });
  });

  it("refuses a range that ends first, runs too long or isn't dates", () => {
    const issue = (input: unknown) =>
      dashboardQuerySchema.safeParse(input).error?.issues.map((i) => i.message);
    expect(issue({ from: "2026-12-08", to: "2026-12-01" })).toEqual(["End on or after the start."]);
    expect(issue({ from: "2025-12-01", to: "2026-12-08" })).toEqual(["Pick at most 366 days."]);
    expect(issue({ from: "8 Dec", to: "2026-12-08" })).toEqual(["Use a date (YYYY-MM-DD)."]);
    expect(issue({ from: "2026-12-01", to: "2026-12-08", branchId: "main" })).toEqual([
      "Use a branch id.",
    ]);
  });
});
