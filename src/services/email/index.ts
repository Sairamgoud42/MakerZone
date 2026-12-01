/**
 * Email adapter (§28: infrastructure adapters live in src/services). Modules
 * call sendEmail(); the provider is Resend, via its REST API.
 *
 * Without RESEND_API_KEY: in development the email is written to the log (so
 * links can be followed locally); in any other environment sending fails.
 */
import "server-only";

import { serverEnv } from "@/lib/env/server";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Groups emails in the provider dashboard, e.g. "invitation". */
  tag?: string;
  /** Sender display name (e.g. the business); the address stays EMAIL_FROM's. */
  fromName?: string;
}

/** EMAIL_FROM with another display name: "Glow Salon <hello@makerzone.in>". */
export function withFromName(emailFrom: string, name: string | undefined): string {
  const clean = name?.replace(/[<>"\r\n,;]/g, "").trim();
  if (!clean) return emailFrom;
  const address = /<([^>]+)>/.exec(emailFrom)?.[1] ?? emailFrom.trim();
  return `${clean} <${address}>`;
}

const RESEND_URL = "https://api.resend.com/emails";

export async function sendEmail(message: EmailMessage): Promise<{ id: string | null }> {
  const apiKey = serverEnv.RESEND_API_KEY;

  if (!apiKey) {
    if (serverEnv.NODE_ENV === "development") {
      logger.info("email not sent (no RESEND_API_KEY); development copy", {
        to: message.to,
        subject: message.subject,
        text: message.text,
      });
      return { id: null };
    }
    throw new AppError("INTERNAL", { message: "Email is not configured (RESEND_API_KEY)." });
  }
  if (!serverEnv.EMAIL_FROM) {
    throw new AppError("INTERNAL", { message: "Email is not configured (EMAIL_FROM)." });
  }

  const response = await fetch(RESEND_URL, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: withFromName(serverEnv.EMAIL_FROM, message.fromName),
      to: [message.to],
      subject: message.subject,
      html: message.html,
      text: message.text,
      tags: message.tag ? [{ name: "category", value: message.tag }] : undefined,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new AppError("INTERNAL", {
      message: "The email could not be sent.",
      cause: new Error(`Resend ${response.status}: ${body.slice(0, 500)}`),
    });
  }
  const data = (await response.json().catch(() => ({}))) as { id?: string };
  return { id: data.id ?? null };
}

/** Escapes text for safe use inside HTML email bodies. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
