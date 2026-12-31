/**
 * Notification dispatcher (§20): claims due notifications and sends them:
 * email (Resend), in-app, SMS (MSG91) and WhatsApp (Meta's Cloud API).
 *
 * Runs with the service role (cron route, or right after a request that queued
 * something). Each notification is independent: a failure is recorded with
 * fail_notification() (retry with backoff, dead letter at the end) and never
 * stops the batch. Concurrent runs are safe: claim_notifications() locks rows.
 * An SMS or WhatsApp message is paid for right before it goes to the provider
 * (charge_message: the month's allowance, else a credit; Task 10.5).
 */
import "server-only";

import { z } from "zod";

import { publicEnv } from "@/lib/env/public";
import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { emailLogoUrl, findSiteBySlug } from "@/modules/tenants/server";
import { sendEmail } from "@/services/email";
import { MessagingProviderError, sendSms, sendWhatsApp } from "@/services/messaging";

import { renderEmail, renderInApp, renderMessage } from "../templates";

const claimedSchema = z.array(
  z.object({
    id: z.string(),
    tenant_id: z.string().nullable(),
    event_key: z.string(),
    channel: z.enum(["email", "in_app", "sms", "whatsapp"]),
    payload: z.record(z.string(), z.unknown()),
    attempts: z.number(),
    max_attempts: z.number(),
    recipient_email: z.string().nullable(),
    recipient_phone: z.string().nullable().default(null),
    template: z
      .object({
        subject: z.string(),
        body: z.string(),
        locale: z.string().default("en"),
        provider_template_id: z.string().nullable().default(null),
      })
      .nullable(),
    branding: z
      .object({
        business_name: z.string().nullable(),
        primary_colour: z.string().nullable(),
        email_from_name: z.string().nullable(),
        slug: z.string().nullable().default(null),
      })
      .nullable(),
  }),
);
type Claimed = z.infer<typeof claimedSchema>[number];

/**
 * The business's own site, on the app's scheme and port: https://<slug>.<platform
 * domain> (http://<slug>.localhost:3000 locally). For {{site_url}} (Task 11.7).
 */
export function siteUrl(slug: string): string {
  const app = new URL(publicEnv.NEXT_PUBLIC_APP_URL);
  return `${app.protocol}//${slug}.${publicEnv.NEXT_PUBLIC_PLATFORM_DOMAIN}${app.port ? `:${app.port}` : ""}`;
}

/**
 * A marketing message's links (Task 12.8): the page where the customer
 * chooses what they get, and the one-click unsubscribe the mail app's own
 * button posts to (RFC 8058). Null without a token or a site.
 */
