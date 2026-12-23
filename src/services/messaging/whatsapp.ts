/**
 * Meta's WhatsApp Cloud API: template messages from the platform's WhatsApp
 * Business number. Messages a business starts must use a template Meta
 * approved; its body's {{1}}, {{2}}, … get the parameters in order. Plain
 * fetch with the access token; no SDK.
 *
 *   POST https://graph.facebook.com/v25.0/<phone number id>/messages
 *   Authorization: Bearer <WHATSAPP_ACCESS_TOKEN>
 *   { messaging_product: "whatsapp", to, type: "template",
 *     template: { name, language: { code }, components: [{ type: "body", parameters }] } }
 *   → { messages: [{ id: "wamid…" }] } · { error: { code, message, error_data: { details } } }
 *
 * Graph API v25.0 is supported until July 2028; move up before then.
 */
import "server-only";

import {
  MessagingProviderError,
  retryableStatus,
  type SentMessage,
  type WhatsAppMessage,
  type WhatsAppProvider,
} from "./types";

export const GRAPH_API_URL = "https://graph.facebook.com/v25.0";
const TIMEOUT_MS = 10_000;

/**
 * Meta error codes worth retrying although the status is a 4xx: throttling
 * (4, 80007, 130429, 131056), temporary errors (1, 2, 131000, 131016, 133004)
 * and the access token (0, 10, 190, 200: fixed by whoever runs the platform,
 * not by the message).
 */
const RETRYABLE_CODES = new Set([
  0, 1, 2, 4, 10, 190, 200, 80007, 130429, 131000, 131016, 131056, 133004,
]);

export interface MetaWhatsAppConfig {
  accessToken: string;
  phoneNumberId: string;
  /** For tests. */
  baseUrl?: string;
  fetch?: typeof fetch;
}

type Body = Record<string, unknown>;

/**
 * Meta refuses parameters with new lines, tabs or more than four spaces in a
 * row, and empty ones: those become one line, and "-".
 */
export function whatsAppParameter(value: string): string {
  const clean = value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {4,}/g, "   ")
    .trim();
  return clean === "" ? "-" : clean;
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

export function metaWhatsApp(config: MetaWhatsAppConfig): WhatsAppProvider {
  const baseUrl = config.baseUrl ?? GRAPH_API_URL;
  const fetchImpl = config.fetch ?? fetch;

  return {
    name: "meta",
    async send(message: WhatsAppMessage): Promise<SentMessage> {
      const parameters = message.parameters.map((value) => ({
        type: "text",
        text: whatsAppParameter(value),
      }));
      let response: Response;
      try {
        response = await fetchImpl(
          `${baseUrl}/${encodeURIComponent(config.phoneNumberId)}/messages`,
          {
            method: "POST",
            headers: {
              authorization: `Bearer ${config.accessToken}`,
              accept: "application/json",
              "content-type": "application/json",
            },
            body: JSON.stringify({
              messaging_product: "whatsapp",
              recipient_type: "individual",
              to: message.to,
              type: "template",
              template: {
                name: message.template,
                language: { code: message.language },
                ...(parameters.length > 0 ? { components: [{ type: "body", parameters }] } : {}),
              },
            }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          },
        );
      } catch (cause) {
        throw new MessagingProviderError(
          "meta",
          0,
          { code: "NETWORK_ERROR", message: "WhatsApp could not be reached.", permanent: false },
          { cause },
        );
      }

      const data = (await response.json().catch(() => null)) as Body | null;
      if (response.ok) {
        const messages = Array.isArray(data?.messages) ? (data.messages as Body[]) : [];
        return { id: text(messages[0]?.id) };
      }

      const error = (data?.error && typeof data.error === "object" ? data.error : {}) as Body;
      const code = typeof error.code === "number" ? error.code : null;
      const details = (error.error_data as Body | undefined)?.details;
      throw new MessagingProviderError("meta", response.status, {
        code: code === null ? null : String(code),
        message: text(details) ?? text(error.message) ?? `WhatsApp answered ${response.status}`,
        permanent:
          !retryableStatus(response.status) && (code === null || !RETRYABLE_CODES.has(code)),
      });
    },
  };
}
