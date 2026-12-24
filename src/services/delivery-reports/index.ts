/**
 * Delivery-report webhooks (§28: infrastructure adapters live in
 * src/services): Resend for email, MSG91 for SMS, Meta for WhatsApp. Each
 * receiver needs its secret; without it, its webhook answers 404.
 */
import "server-only";

import { serverEnv } from "@/lib/env/server";

import { msg91Receiver } from "./msg91";
import { resendReceiver } from "./resend";
import type { DeliveryWebhookProvider, DeliveryWebhookReceiver } from "./types";
import { whatsAppChallenge, whatsAppReceiver } from "./whatsapp";

export * from "./types";

/** The receiver for a webhook, or null when its secret isn't set. */
export function getDeliveryReceiver(
  provider: DeliveryWebhookProvider,
): DeliveryWebhookReceiver | null {
  switch (provider) {
    case "resend": {
      const secret = serverEnv.RESEND_WEBHOOK_SECRET;
      return secret ? resendReceiver({ secret }) : null;
    }
    case "sms": {
      const token = serverEnv.MSG91_WEBHOOK_TOKEN;
      return token ? msg91Receiver({ token }) : null;
    }
    case "whatsapp": {
      const appSecret = serverEnv.WHATSAPP_APP_SECRET;
      return appSecret
        ? whatsAppReceiver({ appSecret, phoneNumberId: serverEnv.WHATSAPP_PHONE_NUMBER_ID ?? null })
        : null;
    }
  }
}

/**
 * Meta's subscription check: the challenge to send back, null when it fails,
 * undefined when the WhatsApp webhook isn't set up.
 */
export function answerWhatsAppSubscription(params: URLSearchParams): string | null | undefined {
  const verifyToken = serverEnv.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  return verifyToken ? whatsAppChallenge(params, verifyToken) : undefined;
}
