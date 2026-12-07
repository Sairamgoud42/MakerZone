/**
 * Holidays (FR-APT-06, Task 7.2): days the business, or one branch, is closed,
 * all day or for some hours. Client-safe. Dates and times are local to the
 * branch. The database (create_holiday, update_holiday) checks every rule again.
 */
import { z } from "zod";

import { isoDate, timeOfDay } from "./schedule";

const blankTo = (empty: null | undefined) => (v: unknown) =>
  typeof v === "string" && v.trim() === "" ? empty : v;

const fields = {
  date: isoDate,
  name: z
    .string({ error: "Give the holiday a name." })
    .trim()
    .min(1, { error: "Give the holiday a name." })
    .max(100, { error: "Keep the name under 100 characters." }),
  /** null: every branch. */
  branchId: z.preprocess(blankTo(null), z.uuid({ error: "Choose a branch." }).nullable()),
  isFullDay: z.boolean({ error: "Choose whole day or some hours." }),
  /** Part day: closed from `start` to `end`. */
  start: z.preprocess(blankTo(null), timeOfDay.nullable()),
  end: z.preprocess(blankTo(null), timeOfDay.nullable()),
};

function checkHours(
  holiday: { isFullDay?: boolean; start?: string | null; end?: string | null },
  ctx: z.RefinementCtx,
) {
  if (holiday.isFullDay !== false) return;
  if (!holiday.start) {
    ctx.addIssue({ code: "custom", path: ["start"], message: "Enter when it closes." });
  }
  if (!holiday.end) {
    ctx.addIssue({ code: "custom", path: ["end"], message: "Enter when it opens again." });
  }
  if (holiday.start && holiday.end && holiday.end <= holiday.start) {
    ctx.addIssue({ code: "custom", path: ["end"], message: "End after it starts." });
  }
}

/** POST /api/v1/holidays. Full-day holidays drop any times. */
export const holidaySchema = z
  .object({
    date: fields.date,
    name: fields.name,
    branchId: fields.branchId.optional().default(null),
    isFullDay: fields.isFullDay.optional().default(true),
    start: fields.start.optional().default(null),
    end: fields.end.optional().default(null),
  })
  .strict()
  .superRefine(checkHours)
  .transform((h) => (h.isFullDay ? { ...h, start: null, end: null } : h));
export type HolidayInput = z.infer<typeof holidaySchema>;

/** PATCH /api/v1/holidays/{id}: any field; switching to a whole day clears the times. */
export const updateHolidaySchema = z
  .object({
    date: fields.date.optional(),
    name: fields.name.optional(),
    branchId: fields.branchId.optional(),
    isFullDay: fields.isFullDay.optional(),
    start: fields.start.optional(),
    end: fields.end.optional(),
  })
  .strict()
  .superRefine((h, ctx) => {
    if (h.isFullDay === false && (h.start !== undefined || h.end !== undefined)) checkHours(h, ctx);
  })
  .transform((h) => (h.isFullDay ? { ...h, start: null, end: null } : h));
export type UpdateHolidayInput = z.infer<typeof updateHolidaySchema>;

export interface Holiday {
  id: string;
  /** null: every branch. */
  branchId: string | null;
  date: string;
  name: string;
  isFullDay: boolean;
  start: string | null;
  end: string | null;
}

/** GET /api/v1/holidays: a date range, and optionally one branch (with business-wide days). */
export const listHolidaysQuerySchema = z.object({
  from: z.preprocess(blankTo(undefined), isoDate.optional()),
  to: z.preprocess(blankTo(undefined), isoDate.optional()),
  branchId: z.preprocess(blankTo(undefined), z.uuid({ error: "Choose a branch." }).optional()),
});
export type ListHolidaysQuery = z.infer<typeof listHolidaysQuerySchema>;

/** "Closed all day" or "Closed 14:00–18:00". */
export function describeHolidayHours(
  holiday: Pick<Holiday, "isFullDay" | "start" | "end">,
): string {
  return holiday.isFullDay ? "Closed all day" : `Closed ${holiday.start}–${holiday.end}`;
}
