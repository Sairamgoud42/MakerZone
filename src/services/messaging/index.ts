/**
 * SMS and WhatsApp adapter (§28: infrastructure adapters live in
 * src/services). The dispatcher calls sendSms() / sendWhatsApp(); the
 * providers are MSG91 and Meta's WhatsApp Cloud API.
 *
 * Without their keys, like email: in development the message is written to
 * the log; in any other environment sending fails (and is retried).
 */
import "server-only";

import { serverEnv } from "@/lib/env/server";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";

import { msg91Sms } from "./msg91";
import type {
  SentMessage,
  SmsMessage,
  SmsProvider,
  WhatsAppMessage,
  WhatsAppProvider,
} from "./types";
import { metaWhatsApp } from "./whatsapp";

export * from "./types";

/** MSG91, or null when MSG91_AUTH_KEY isn't set. */
export function getSmsProvider(): SmsProvider | null {
  const authKey = serverEnv.MSG91_AUTH_KEY;
  return authKey ? msg91Sms({ authKey }) : null;
}

/** The WhatsApp Cloud API, or null when its token and number aren't set. */
export function getWhatsAppProvider(): WhatsAppProvider | null {
  const { WHATSAPP_ACCESS_TOKEN: accessToken, WHATSAPP_PHONE_NUMBER_ID: phoneNumberId } = serverEnv;
  return accessToken && phoneNumberId ? metaWhatsApp({ accessToken, phoneNumberId }) : null;
}

/**
 * Whether the platform can send on the channel: its provider is configured,
 * or this is development (where messages are logged instead).
 */
export function messagingAvailable(channel: "sms" | "whatsapp"): boolean {
  if (serverEnv.NODE_ENV === "development") return true;
  return (channel === "sms" ? getSmsProvider() : getWhatsAppProvider()) !== null;
}

function notConfigured(channel: string, variables: string, message: { to: string; text: string }) {
  if (serverEnv.NODE_ENV === "development") {
    // The development copy, like emails: the whole number and text, to follow it locally.
    logger.info(`${channel} not sent (no ${variables}); development copy`, {
      to: message.to,
      text: message.text,
    });
    return { id: null };
  }
  throw new AppError("INTERNAL", { message: `${channel} is not configured (${variables}).` });
}

export async function sendSms(message: SmsMessage): Promise<SentMessage> {
  const provider = getSmsProvider();
  if (!provider) return notConfigured("SMS", "MSG91_AUTH_KEY", message);
  return provider.send(message);
}

export async function sendWhatsApp(message: WhatsAppMessage): Promise<SentMessage> {
  const provider = getWhatsAppProvider();
  if (!provider) {
    return notConfigured("WhatsApp", "WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID", message);
  }
  return provider.send(message);
}