export function unsubscribeLinks(
  slug: string | null | undefined,
  token: unknown,
): { page: string; oneClick: string } | null {
  if (!slug || typeof token !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
  const site = siteUrl(slug);
  return {
    page: `${site}/unsubscribe/${token}`,
    oneClick: `${site}/api/public/unsubscribe/${token}`,
  };
}

/** A failure retrying cannot fix (no template, no address). */
class PermanentError extends Error {}

const permanent = (err: unknown): boolean =>
  err instanceof PermanentError || (err instanceof MessagingProviderError && err.permanent);

/** Our locale ("en", "en-IN") as a WhatsApp language code ("en", "en_IN"). */
const whatsAppLanguage = (locale: string) => locale.replace("-", "_");

const chargeSchema = z.object({
  charged: z.boolean(),
  reason: z.enum(["subscription", "allowance"]).optional(),
});

/**
 * Pays for an SMS or WhatsApp message (Task 10.5): the month's allowance, else
 * a credit. Charged once per message (a retry reuses it) and given back when
 * it is never sent. Nothing left to pay with: not sent (the owners are told).
 */
async function chargeMessage(id: string, channel: "SMS" | "WhatsApp"): Promise<void> {
  const { data, error } = await getSupabaseAdminClient().rpc("charge_message", {
    p_notification_id: id,
  });
  if (error) throw new Error(`charge_message: ${error.message}`);
  const charge = chargeSchema.parse(data);
  if (charge.charged) return;
  throw new PermanentError(
    charge.reason === "subscription"
      ? `${channel} is paused: the business's subscription isn't active`
      : `${channel} is paused: this month's ${channel} messages are used up and there are no credits left`,
  );
}

/** SMS and WhatsApp: a registered template, sent to the recipient's phone. */
async function sendMessage(
  notification: Claimed & { template: NonNullable<Claimed["template"]> },
  variables: Record<string, unknown>,
): Promise<string | null> {
  const channel = notification.channel === "sms" ? "SMS" : "WhatsApp";
  if (!notification.recipient_phone) throw new PermanentError("the recipient has no phone number");
  const templateId = notification.template.provider_template_id;
  if (!templateId) {
    throw new PermanentError(
      `the ${channel} template for ${notification.event_key} is not registered with the provider yet`,
    );
  }
  const { text, parameters } = renderMessage(notification.template, variables);
  await chargeMessage(notification.id, channel);

  const { id } =
    notification.channel === "sms"
      ? await sendSms({
          to: notification.recipient_phone,
          templateId,
          variables: Object.fromEntries(parameters.map((p) => [p.name, p.value])),
          text,
        })
      : await sendWhatsApp({
          to: notification.recipient_phone,
          template: templateId,
          language: whatsAppLanguage(notification.template.locale),
          parameters: parameters.map((p) => p.value),
          text,
        });
  return id;
}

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
  const unsubscribe = unsubscribeLinks(
    notification.branding?.slug,
    notification.payload.unsubscribe_token,
  );
  const variables = {
    app_url: publicEnv.NEXT_PUBLIC_APP_URL,
    business_name: notification.branding?.business_name ?? "",
    site_url: notification.branding?.slug ? siteUrl(notification.branding.slug) : "",
    ...notification.payload,
    // For SMS and WhatsApp templates that link to it.
    unsubscribe_url: unsubscribe?.page ?? "",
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

  if (notification.channel === "sms" || notification.channel === "whatsapp") {
    const id = await sendMessage({ ...notification, template: notification.template }, variables);
    const { error } = await admin.rpc("complete_notification", {
      p_id: notification.id,
      p_provider_message_id: id ?? undefined,
    });
    if (error) throw new Error(`complete_notification: ${error.message}`);
    return id;
  }

  if (!notification.recipient_email) throw new PermanentError("the recipient has no email address");
  const email = renderEmail(
    notification.template,
    variables,
    {
      businessName: notification.branding?.business_name,
      primaryColour: notification.branding?.primary_colour,
      logoUrl: await logoUrlOf(notification.branding?.slug),
    },
    // Marketing: how to stop it, which the business's own text can't leave out.
    unsubscribe
      ? `You get these because you agreed to hear from ${notification.branding?.business_name ?? "us"}. Unsubscribe or choose what you get: ${unsubscribe.page}`
      : undefined,
  );
  const { id } = await sendEmail({
    to: notification.recipient_email,
    ...email,
    tag: notification.event_key.replaceAll(".", "_"),
    fromName:
      notification.branding?.email_from_name ?? notification.branding?.business_name ?? undefined,
    headers: unsubscribe
      ? {
          "List-Unsubscribe": `<${unsubscribe.oneClick}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        }
      : undefined,
  });
  const { error } = await admin.rpc("complete_notification", {
    p_id: notification.id,
    p_provider_message_id: id ?? undefined,
  });
  if (error) throw new Error(`complete_notification: ${error.message}`);
  return id;
}

/** The business's logo for its emails (Task 12.5). Without it the email still goes. */
async function logoUrlOf(slug: string | null | undefined): Promise<string | null> {
  if (!slug) return null;
  try {
    const site = await findSiteBySlug(slug);
    return site ? emailLogoUrl(site) : null;
  } catch {
    return null;
  }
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
      const message = err instanceof Error ? err.message : String(err);
      const { data: status, error: failError } = await admin.rpc("fail_notification", {
        p_id: notification.id,
        p_error: message,
        p_permanent: permanent(err),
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
