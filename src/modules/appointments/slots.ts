/**
 * Free start times (FR-APT-07, Task 7.5). Client-safe. The engine itself is in
 * the database (app_private.find_slots, read through available_slots): it
 * turns each person's working hours, breaks, leave and the holidays into
 * instants with the branch's time zone, takes out what is booked, and offers
 * the start times on the booking rules' grid where the whole service, buffers
 * included, fits (and a room or machine is free, when the service needs one).
 */
import { z } from "zod";

import { isoDate } from "./schedule";

/** One free start time for one staff member. */
export interface Slot {
  /** Instants (ISO 8601). */
  startAt: string;
  endAt: string;
  /** The start as wall-clock time at the branch: "2027-01-04T09:30:00". */
  localStart: string;
  staffId: string;
  /** The room or machine it would take; null when the service needs none. */
  resourceId: string | null;
}

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** GET /api/v1/availability. */
export const slotsQuerySchema = z.object({
  branchId: z.uuid({ error: "Choose a branch." }),
  serviceId: z.uuid({ error: "Choose a service." }),
  date: isoDate,
  /** Missing: anyone who performs the service at the branch. */
  staffId: z.preprocess(blankToUndefined, z.uuid({ error: "Choose a staff member." }).optional()),
  /** "true": as the booking portal sees it (lead time, window, online services only). */
  online: z
    .enum(["true", "false"], { error: "Use true or false." })
    .optional()
    .transform((v) => v === "true"),
});
export type SlotsQuery = z.infer<typeof slotsQuerySchema>;

/** "09:30" from a wall-clock "2027-01-04T09:30:00". */
export const slotTime = (localStart: string) => localStart.slice(11, 16);

/** Slots by start time, with everyone free then (in the engine's order). */
export function groupSlotsByTime(slots: readonly Slot[]): { localStart: string; slots: Slot[] }[] {
  const groups = new Map<string, Slot[]>();
  for (const slot of slots) {
    groups.set(slot.localStart, [...(groups.get(slot.localStart) ?? []), slot]);
  }
  return [...groups].map(([localStart, group]) => ({ localStart, slots: group }));
}
