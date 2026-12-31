/**
 * Supabase's Send Email Hook (Task 12.5, §18.3): Supabase Auth hands us each
 * auth email (sign-up, password reset, email change, security notices) and
 * we send it through Resend, so it comes from us, or from the business when
 * it goes to the business's own team.
 *
 * The call is signed the Standard Webhooks way with the hook's secret
 * (SUPABASE_AUTH_EMAIL_HOOK_SECRET). A business's branding is used when the
 * link names it (?business=<slug>, from its team sign-in page) and the
 * recipient is an active or invited member of it (auth_email_branding):
 * anyone may start a password reset naming any business, so nobody else's
 * email wears its branding. Otherwise the email is MakerZone's.
 *
 * Supabase gives the hook 5 seconds and retries only 429 and 503, so one
 * failed send is answered with 500 and the person asks again.
 */
import "server-only";

import { publicEnv } from "@/lib/env/public";
import { serverEnv } from "@/lib/env/server";
import {
  signedWebhookHeaders,
  verifyWebhookSignature,
  webhookKeys,
} from "@/lib/http/standard-webhooks";
import { logger } from "@/lib/logger";
import { slugSchema } from "@/modules/tenants";
import { emailLogoUrl, getAuthEmailBranding } from "@/modules/tenants/server";
import { sendEmail } from "@/services/email";

import {
  MAKERZONE_BRAND,
  businessInRedirect,
  composeAuthEmails,
  sendEmailHookSchema,
  type AuthEmailBrand,
  type SendEmailHookPayload,
} from "./auth-emails";

export type SendEmailHookOutcome =
  | { ok: true; sent: number; branded: boolean }
  | { ok: false; status: 400 | 401 | 500; message: string };

/** The business's branding, for its own team only; null for MakerZone's. */
async function brandFor(payload: SendEmailHookPayload): Promise<AuthEmailBrand | null> {
  const slug = slugSchema.safeParse(businessInRedirect(payload.email_data.redirect_to));
  if (!slug.success) return null;
  try {
    const branding = await getAuthEmailBranding(slug.data, payload.user.id);
    return (
      branding && {
        name: branding.name,
        colour: branding.primaryColour,
        logoUrl: emailLogoUrl(branding),
        fromName: branding.emailFromName,
      }
    );
  } catch (err) {
    // The email still goes, as MakerZone's.
    logger.warn("auth email: branding not read", { slug: slug.data, err });
    return null;
  }
}

/** Handles one hook call. null when the hook isn't configured here. */
export async function handleSendEmailHook(
  rawBody: string,
  headers: Headers,
): Promise<SendEmailHookOutcome | null> {
  const secret = serverEnv.SUPABASE_AUTH_EMAIL_HOOK_SECRET;
  if (!secret) return null;
  if (!verifyWebhookSignature(rawBody, signedWebhookHeaders(headers), webhookKeys(secret))) {
    return { ok: false, status: 401, message: "The hook signature is not valid." };
  }

  let payload: SendEmailHookPayload;
  try {
    payload = sendEmailHookSchema.parse(JSON.parse(rawBody));
  } catch {
    return { ok: false, status: 400, message: "This is not a Send Email Hook payload." };
  }

  const brand = await brandFor(payload);
  const emails = composeAuthEmails(payload, {
    supabaseUrl: publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    brand: brand ?? MAKERZONE_BRAND,
  });
  const fields = {
    type: payload.email_data.email_action_type,
    user_id: payload.user.id,
    branded: brand !== null,
  };
  try {
    await Promise.all(emails.map((email) => sendEmail(email)));
  } catch (err) {
    logger.error("auth email not sent", { ...fields, err });
    return { ok: false, status: 500, message: "The email could not be sent. Try again." };
  }
  logger.info("auth email sent", { ...fields, emails: emails.length });
  return { ok: true, sent: emails.length, branded: brand !== null };
}
