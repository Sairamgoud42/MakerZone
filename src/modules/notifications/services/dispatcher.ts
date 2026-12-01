/**
 * Notification dispatcher (§20): claims due notifications and sends them.
 *
 * Runs with the service role (cron route, or right after a request that queued
 * something). Each notification is independent: a failure is recorded with
 * fail_notification() (retry with backoff, dead letter at the end) and never
 * stops the batch. Concurrent runs are safe: claim_notifications() locks rows.
 */
import "server-only";

import { z } from "zod";

import { publicEnv } from "@/lib/env/public";
import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/services/email";

import { renderEmail, renderInApp } from "../templates";

const claimedSchema = z.array(
  z.object({
    id: z.string(),
    tenant_id: z.string().nullable(),
    event_key: z.string(),
    channel: z.enum(["email", "in_app"]),
    payload: z.record(z.string(), z.unknown()),
    attempts: z.number(),
    max_attempts: z.number(),
    recipient_email: z.string().nullable(),
    template: z.object({ subject: z.string(), body: z.string() }).nullable(),
    branding: z
      .object({
        business_name: z.string().nullable(),
        primary_colour: z.string().nullable(),
        email_from_name: z.string().nullable(),
      })
      .nullable(),
  }),
);
type Claimed = z.infer<typeof claimedSchema>[number];

/** A failure retrying cannot fix (no template, no address). */
class PermanentError extends Error {}

export interface DispatchSummary {
  claimed: number;
  sent: number;
  retrying: number;
  dead: number;
}

async function deliver(notification: Claimed): Promise<string | null> {
  if (!notification.template) {
    throw new PermanentError(`no template for ${notification.event_key} (${notification.channel})`);
  }
  const variables = {
    app_url: publicEnv.NEXT_PUBLIC_APP_URL,
    business_name: notification.branding?.business_name ?? "",
    ...notification.payload,
  };
  const admin = getSupabaseAdminClient();

  if (notification.channel === "in_app") {
    const inApp = renderInApp(notification.template, variables);
    const { error } = await admin.rpc("complete_notification", {
      p_id: notification.id,
      p_in_app: { ...inApp },
    });
    if (error) throw new Error(`complete_notification: ${error.message}`);
    return null;
  }

  if (!notification.recipient_email) throw new PermanentError("the recipient has no email address");
  const email = renderEmail(notification.template, variables, {
    businessName: notification.branding?.business_name,
    primaryColour: notification.branding?.primary_colour,
  });
  const { id } = await sendEmail({
    to: notification.recipient_email,
    ...email,
    tag: notification.event_key.replaceAll(".", "_"),
    fromName:
      notification.branding?.email_from_name ?? notification.branding?.business_name ?? undefined,
  });
  const { error } = await admin.rpc("complete_notification", {
    p_id: notification.id,
    p_provider_message_id: id ?? undefined,
  });
  if (error) throw new Error(`complete_notification: ${error.message}`);
  return id;
}

export async function dispatchNotifications({ limit = 25 } = {}): Promise<DispatchSummary> {
  const admin = getSupabaseAdminClient();
  const { data, error } = await admin.rpc("claim_notifications", { p_limit: limit });
  if (error) throw new Error(`claim_notifications: ${error.message}`);
  const claimed = claimedSchema.parse(data);

  const summary: DispatchSummary = { claimed: claimed.length, sent: 0, retrying: 0, dead: 0 };
  for (const notification of claimed) {
    try {
      await deliver(notification);
      summary.sent++;
    } catch (err) {
      const permanent = err instanceof PermanentError;
      const message = err instanceof Error ? err.message : String(err);
      const { data: status, error: failError } = await admin.rpc("fail_notification", {
        p_id: notification.id,
        p_error: message,
        p_permanent: permanent,
      });
      if (failError) {
        logger.error("fail_notification failed", {
          notification_id: notification.id,
          err: failError,
        });
      }
      if (status === "dead") {
        summary.dead++;
        logger.error("notification dead", {
          notification_id: notification.id,
          event_key: notification.event_key,
          attempts: notification.attempts,
          err,
        });
      } else {
        summary.retrying++;
        logger.warn("notification will be retried", { notification_id: notification.id, err });
      }
    }
  }
  if (summary.claimed > 0) logger.info("notifications dispatched", { ...summary });
  return summary;
}
