/**
 * The SMS and WhatsApp providers (§25: SmsProvider, WhatsAppProvider). The
 * dispatcher depends on these interfaces, never on MSG91 or Meta, so either
 * can be replaced (or a second SMS provider added) without touching it.
 */

export type MessagingProviderName = "msg91" | "meta";

export interface SentMessage {
  /** The provider's id for the message (for delivery reports), when it gives one. */
  id: string | null;
}

export interface SmsMessage {
  /** E.164, e.g. +919876543210. */
  to: string;
  /** The provider's id for the registered template (MSG91: its template id, tied to the DLT one). */
  templateId: string;
  /** Values for the template's variables, by name. */
  variables: Readonly<Record<string, string>>;
  /** The text the recipient reads (logged; the provider builds it from its template). */
  text: string;
}

export interface SmsProvider {
  readonly name: "msg91";
  send(message: SmsMessage): Promise<SentMessage>;
}

export interface WhatsAppMessage {
  /** E.164, e.g. +919876543210. */
  to: string;
  /** The approved template's name. */
  template: string;
  /** The approved template's language, e.g. "en" or "en_US". */
  language: string;
  /** Values for {{1}}, {{2}}, … of the template's body, in order. */
  parameters: readonly string[];
  /** The text the recipient reads (logged; Meta builds it from the template). */
  text: string;
}

export interface WhatsAppProvider {
  readonly name: "meta";
  send(message: WhatsAppMessage): Promise<SentMessage>;
}

/** A provider refused or failed to take a message. */
export class MessagingProviderError extends Error {
  readonly provider: MessagingProviderName;
  /** The HTTP status (0: no answer). */
  readonly status: number;
  readonly code: string | null;
  /**
   * Sending the same message again cannot succeed: the number, the template
   * or the message itself is wrong. Otherwise (outages, rate limits, an
   * expired key) it is worth retrying.
   */
  readonly permanent: boolean;

  constructor(
    provider: MessagingProviderName,
    status: number,
    detail: { code?: string | null; message?: string | null; permanent: boolean },
    options?: { cause?: unknown },
  ) {
    super(detail.message || `${provider} answered ${status}`, options);
    this.name = "MessagingProviderError";
    this.provider = provider;
    this.status = status;
    this.code = detail.code ?? null;
    this.permanent = detail.permanent;
  }
}

/** HTTP statuses where trying later can work: auth/config, timeouts, rate limits, outages. */
export function retryableStatus(status: number): boolean {
  return status === 0 || [401, 403, 408, 409, 425, 429].includes(status) || status >= 500;
}
