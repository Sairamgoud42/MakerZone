/**
 * Usage alerts (§8.B): the hourly check that tells a business's owners, in the
 * app and by email, when it reaches the warning level (soft limit) or the hard
 * limit of its plan. check_usage_alerts holds the rules: an alert per level
 * reached, resolved once it no longer is, and at most one message a week per
 * metric and level. Safe to run as often as wanted.
 *
 * The workspace banner doesn't wait for it: it reads the same usage live
 * (limitAlerts in @/modules/tenants).
 */
import "server-only";

import { z } from "zod";

import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";

const usageAlertRunSchema = z.object({
  checked: z.number(),
  raised: z.number(),
  resolved: z.number(),
  notified: z.number(),
});
export type UsageAlertRun = z.infer<typeof usageAlertRunSchema>;

export async function checkUsageAlerts(): Promise<UsageAlertRun> {
  const { data, error } = await getSupabaseAdminClient().rpc("check_usage_alerts");
  if (error) throw toAppErrorFromDatabase(error);
  const run = usageAlertRunSchema.parse(data);
  if (run.raised > 0 || run.resolved > 0) logger.info("usage alerts checked", run);
  return run;
}
