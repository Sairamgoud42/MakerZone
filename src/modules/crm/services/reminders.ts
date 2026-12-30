/**
 * Birthday, anniversary and re-visit messages (Task 11.10).
 *
 * For the team, with the caller's client: get_customer_reminder_settings
 * (crm.note.view), set_customer_reminder_settings (crm.note.update) and
 * upcoming_customer_dates (core.customer.view and crm.note.view).
 *
 * For the scheduler: runCustomerReminders, with the service role
 * (queue_customer_reminders). The messages are queued; the dispatcher sends
 * them like every other notification.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import type {
  CustomerReminderRun,
  CustomerReminderSettings,
  CustomerReminderSettingsInput,
  UpcomingCustomerDate,
} from "../reminders";
import { crmError } from "./errors";

type Client = SupabaseClient<Database>;

const unexpected = (what: string, cause: unknown) =>
  new AppError("INTERNAL", { cause: new Error(`${what} returned an unexpected shape`, { cause }) });

const settingsSchema = z.object({
  birthday: z.boolean(),
  anniversary: z.boolean(),
  revisit: z.boolean(),
  revisit_after_days: z.number(),
  send_hour: z.number(),
});

const upcomingSchema = z.array(
  z.object({
    customer_id: z.string(),
    full_name: z.string(),
    kind: z.enum(["birthday", "anniversary"]),
    on: z.string(),
    years: z.number().nullable(),
    marketing_consent: z.boolean(),
  }),
);

const runSchema = z.object({
  businesses: z.number(),
  birthdays: z.number(),
  anniversaries: z.number(),
  revisits: z.number(),
});

const toSettings = (data: unknown, what: string): CustomerReminderSettings => {
  const parsed = settingsSchema.safeParse(data);
  if (!parsed.success) throw unexpected(what, parsed.error);
  const s = parsed.data;
  return {
    birthday: s.birthday,
    anniversary: s.anniversary,
    revisit: s.revisit,
    revisitAfterDays: s.revisit_after_days,
    sendHour: s.send_hour,
  };
};

export async function getCustomerReminderSettings(
  client: Client,
  tenantId: string,
): Promise<CustomerReminderSettings> {
  const { data, error } = await client.rpc("get_customer_reminder_settings", {
    p_tenant_id: tenantId,
  });
  if (error) throw crmError(error);
  return toSettings(data, "get_customer_reminder_settings");
}

export async function setCustomerReminderSettings(
  client: Client,
  tenantId: string,
  input: CustomerReminderSettingsInput,
): Promise<CustomerReminderSettings> {
  const settings: Record<string, boolean | number> = {};
  if (input.birthday !== undefined) settings.birthday = input.birthday;
  if (input.anniversary !== undefined) settings.anniversary = input.anniversary;
  if (input.revisit !== undefined) settings.revisit = input.revisit;
  if (input.revisitAfterDays !== undefined) settings.revisit_after_days = input.revisitAfterDays;
  if (input.sendHour !== undefined) settings.send_hour = input.sendHour;
  const { data, error } = await client.rpc("set_customer_reminder_settings", {
    p_tenant_id: tenantId,
    p_settings: settings,
  });
  if (error) throw crmError(error);
  return toSettings(data, "set_customer_reminder_settings");
}

/** Birthdays and anniversaries in the next `days` days, today first. */
export async function listUpcomingCustomerDates(
  client: Client,
  tenantId: string,
  days: number,
): Promise<UpcomingCustomerDate[]> {
  const { data, error } = await client.rpc("upcoming_customer_dates", {
    p_tenant_id: tenantId,
    p_days: days,
  });
  if (error) throw crmError(error);
  const parsed = upcomingSchema.safeParse(data);
  if (!parsed.success) throw unexpected("upcoming_customer_dates", parsed.error);
  return parsed.data.map((d) => ({
    customerId: d.customer_id,
    fullName: d.full_name,
    kind: d.kind,
    on: d.on,
    years: d.years,
    marketingConsent: d.marketing_consent,
  }));
}

/** The scheduler's hourly run: queues the day's messages for each business due. */
export async function runCustomerReminders(now?: Date): Promise<CustomerReminderRun> {
  const { data, error } = await getSupabaseAdminClient().rpc(
    "queue_customer_reminders",
    now ? { p_now: now.toISOString() } : {},
  );
  if (error) throw toAppErrorFromDatabase(error);
  const parsed = runSchema.safeParse(data);
  if (!parsed.success) throw unexpected("queue_customer_reminders", parsed.error);
  if (parsed.data.businesses > 0) logger.info("customer reminders queued", parsed.data);
  return parsed.data;
}
