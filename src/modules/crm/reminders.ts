/**
 * Birthday, anniversary and re-visit messages (FR-CRM-08, Task 11.10). Each
 * kind is off until the business turns it on; they go once a day, from the
 * send hour in the business's time zone, to customers who agreed to marketing
 * messages. Client-safe. The database checks every rule again.
 */
import { z } from "zod";

export const REVISIT_DAYS_MIN = 7;
export const REVISIT_DAYS_MAX = 365;
export const SEND_HOUR_MIN = 6;
export const SEND_HOUR_MAX = 21;
export const UPCOMING_DAYS_DEFAULT = 7;
export const UPCOMING_DAYS_MAX = 31;

export interface CustomerReminderSettings {
  birthday: boolean;
  anniversary: boolean;
  revisit: boolean;
  /** Days after the last completed visit. */
  revisitAfterDays: number;
  /** The hour of the business's day they go from (24-hour clock). */
  sendHour: number;
}

export type CustomerDateKind = "birthday" | "anniversary";

/** A birthday or anniversary coming up. */
export interface UpcomingCustomerDate {
  customerId: string;
  fullName: string;
  kind: CustomerDateKind;
  /** YYYY-MM-DD, in the business's time zone. */
  on: string;
  /** How old they turn, or how many years married; null when the year isn't known. */
  years: number | null;
  /** Without it no greeting is sent. */
  marketingConsent: boolean;
}

/** What the job did: the businesses it ran for, and the customers messaged. */
export interface CustomerReminderRun {
  businesses: number;
  birthdays: number;
  anniversaries: number;
  revisits: number;
}

const onOff = z.boolean({ error: "Choose on or off." }).optional();
const days = `Choose ${REVISIT_DAYS_MIN} to ${REVISIT_DAYS_MAX} days.`;
const hour = `Choose an hour from ${SEND_HOUR_MIN} to ${SEND_HOUR_MAX}.`;

/** PUT /api/v1/customer-reminders/settings */
export const customerReminderSettingsSchema = z
  .object({
    birthday: onOff,
    anniversary: onOff,
    revisit: onOff,
    revisitAfterDays: z
      .number({ error: "Use a number of days." })
      .int({ error: "Use whole days." })
      .min(REVISIT_DAYS_MIN, { error: days })
      .max(REVISIT_DAYS_MAX, { error: days })
      .optional(),
    sendHour: z
      .number({ error: "Choose an hour." })
      .int({ error: hour })
      .min(SEND_HOUR_MIN, { error: hour })
      .max(SEND_HOUR_MAX, { error: hour })
      .optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  });
export type CustomerReminderSettingsInput = z.infer<typeof customerReminderSettingsSchema>;

/** GET /api/v1/customer-reminders/upcoming */
export const upcomingCustomerDatesQuerySchema = z.object({
  days: z.coerce
    .number({ error: "Use a number." })
    .int({ error: "Use whole days." })
    .min(1, { error: `Ask for 1 to ${UPCOMING_DAYS_MAX} days.` })
    .max(UPCOMING_DAYS_MAX, { error: `Ask for 1 to ${UPCOMING_DAYS_MAX} days.` })
    .default(UPCOMING_DAYS_DEFAULT),
});
export type UpcomingCustomerDatesQuery = z.infer<typeof upcomingCustomerDatesQuerySchema>;

/** "10:00 AM" for 10, "6:00 PM" for 18. */
export function hourLabel(hour: number): string {
  const h = ((hour + 11) % 12) + 1;
  return `${h}:00 ${hour < 12 ? "AM" : "PM"}`;
}
