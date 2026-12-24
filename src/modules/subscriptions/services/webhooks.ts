/**
 * Incoming payment webhooks (§16.3): checked on the raw body, stored once per
 * event (public.webhook_events, unique per provider and event id), then
 * handled in the same request.
 *
 * Razorpay waits 5 seconds for an answer and retries anything but 2xx for 24
 * hours, so that retry is how a failed event is tried again:
 *   - a body the provider didn't sign: 401, nothing stored;
 *   - an event handled (or ignored) before: acknowledged again, nothing else;
 *   - a handler that fails: the event is marked failed and the answer is 500,
 *     so the provider sends it again. Handlers must be idempotent.
 *
 * Event types without a handler are stored and marked ignored (other
 * Razorpay products on the same account, or events not used yet).
 *
 * Replays: only the body is signed, not the event id header, so a captured
 * body could be sent again under a new id. Events older than 72 hours are
 * refused (Razorpay stops retrying after 24), and handlers key their work on
 * the provider's own ids (a payment is applied once), not on the event id.
 */
import "server-only";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { alreadyHandled, finishWebhookEvent, storeWebhookEvent } from "@/lib/webhook-events";
import { getWebhookReceiver, type ProviderEvent, type WebhookReceiver } from "@/services/payments";

import { SUBSCRIPTION_EVENTS, subscriptionEventHandler } from "./lifecycle";
import { subscriptionAuthenticatedHandler } from "./plan-changes";
import { subscriptionChargedHandler } from "./subscription-payments";

/** Handles one event; "ignored" when it turns out not to concern us. */
export type WebhookHandler = (event: ProviderEvent) => Promise<void | "ignored">;

const onSubscriptionEvent = subscriptionEventHandler();

/** What each event type does. */
export const WEBHOOK_HANDLERS: Readonly<Record<string, WebhookHandler>> = {
  "subscription.charged": subscriptionChargedHandler(),
  // A plan change that starts later: authorised now, charged when it starts.
  "subscription.authenticated": subscriptionAuthenticatedHandler(),
  ...Object.fromEntries(
    Object.keys(SUBSCRIPTION_EVENTS).map((type) => [type, onSubscriptionEvent]),
  ),
};

export interface WebhookOutcome {
  eventId: string;
  type: string;
  status: "processed" | "ignored";
  /** Seen before: nothing was done this time. */
  duplicate: boolean;
}

/** Older events are refused: past the provider's retries, so a replay. */
export const MAX_EVENT_AGE_HOURS = 72;

/**
 * Checks, stores and handles one webhook delivery. Throws UNAUTHENTICATED for
 * a bad signature, VALIDATION_FAILED for a body that isn't an event, and
 * INTERNAL when the handler fails (so the provider retries).
 */
export async function handleWebhook(
  receiver: WebhookReceiver,
  rawBody: string,
  headers: Headers,
  handlers: Readonly<Record<string, WebhookHandler>> = WEBHOOK_HANDLERS,
): Promise<WebhookOutcome> {
  if (!receiver.verify(rawBody, headers)) {
    logger.warn("webhook signature refused", { provider: receiver.provider });
    throw new AppError("UNAUTHENTICATED", { message: "The webhook signature does not match." });
  }

  let event: ProviderEvent;
  try {
    event = receiver.parse(rawBody, headers);
  } catch (cause) {
    throw new AppError("VALIDATION_FAILED", {
      message: "The webhook body is not an event.",
      cause,
    });
  }

  const fields = { provider: receiver.provider, event_id: event.id, event_type: event.type };
  if (Date.now() - event.createdAt.getTime() > MAX_EVENT_AGE_HOURS * 3_600_000) {
    logger.warn("webhook too old", { ...fields, created_at: event.createdAt.toISOString() });
    throw new AppError("VALIDATION_FAILED", { message: "The webhook event is too old." });
  }
  const stored = await storeWebhookEvent(receiver.provider, event);
  if (alreadyHandled(stored)) {
    logger.info("webhook already handled", fields);
    const status = stored.status === "processed" ? "processed" : "ignored";
    return { eventId: event.id, type: event.type, status, duplicate: true };
  }

  const handler = handlers[event.type];
  if (!handler) {
    await finishWebhookEvent(stored, "ignored");
    logger.info("webhook ignored", fields);
    return { eventId: event.id, type: event.type, status: "ignored", duplicate: false };
  }

  let result: void | "ignored";
  try {
    result = await handler(event);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    await finishWebhookEvent(stored, "failed", message);
    throw new AppError("INTERNAL", { message: "The webhook could not be handled.", cause });
  }
  const status = result === "ignored" ? "ignored" : "processed";
  await finishWebhookEvent(stored, status);
  logger.info(status === "ignored" ? "webhook ignored" : "webhook handled", fields);
  return { eventId: event.id, type: event.type, status, duplicate: false };
}

/** A delivery to /api/webhooks/razorpay; null when no webhook secret is set. */
export function receiveRazorpayWebhook(
  rawBody: string,
  headers: Headers,
): Promise<WebhookOutcome> | null {
  const receiver = getWebhookReceiver();
  return receiver ? handleWebhook(receiver, rawBody, headers) : null;
}
