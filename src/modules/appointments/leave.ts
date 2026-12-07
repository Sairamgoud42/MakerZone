/**
 * Staff leave (FR-APT-05, Task 7.2): requested → approved / rejected, and
 * cancelled. Client-safe. Leave is stored in local wall-clock time
 * ("2026-12-24T00:00:00"), end exclusive, like working hours. The database
 * (request_staff_leave, set_staff_leave_status) checks every rule again.
 */
import { z } from "zod";

import { isoDate, timeOfDay } from "./schedule";

export const LEAVE_TYPES = ["casual", "sick", "earned", "unpaid", "other"] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];

export const LEAVE_TYPE_LABEL: Readonly<Record<LeaveType, string>> = {
  casual: "Casual leave",
  sick: "Sick leave",
  earned: "Earned leave",
  unpaid: "Unpaid leave",
  other: "Other",
};

export const LEAVE_STATUSES = ["requested", "approved", "rejected", "cancelled"] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];

export const LEAVE_STATUS_LABEL: Readonly<Record<LeaveStatus, string>> = {
  requested: "Awaiting approval",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(blankToUndefined, schema.optional());

const note = optional(z.string().trim().max(500, { error: "Keep the note under 500 characters." }));

/**
 * POST /api/v1/staff/{id}/leaves. Whole days without times; `startTime` is
 * when it starts on the first day, `endTime` when it ends on the last.
 */
export const leaveRequestSchema = z
  .object({
    startDate: isoDate,
    endDate: optional(isoDate),
    startTime: optional(timeOfDay),
    endTime: optional(timeOfDay),
    leaveType: z.enum(LEAVE_TYPES, { error: "Choose a leave type." }),
    note,
  })
  .strict()
  .superRefine((leave, ctx) => {
    const lastDay = leave.endDate ?? leave.startDate;
    if (lastDay < leave.startDate) {
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "End on or after the first day.",
      });
    } else if (
      lastDay === leave.startDate &&
      leave.startTime &&
      leave.endTime &&
      leave.endTime <= leave.startTime
    ) {
      ctx.addIssue({ code: "custom", path: ["endTime"], message: "End after it starts." });
    }
  });
export type LeaveRequestInput = z.infer<typeof leaveRequestSchema>;

/** PATCH /api/v1/staff/{id}/leaves/{leaveId}: a decision, or cancelling. */
export const leaveStatusSchema = z
  .object({
    status: z.enum(["approved", "rejected", "cancelled"], {
      error: "Choose approved, rejected or cancelled.",
    }),
    note,
  })
  .strict();
export type LeaveStatusInput = z.infer<typeof leaveStatusSchema>;

export interface StaffLeave {
  id: string;
  staffId: string;
  /** Local wall-clock time, e.g. "2026-12-24T00:00:00". */
  startAt: string;
  /** Exclusive: a whole day ends at the next midnight. */
  endAt: string;
  leaveType: LeaveType;
  status: LeaveStatus;
  note: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
}

/** GET /api/v1/staff-leaves and /api/v1/staff/{id}/leaves. */
export const listLeaveQuerySchema = z.object({
  status: optional(
    z
      .string()
      .transform((v) => v.split(",").map((s) => s.trim()))
      .pipe(z.array(z.enum(LEAVE_STATUSES, { error: "Unknown status." }))),
  ),
  /** Leave that ends after this day starts. */
  from: optional(isoDate),
  /** Leave that starts before this day ends. */
  to: optional(isoDate),
});
export type ListLeaveQuery = z.infer<typeof listLeaveQuerySchema>;

const DAY = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const DAY_NO_YEAR = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

/** "2026-12-24" plus n days. */
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const dayLabel = (date: string, withYear = true) =>
  (withYear ? DAY : DAY_NO_YEAR).format(new Date(`${date}T00:00:00Z`));

/**
 * "24 Dec 2026", "24 Dec – 26 Dec 2026", "24 Dec 2026, 14:00–18:00" or
 * "24 Dec 2026 14:00 – 26 Dec 2026 12:00".
 */
export function describeLeave(leave: Pick<StaffLeave, "startAt" | "endAt">): string {
  const [startDate, startClock = "00:00"] = leave.startAt.split("T");
  const [endDate, endClock = "00:00"] = leave.endAt.split("T");
  const start = startClock.slice(0, 5);
  const end = endClock.slice(0, 5);

  if (start === "00:00" && end === "00:00") {
    const lastDay = addDays(endDate, -1);
    if (lastDay === startDate) return dayLabel(startDate);
    const sameYear = lastDay.slice(0, 4) === startDate.slice(0, 4);
    return `${dayLabel(startDate, !sameYear)} – ${dayLabel(lastDay)}`;
  }
  if (startDate === endDate) return `${dayLabel(startDate)}, ${start}–${end}`;
  const endLabel = end === "00:00" ? dayLabel(addDays(endDate, -1)) : `${dayLabel(endDate)} ${end}`;
  return `${dayLabel(startDate)} ${start} – ${endLabel}`;
}

/** Whole days the leave touches (for a summary like "3 days"). */
export function leaveDayCount(leave: Pick<StaffLeave, "startAt" | "endAt">): number {
  const first = Date.parse(`${leave.startAt.slice(0, 10)}T00:00:00Z`);
  const endsAtMidnight = leave.endAt.slice(11, 16) === "00:00" || leave.endAt.length === 10;
  const last =
    Date.parse(`${leave.endAt.slice(0, 10)}T00:00:00Z`) - (endsAtMidnight ? 86_400_000 : 0);
  return Math.max(1, Math.round((last - first) / 86_400_000) + 1);
}

/**
 * Whether this member may approve / reject the person's leave; the database
 * checks the same: the permission, every branch they work at, and not their
 * own leave unless they have all branches.
 */
export function canDecideLeave(
  viewer: {
    permissions: ReadonlySet<string>;
    membership: { id: string; allBranches: boolean; branchIds: readonly string[] };
  },
  staff: { branchIds: readonly string[]; tenantUserId: string | null },
): boolean {
  if (!viewer.permissions.has("core.staff_leave.approve")) return false;
  if (viewer.membership.allBranches) return true;
  if (staff.tenantUserId === viewer.membership.id) return false;
  return staff.branchIds.every((b) => viewer.membership.branchIds.includes(b));
}
