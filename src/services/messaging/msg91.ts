/**
 * MSG91 (SMS in India): its v5 Flow API sends a template registered on MSG91
 * (tied to its DLT template and sender header) with values for its variables.
 * Plain fetch with the auth key; no SDK.
 *
 *   POST https://control.msg91.com/api/v5/flow
 *   authkey: <MSG91_AUTH_KEY>
 *   { template_id, short_url: "0", recipients: [{ mobiles: "919876543210", <variable>: <value>, … }] }
 *   → { type: "success", message: <request id> } · { type: "error", message }
 *
 * Numbers go without the "+": country code and number. MSG91 can answer 200
 * with type "error", so success is `type: "success"`, nothing less.
 */
import "server-only";

import {
  MessagingProviderError,
  retryableStatus,
  type SentMessage,
  type SmsMessage,
  type SmsProvider,
} from "./types";

const API_URL = "https://control.msg91.com/api/v5";
const TIMEOUT_MS = 10_000;

export interface Msg91Config {
  authKey: string;
  /** For tests. */
  baseUrl?: string;
  fetch?: typeof fetch;
}

type Body = Record<string, unknown>;

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

export function msg91Sms(config: Msg91Config): SmsProvider {
  const baseUrl = config.baseUrl ?? API_URL;
  const fetchImpl = config.fetch ?? fetch;

  return {
    name: "msg91",
    async send(message: SmsMessage): Promise<SentMessage> {
      // The number last, so no variable can replace it.
      const recipient = { ...message.variables, mobiles: message.to.replace(/^\+/, "") };
      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}/flow`, {
          method: "POST",
          headers: {
            authkey: config.authKey,
            accept: "application/json",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            template_id: message.templateId,
            short_url: "0",
            recipients: [recipient],
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (cause) {
        throw new MessagingProviderError(
          "msg91",
          0,
          { code: "NETWORK_ERROR", message: "MSG91 could not be reached.", permanent: false },
          { cause },
        );
      }

      const data = (await response.json().catch(() => null)) as Body | null;
      if (response.ok && data?.type === "success") {
        return { id: text(data.message) };
      }
      throw new MessagingProviderError("msg91", response.status, {
        code: text(data?.code) ?? text(data?.type),
        message: text(data?.message) ?? `MSG91 answered ${response.status}`,
        // A 200 that isn't a success says nothing about whether retrying helps.
        permanent: !response.ok && !retryableStatus(response.status),
      });
    },
  };
}
