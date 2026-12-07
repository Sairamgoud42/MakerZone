import { describe, expect, it } from "vitest";

import {
  addDays,
  dayLabel,
  dayOfWeek,
  fromLocal,
  labelMinutes,
  layoutLanes,
  mergeSpans,
  minutesLabel,
  previewMove,
  snapMinutes,
  spanOnDay,
  startOfWeek,
  toLocal,
  weekDates,
  zoneOffsetMinutes,
} from "./calendar";

const NY = "America/New_York";
const IN = "Asia/Kolkata";

describe("toLocal and fromLocal", () => {
  it("convert on the branch's clock, whatever the browser's", () => {
    expect(toLocal("2027-01-04T04:30:00Z", IN)).toEqual({ date: "2027-01-04", minutes: 600 });
    expect(fromLocal("2027-01-04", 600, IN).toISOString()).toBe("2027-01-04T04:30:00.000Z");
    expect(toLocal("2027-01-03T20:00:00Z", IN)).toEqual({ date: "2027-01-04", minutes: 90 });
    expect(zoneOffsetMinutes(Date.parse("2027-01-04T00:00:00Z"), IN)).toBe(330);
  });

  it("follow daylight saving", () => {
    expect(fromLocal("2027-03-07", 120, NY).toISOString()).toBe("2027-03-07T07:00:00.000Z");
    expect(fromLocal("2027-03-14", 180, NY).toISOString()).toBe("2027-03-14T07:00:00.000Z");
    expect(fromLocal("2027-07-01", 600, NY).toISOString()).toBe("2027-07-01T14:00:00.000Z");
    expect(toLocal("2027-07-01T14:00:00Z", NY)).toEqual({ date: "2027-07-01", minutes: 600 });
  });

  it("move a time skipped when clocks go forward past the gap, and take the first of a repeated one", () => {
    expect(fromLocal("2027-03-14", 150, NY).toISOString()).toBe("2027-03-14T07:30:00.000Z");
    expect(toLocal(fromLocal("2027-03-14", 150, NY), NY)).toEqual({
      date: "2027-03-14",
      minutes: 210,
    });
    expect(fromLocal("2027-11-07", 90, NY).toISOString()).toBe("2027-11-07T05:30:00.000Z");
  });
});

describe("dates", () => {
  it("count days across months and years", () => {
    expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("start weeks on Monday and number days from Sunday", () => {
    expect(dayOfWeek("2027-01-03")).toBe(0);
    expect(dayOfWeek("2027-01-04")).toBe(1);
    expect(startOfWeek("2027-01-04")).toBe("2027-01-04");
    expect(startOfWeek("2027-01-10")).toBe("2027-01-04");
    expect(weekDates("2027-01-06")).toEqual([
      "2027-01-04",
      "2027-01-05",
      "2027-01-06",
      "2027-01-07",
      "2027-01-08",
      "2027-01-09",
      "2027-01-10",
    ]);
    expect(dayLabel("2027-01-04")).toMatch(/Mon.*4.*Jan/);
  });
});

describe("minutes", () => {
  it("label, parse and snap", () => {
    expect(minutesLabel(545)).toBe("09:05");
    expect(minutesLabel(0)).toBe("00:00");
    expect(labelMinutes("13:45")).toBe(825);
    expect(snapMinutes(554, 15)).toBe(540);
    expect(snapMinutes(-3, 15)).toBe(0);
  });
});

describe("layoutLanes", () => {
  it("puts overlapping spans side by side and reuses free lanes", () => {
    const a = { id: "a", start: 0, end: 60 };
    const b = { id: "b", start: 30, end: 90 };
    const c = { id: "c", start: 60, end: 120 };
    const d = { id: "d", start: 200, end: 260 };
    expect(layoutLanes([d, c, b, a]).map((p) => [p.item.id, p.lane, p.lanes])).toEqual([
      ["a", 0, 2],
      ["b", 1, 2],
      ["c", 0, 2],
      ["d", 0, 1],
    ]);
    expect(layoutLanes([])).toEqual([]);
  });
});

describe("spanOnDay and mergeSpans", () => {
  it("cut an appointment to the part on a day", () => {
    const [start, end] = ["2027-01-04T04:30:00Z", "2027-01-04T05:15:00Z"];
    expect(spanOnDay(start, end, "2027-01-04", IN)).toEqual({ start: 600, end: 645 });
    expect(spanOnDay(start, end, "2027-01-05", IN)).toBeNull();
    // 23:00 to 01:00 in Kolkata: on both days.
    const late = ["2027-01-04T17:30:00Z", "2027-01-04T19:30:00Z"] as const;
    expect(spanOnDay(...late, "2027-01-04", IN)).toEqual({ start: 1380, end: 1440 });
    expect(spanOnDay(...late, "2027-01-05", IN)).toEqual({ start: 0, end: 60 });
    // Ending at midnight: nothing the next day.
    expect(spanOnDay("2027-01-04T17:30:00Z", "2027-01-04T18:30:00Z", "2027-01-05", IN)).toBeNull();
  });

  it("join overlapping and touching hours", () => {
    expect(
      mergeSpans([
        { start: 780, end: 1080 },
        { start: 540, end: 780 },
        { start: 600, end: 700 },
        { start: 1140, end: 1200 },
      ]),
    ).toEqual([
      { start: 540, end: 1080 },
      { start: 1140, end: 1200 },
    ]);
  });
});

describe("previewMove", () => {
  const line = (id: string, position: number, staffId: string, start: string, end: string) => ({
    id,
    position,
    staffId,
    startAt: start,
    endAt: end,
    blockedStart: start,
    blockedEnd: end,
  });
  const appointment = {
    id: "a",
    version: 3,
    startAt: "2027-01-04T04:30:00.000Z",
    endAt: "2027-01-04T05:30:00.000Z",
    primaryStaffId: "asha",
    lines: [
      line("l1", 1, "asha", "2027-01-04T04:30:00.000Z", "2027-01-04T05:00:00.000Z"),
      line("l2", 2, "ravi", "2027-01-04T05:00:00.000Z", "2027-01-04T05:30:00.000Z"),
    ],
  };

  it("shifts every service with the start", () => {
    const moved = previewMove(appointment, "2027-01-05T06:00:00.000Z");
    expect(moved.startAt).toBe("2027-01-05T06:00:00.000Z");
    expect(moved.endAt).toBe("2027-01-05T07:00:00.000Z");
    expect(moved.lines.map((l) => [l.startAt, l.blockedEnd])).toEqual([
      ["2027-01-05T06:00:00.000Z", "2027-01-05T06:30:00.000Z"],
      ["2027-01-05T06:30:00.000Z", "2027-01-05T07:00:00.000Z"],
    ]);
    expect(moved.version).toBe(3);
  });

  it("gives one service to someone else; the first one's staff leads", () => {
    const moved = previewMove(appointment, appointment.startAt, { lineId: "l1", staffId: "meera" });
    expect(moved.lines.map((l) => l.staffId)).toEqual(["meera", "ravi"]);
    expect(moved.primaryStaffId).toBe("meera");
    expect(
      previewMove(appointment, appointment.startAt, { lineId: "l2", staffId: "meera" })
        .primaryStaffId,
    ).toBe("asha");
  });
});
