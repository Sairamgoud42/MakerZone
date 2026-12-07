import { describe, expect, it } from "vitest";

import {
  WEEKDAY_NUMBER,
  oneOffBreakSchema,
  scheduleSchema,
  shiftsFromBranchHours,
  shortTime,
  sortByWeek,
  todayIn,
  weekdayOf,
} from "./schedule";

const MAIN = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const NORTH = "6fa459ea-ee8a-4ca4-894e-db77e160355e";

const messages = (result: { error?: { issues: { message: string; path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`) ?? [];

describe("weekdays", () => {
  it("maps Postgres weekday numbers both ways (0 = Sunday)", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(weekdayOf)).toEqual([
      "sun",
      "mon",
      "tue",
      "wed",
      "thu",
      "fri",
      "sat",
    ]);
    for (const day of ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const) {
      expect(weekdayOf(WEEKDAY_NUMBER[day])).toBe(day);
    }
  });

  it("sorts Monday first, then by start", () => {
    expect(
      sortByWeek([
        { weekday: "sun" as const, start: "09:00" },
        { weekday: "mon" as const, start: "14:00" },
        { weekday: "mon" as const, start: "09:00" },
      ]),
    ).toEqual([
      { weekday: "mon", start: "09:00" },
      { weekday: "mon", start: "14:00" },
      { weekday: "sun", start: "09:00" },
    ]);
  });

  it("shortens Postgres times", () => {
    expect(shortTime("09:30:00")).toBe("09:30");
  });
});

describe("todayIn", () => {
  it("is the calendar date in the time zone", () => {
    const now = new Date("2026-12-05T20:00:00Z");
    expect(todayIn("Asia/Kolkata", now)).toBe("2026-12-06");
    expect(todayIn("UTC", now)).toBe("2026-12-05");
    expect(todayIn("America/New_York", now)).toBe("2026-12-05");
  });
});

describe("scheduleSchema", () => {
  it("accepts split shifts at two branches and a lunch break", () => {
    const schedule = {
      hours: [
        { weekday: "mon", branchId: MAIN, start: "09:00", end: "13:00" },
        { weekday: "mon", branchId: NORTH, start: "14:00", end: "18:00" },
        { weekday: "tue", branchId: MAIN, start: " 10:00 ", end: "19:00" },
      ],
      breaks: [{ weekday: "tue", start: "13:00", end: "14:00" }],
    };
    const parsed = scheduleSchema.parse(schedule);
    expect(parsed.hours[2].start).toBe("10:00");
    expect(scheduleSchema.parse({ hours: [], breaks: [] })).toEqual({ hours: [], breaks: [] });
  });

  it("refuses shifts that overlap on a day, whatever the branch", () => {
    const result = scheduleSchema.safeParse({
      hours: [
        { weekday: "mon", branchId: MAIN, start: "09:00", end: "13:00" },
        { weekday: "mon", branchId: NORTH, start: "12:30", end: "18:00" },
        { weekday: "tue", branchId: MAIN, start: "12:30", end: "18:00" },
      ],
      breaks: [],
    });
    expect(messages(result)).toEqual(["hours.1.start: Overlaps another shift that day."]);
  });

  it("lets one shift end when the next starts", () => {
    expect(
      scheduleSchema.safeParse({
        hours: [
          { weekday: "mon", branchId: MAIN, start: "09:00", end: "13:00" },
          { weekday: "mon", branchId: MAIN, start: "13:00", end: "18:00" },
        ],
        breaks: [],
      }).success,
    ).toBe(true);
  });

  it("refuses more than 4 a day, backwards times and bad values", () => {
    const five = ["08", "10", "12", "14", "16"].map((h) => ({
      weekday: "wed",
      start: `${h}:00`,
      end: `${h}:30`,
    }));
    expect(messages(scheduleSchema.safeParse({ hours: [], breaks: five }))).toEqual([
      "breaks.4: At most 4 breaks a day.",
    ]);
    expect(
      messages(
        scheduleSchema.safeParse({
          hours: [{ weekday: "mon", branchId: MAIN, start: "18:00", end: "09:00" }],
          breaks: [],
        }),
      ),
    ).toEqual(["hours.0.end: End after it starts."]);
    expect(
      messages(
        scheduleSchema.safeParse({
          hours: [{ weekday: "funday", branchId: "main", start: "9:00", end: "24:00" }],
          breaks: [],
        }),
      ),
    ).toEqual([
      "hours.0.weekday: Choose a weekday.",
      "hours.0.branchId: Choose a branch.",
      "hours.0.start: Use 24-hour time, e.g. 09:30.",
      "hours.0.end: Use 24-hour time, e.g. 09:30.",
    ]);
    expect(scheduleSchema.safeParse({ hours: [] }).success).toBe(false);
  });
});

describe("oneOffBreakSchema", () => {
  it("parses a date, times and an optional reason", () => {
    expect(
      oneOffBreakSchema.parse({ date: "2026-12-24", start: "15:00", end: "16:00", reason: " " }),
    ).toEqual({ date: "2026-12-24", start: "15:00", end: "16:00" });
    expect(
      oneOffBreakSchema.parse({ date: "2026-12-24", start: "15:00", end: "16:00", reason: "Bank" })
        .reason,
    ).toBe("Bank");
  });

  it("refuses a bad date, backwards times and a long reason", () => {
    expect(
      messages(oneOffBreakSchema.safeParse({ date: "24/12/2026", start: "15:00", end: "16:00" })),
    ).toEqual(["date: Choose a date."]);
    expect(
      messages(oneOffBreakSchema.safeParse({ date: "2026-12-24", start: "16:00", end: "15:00" })),
    ).toEqual(["end: End after it starts."]);
    expect(
      oneOffBreakSchema.safeParse({
        date: "2026-12-24",
        start: "15:00",
        end: "16:00",
        reason: "x".repeat(201),
      }).success,
    ).toBe(false);
  });
});

describe("shiftsFromBranchHours", () => {
  it("turns opening hours into shifts at that branch", () => {
    expect(
      shiftsFromBranchHours(MAIN, {
        mon: [
          { open: "09:00", close: "13:00" },
          { open: "14:00", close: "19:00" },
        ],
        sun: [],
        sat: [{ open: "10:00", close: "16:00" }],
      }),
    ).toEqual([
      { weekday: "mon", branchId: MAIN, start: "09:00", end: "13:00" },
      { weekday: "mon", branchId: MAIN, start: "14:00", end: "19:00" },
      { weekday: "sat", branchId: MAIN, start: "10:00", end: "16:00" },
    ]);
  });
});
