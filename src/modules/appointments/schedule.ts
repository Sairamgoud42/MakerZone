/**
 * When staff work (FR-APT-03, FR-APT-04, Task 7.2): the weekly schedule
 * (shifts per weekday and branch, plus recurring breaks) and one-off breaks.
 * Client-safe. Times are local wall-clock times at the branch ("09:30"). The
 * database (set_staff_schedule, create_staff_break) checks every rule again.
 */
import { z } from "zod";

import { WEEKDAYS, type Weekday } from "@/modules/tenants";

/** Postgres weekday numbers (extract(dow): 0 = Sunday), as the tables store them. */
export const WEEKDAY_NUMBER: Readonly<Record<Weekday, number>> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

/** 0 → "sun", 1 → "mon", … */
export function weekdayOf(dow: number): Weekday {
  return WEEKDAYS[(dow + 6) % 7];
}

/** Today's date in a time zone, "2026-12-05". */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** "10:00:00" (Postgres time) → "10:00". */
export const shortTime = (value: string): string => value.slice(0, 5);

export const timeOfDay = z
  .string({ error: "Enter a time." })
  .trim()
  .regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, { error: "Use 24-hour time, e.g. 09:30." });

export const isoDate = z.iso.date({ error: "Choose a date." });

const weekday = z.enum(WEEKDAYS, { error: "Choose a weekday." });

const ends = <T extends { start: string; end: string }>(span: T) => span.start < span.end;

const shiftSchema = z
  .object({
    weekday,
    branchId: z.uuid({ error: "Choose a branch." }),
    start: timeOfDay,
    end: timeOfDay,
  })
  .strict()
  .refine(ends, { error: "End after it starts.", path: ["end"] });

const recurringBreakSchema = z
  .object({ weekday, start: timeOfDay, end: timeOfDay })
  .strict()
  .refine(ends, { error: "End after it starts.", path: ["end"] });

/** Up to 4 per weekday, none overlapping another of the same list. */
function checkDays(
  list: readonly { weekday: Weekday; start: string; end: string }[],
  key: "hours" | "breaks",
  ctx: z.RefinementCtx,
) {
  const noun = key === "hours" ? "shift" : "break";
  for (const day of WEEKDAYS) {
    const items = list.map((item, index) => ({ ...item, index })).filter((i) => i.weekday === day);
    if (items.length > 4) {
      ctx.addIssue({
        code: "custom",
        path: [key, items[4].index],
        message: `At most 4 ${noun}s a day.`,
      });
    }
    const sorted = [...items].sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].start < sorted[i - 1].end) {
        ctx.addIssue({
          code: "custom",
          path: [key, Math.max(sorted[i].index, sorted[i - 1].index), "start"],
          message: `Overlaps another ${noun} that day.`,
        });
      }
    }
  }
}

/** PUT /api/v1/staff/{id}/schedules: the whole week, replaced. */
export const scheduleSchema = z
  .object({
    hours: z.array(shiftSchema).max(28, { error: "At most 4 shifts a day." }),
    breaks: z.array(recurringBreakSchema).max(28, { error: "At most 4 breaks a day." }),
  })
  .strict()
  .superRefine((schedule, ctx) => {
    checkDays(schedule.hours, "hours", ctx);
    checkDays(schedule.breaks, "breaks", ctx);
  });
export type ScheduleInput = z.infer<typeof scheduleSchema>;
export type Shift = ScheduleInput["hours"][number];
export type RecurringBreak = ScheduleInput["breaks"][number];

export interface Schedule {
  hours: Shift[];
  breaks: RecurringBreak[];
}

/** Shifts and breaks in week order (Monday first), then by start. */
export function sortByWeek<T extends { weekday: Weekday; start: string }>(list: readonly T[]): T[] {
  return [...list].sort(
    (a, b) =>
      WEEKDAYS.indexOf(a.weekday) - WEEKDAYS.indexOf(b.weekday) || a.start.localeCompare(b.start),
  );
}

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** POST /api/v1/staff/{id}/breaks: time blocked on one date (training, an errand). */
export const oneOffBreakSchema = z
  .object({
    date: isoDate,
    start: timeOfDay,
    end: timeOfDay,
    reason: z.preprocess(
      blankToUndefined,
      z.string().trim().max(200, { error: "Keep the reason under 200 characters." }).optional(),
    ),
  })
  .strict()
  .refine(ends, { error: "End after it starts.", path: ["end"] });
export type OneOffBreakInput = z.infer<typeof oneOffBreakSchema>;

export interface OneOffBreak {
  id: string;
  staffId: string;
  date: string;
  start: string;
  end: string;
  reason: string | null;
}

/**
 * A branch's opening hours as a starting schedule: each day's opening
 * intervals become shifts at that branch.
 */
export function shiftsFromBranchHours(
  branchId: string,
  hours: Partial<Record<Weekday, readonly { open: string; close: string }[]>>,
): Shift[] {
  return WEEKDAYS.flatMap((day) =>
    (hours[day] ?? []).map((i) => ({ weekday: day, branchId, start: i.open, end: i.close })),
  );
}
