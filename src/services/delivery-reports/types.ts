/**
 * Delivery reports (Task 10.4): what Resend, MSG91 and Meta tell us about a
 * message after they took it, normalised. A receiver checks that the
 * provider sent the body and turns it into the reports we act on; the
 * notifications module applies them.
 */

/** webhook_events.provider for each webhook. */
export type DeliveryWebhookProvider = "resend" | "sms" | "whatsapp";

export type DeliveryChannel = "email" | "sms" | "whatsapp";

/**
 * delivered: the recipient got it · bounced: the provider couldn't deliver it
 * · complained: the recipient marked the email as spam.
 */
export type DeliveryStatus = "delivered" | "bounced" | "complained";

export type DeliveryChange =
  | {
      kind: "status";
      channel: DeliveryChannel;
      /** The provider's id for the message (notifications.provider_message_id). */
      messageId: string;
      status: DeliveryStatus;
      /** Why it bounced, in the provider's words. */
      detail: string | null;
    }
  | {
      /** The number replied STOP: no more WhatsApp messages to it. */
      kind: "opt_out";
      channel: "whatsapp";
      /** E.164, e.g. +919876543210. */
      phone: string;
    };

export interface DeliveryEvent {
  /** Unique per report (webhook_events.event_id): the same report twice is handled once. */
  id: string;
  /** e.g. "email.bounced", "whatsapp.read", "whatsapp.stop", "sms.delivered". */
  type: string;
  /** When it happened, as the provider says (now when it doesn't). */
  occurredAt: Date;
  change: DeliveryChange;
  /** The report as sent, for storage. */
  payload: Record<string, unknown>;
}

export interface DeliveryRequest {
  headers: Headers;
  url: URL;
}

export interface DeliveryWebhookReceiver {
  readonly provider: DeliveryWebhookProvider;
  /** Whether the provider sent this body (checked on the raw text, before parsing). */
  verify(rawBody: string, request: DeliveryRequest): boolean;
  /**
   * The reports in the body that change something here; anything else in it
   * (a "sent" status, an ordinary reply) is left out. Throws on a body that
   * isn't the provider's.
   */
  parse(rawBody: string, request: DeliveryRequest): DeliveryEvent[];
}
