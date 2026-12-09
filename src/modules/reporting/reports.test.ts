import { describe, expect, it } from "vitest";

import {
  busyShare,
  defaultInterval,
  isReportKey,
  presetOf,
  presetRange,
  reportHasInterval,
  reportQuerySchema,
} from "./reports";

describe("presetRange", () => {
  it("ends every preset today but last month", () => {
    const today = "2026-12-09";
    expect(presetRange("7d", today)).toEqual({ from: "2026-12-03", to: today });
    expect(presetRange("30d", today)).toEqual({ from: "2026-11-10", to: today });
    expect(presetRange("month", today)).toEqual({ from: "2026-12-01", to: today });
    expect(presetRange("last_month", today)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(presetRange("year", today)).toEqual({ from: "2026-01-01", to: today });
  });

  it("takes last month across a year and a short February", () => {
    expect(presetRange("last_month", "2027-01-15")).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(presetRange("last_month", "2028-03-01")).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
  });

  it("knows a range that is a preset", () => {
    expect(presetOf("2026-12-01", "2026-12-09", "2026-12-09")).toBe("month");
    expect(presetOf("2026-11-01", "2026-11-30", "2026-12-09")).toBe("last_month");
    expect(presetOf("2026-12-02", "2026-12-09", "2026-12-09")).toBeUndefined();
  });
});

describe("reports", () => {
  it("knows its reports and which split by day or month", () => {
    expect(isReportKey("staff")).toBe(true);
    expect(isReportKey("dashboard")).toBe(false);
    expect(reportHasInterval("sales")).toBe(true);
    expect(reportHasInterval("appointments")).toBe(true);
    expect(reportHasInterval("customers")).toBe(false);
  });

  it("goes month by month past two months", () => {
    expect(defaultInterval(31)).toBe("day");
    expect(defaultInterval(62)).toBe("day");
    expect(defaultInterval(63)).toBe("month");
  });

  it("says how busy someone was, if they had hours", () => {
    expect(busyShare(240, 480)).toBe(0.5);
    expect(busyShare(0, 480)).toBe(0);
    expect(busyShare(60, 0)).toBeNull();
  });
});

describe("reportQuerySchema", () => {
  it("splits by day unless asked", () => {
    expect(reportQuerySchema.parse({ from: "2026-12-01", to: "2026-12-09" })).toEqual({
      from: "2026-12-01",
      to: "2026-12-09",
      interval: "day",
    });
    expect(
      reportQuerySchema.parse({
        from: "2026-01-01",
        to: "2026-12-09",
        interval: "month",
        branchId: "",
      }),
    ).toEqual({ from: "2026-01-01", to: "2026-12-09", interval: "month" });
  });

  it("keeps the dashboard's checks on the dates", () => {
    const issues = (input: object) =>
      reportQuerySchema.safeParse(input).error?.issues.map((i) => [i.path.join("."), i.message]);
    expect(issues({ from: "2026-12-09", to: "2026-12-01" })).toEqual([
      ["to", "End on or after the start."],
    ]);
    expect(issues({ from: "2025-01-01", to: "2026-12-09" })).toEqual([
      ["to", "Pick at most 366 days."],
    ]);
    expect(issues({ from: "2026-12-01", to: "2026-12-09", interval: "week" })).toEqual([
      ["interval", "Use day or month."],
    ]);
  });
});
