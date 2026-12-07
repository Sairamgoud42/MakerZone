import { describe, expect, it } from "vitest";

import {
  describeHolidayHours,
  holidaySchema,
  listHolidaysQuerySchema,
  updateHolidaySchema,
} from "./holidays";

const MAIN = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";

const messages = (result: { error?: { issues: { message: string; path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`) ?? [];

describe("holidaySchema", () => {
  it("defaults to a full day at every branch", () => {
    expect(holidaySchema.parse({ date: "2027-01-26", name: " Republic Day " })).toEqual({
      date: "2027-01-26",
      name: "Republic Day",
      branchId: null,
      isFullDay: true,
      start: null,
      end: null,
    });
  });

  it("drops times from a full day, and takes a branch", () => {
    expect(
      holidaySchema.parse({
        date: "2026-11-08",
        name: "Diwali",
        branchId: MAIN,
        isFullDay: true,
        start: "14:00",
        end: "",
      }),
    ).toMatchObject({ branchId: MAIN, isFullDay: true, start: null, end: null });
    expect(holidaySchema.parse({ date: "2026-11-08", name: "Diwali", branchId: "" }).branchId).toBe(
      null,
    );
  });

  it("needs closed hours for part of a day", () => {
    expect(
      holidaySchema.parse({
        date: "2026-11-07",
        name: "Diwali eve",
        isFullDay: false,
        start: "15:00",
        end: "23:00",
      }),
    ).toMatchObject({ isFullDay: false, start: "15:00", end: "23:00" });
    expect(
      messages(holidaySchema.safeParse({ date: "2026-11-07", name: "Eve", isFullDay: false })),
    ).toEqual(["start: Enter when it closes.", "end: Enter when it opens again."]);
    expect(
      messages(
        holidaySchema.safeParse({
          date: "2026-11-07",
          name: "Eve",
          isFullDay: false,
          start: "18:00",
          end: "15:00",
        }),
      ),
    ).toEqual(["end: End after it starts."]);
  });

  it("refuses a missing name, a bad date and unknown keys", () => {
    expect(messages(holidaySchema.safeParse({ date: "2026-11-08", name: " " }))).toEqual([
      "name: Give the holiday a name.",
    ]);
    expect(messages(holidaySchema.safeParse({ date: "8 Nov", name: "Diwali" }))).toEqual([
      "date: Choose a date.",
    ]);
    expect(
      holidaySchema.safeParse({ date: "2026-11-08", name: "Diwali", recurring: true }).success,
    ).toBe(false);
  });
});

describe("updateHolidaySchema", () => {
  it("keeps only what changes; a full day clears the times", () => {
    expect(updateHolidaySchema.parse({ name: "Deepavali" })).toEqual({ name: "Deepavali" });
    expect(updateHolidaySchema.parse({ isFullDay: true })).toEqual({
      isFullDay: true,
      start: null,
      end: null,
    });
    expect(updateHolidaySchema.parse({ isFullDay: false, start: "15:00", end: "20:00" })).toEqual({
      isFullDay: false,
      start: "15:00",
      end: "20:00",
    });
    expect(
      updateHolidaySchema.safeParse({ isFullDay: false, start: "20:00", end: "15:00" }).success,
    ).toBe(false);
  });
});

describe("listHolidaysQuerySchema and describeHolidayHours", () => {
  it("parses the query and describes the hours", () => {
    expect(listHolidaysQuerySchema.parse({ from: "2026-01-01", branchId: "" })).toEqual({
      from: "2026-01-01",
    });
    expect(listHolidaysQuerySchema.safeParse({ branchId: "main" }).success).toBe(false);
    expect(describeHolidayHours({ isFullDay: true, start: null, end: null })).toBe(
      "Closed all day",
    );
    expect(describeHolidayHours({ isFullDay: false, start: "15:00", end: "23:00" })).toBe(
      "Closed 15:00–23:00",
    );
  });
});
