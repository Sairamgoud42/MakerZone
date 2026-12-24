/**
 * Delivery reports (Task 10.4, §8.F): Resend, MSG91 and Meta tell us what
 * happened to a message after they took it. Each webhook delivery is checked
 * (signature or token) before anything else; each report in it is stored
 * once (public.webhook_events) and applied once:
 *
 *   status   record_notification_delivery(): delivered, bounced or (email)
 *            complained, by the provider's id for the message
 *   opt_out  record_whatsapp_opt_out(): a WhatsApp STOP
 *
 * The providers retry anything but 2xx, which is how a failed report is
 * tried again: a report that fails is marked failed and the delivery is
 * answered 500 (the reports already applied are skipped next time).
 *
 * A report can arrive before the dispatcher saved the provider's id (the
 * provider answers, then complete_notification runs): a report for a
 * message not found yet is retried while it is recent, then ignored (it is
 * someone else's: another environment on the same account).
 */
import "server-only";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import { alreadyHandled, finishWebhookEvent, storeWebhookEvent } from "@/lib/webhook-events";
import {
  answerWhatsAppSubscription as answerSubscription,
  getDeliveryReceiver,
  type DeliveryEvent,
  type DeliveryRequest,
  type DeliveryWebhookProvider,
  type DeliveryWebhookReceiver,
} from "@/services/delivery-reports";

/** Older reports are dropped: past the providers' retries, so a replay. */
export const MAX_REPORT_AGE_HOURS = 72;
/** How long a report for a message not found yet is retried. */
export const NOT_FOUND_RETRY_MINUTES = 10;

export interface DeliveryWebhookOutcome {
  /** Reports applied. */
  applied: number;
  /** Reports that changed nothing (already past that, someone else's, too old). */
  ignored: number;
  /** Reports handled before. */
  duplicates: number;
}

async function apply(event: DeliveryEvent, now: number): Promise<"processed" | "ignored"> {
  const admin = getSupabaseAdminClient();
  const { change } = event;

  if (change.kind === "opt_out") {
    const { data, error } = await admin.rpc("record_whatsapp_opt_out", { p_phone: change.phone });
    if (error) throw toAppErrorFromDatabase(error);
    return data > 0 ? "processed" : "ignored";
  }

  const { data, error } = await admin.rpc("record_notification_delivery", {
    p_channel: change.channel,
    p_provider_message_id: change.messageId,
    p_status: change.status,
    p_detail: change.detail ?? undefined,
  });
  if (error) throw toAppErrorFromDatabase(error);
  if (data === "not_found") {
    if (now - event.occurredAt.getTime() < NOT_FOUND_RETRY_MINUTES * 60_000) {
      throw new Error("no message has this id yet");
    }
    return "ignored";
  }
  return data === "unchanged" ? "ignored" : "processed";
}

/**
 * Checks, stores and applies one webhook delivery. Throws UNAUTHENTICATED for
 * a bad signature, VALIDATION_FAILED for a body that isn't the provider's,
 * and INTERNAL when a report fails (so the provider retries).
 */
export async function handleDeliveryWebhook(
  receiver: DeliveryWebhookReceiver,
  rawBody: string,
  request: DeliveryRequest,
  now: number = Date.now(),
): Promise<DeliveryWebhookOutcome> {
  const provider = receiver.provider;
  if (!receiver.verify(rawBody, request)) {
    logger.warn("webhook signature refused", { provider });
    throw new AppError("UNAUTHENTICATED", { message: "The webhook signature does not match." });
  }

  let events: DeliveryEvent[];
  try {
    events = receiver.parse(rawBody, request);
  } catch (cause) {
    throw new AppError("VALIDATION_FAILED", {
      message: "The webhook body is not a delivery report.",
      cause,
    });
  }

  const outcome: DeliveryWebhookOutcome = { applied: 0, ignored: 0, duplicates: 0 };
  let failed: unknown = null;
  for (const event of events) {
    const fields = { provider, event_id: event.id, event_type: event.type };
    if (now - event.occurredAt.getTime() > MAX_REPORT_AGE_HOURS * 3_600_000) {
      logger.warn("webhook too old", { ...fields, occurred_at: event.occurredAt.toISOString() });
      outcome.ignored += 1;
      continue;
    }

    const stored = await storeWebhookEvent(provider, event);
    if (alreadyHandled(stored)) {
      outcome.duplicates += 1;
      continue;
    }
    try {
      const result = await apply(event, now);
      await finishWebhookEvent(stored, result);
      if (result === "processed") outcome.applied += 1;
      else outcome.ignored += 1;
      logger.info(result === "processed" ? "webhook handled" : "webhook ignored", fields);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      await finishWebhookEvent(stored, "failed", message);
      logger.warn("webhook report failed", { ...fields, err: cause });
      failed ??= cause;
    }
  }

  if (failed) {
    throw new AppError("INTERNAL", { message: "The webhook could not be handled.", cause: failed });
  }
  return outcome;
}

/** A delivery to /api/webhooks/<provider>; null when its secret isn't set. */
export function receiveDeliveryWebhook(
  provider: DeliveryWebhookProvider,
  rawBody: string,
  request: DeliveryRequest,
): Promise<DeliveryWebhookOutcome> | null {
  const receiver = getDeliveryReceiver(provider);
  return receiver ? handleDeliveryWebhook(receiver, rawBody, request) : null;
}

/**
 * Meta's subscription check for /api/webhooks/whatsapp: the challenge to send
 * back, null when the verify token is wrong, undefined when it isn't set up.
 */
export function answerWhatsAppSubscription(params: URLSearchParams): string | null | undefined {
  return answerSubscription(params);
}
