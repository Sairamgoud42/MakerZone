/**
 * Auth emails for Supabase's Send Email Hook (Task 12.5, §18.3). Composes the
 * email(s) for one hook call; pure, so it is easy to test. Sending is
 * send-email-hook.ts's job.
 *
 * The payload (https://supabase.com/docs/guides/auth/auth-hooks/send-email-hook):
 *
 *   { user: { id, email, new_email? },
 *     email_data: { token, token_hash, redirect_to, email_action_type, site_url,
 *                   token_new, token_hash_new, old_email? } }
 *
 * Links are Supabase's own verify links, as its default templates make them
 * ({{ .ConfirmationURL }}), so the sign-in flow after a click is unchanged:
 * <supabase>/auth/v1/verify?token=<token_hash>&type=<type>&redirect_to=<redirect_to>.
 *
 * An email change, with secure email change on, is two emails, and Supabase
 * names the token hashes the other way round (for backward compatibility):
 * the new address gets token_new and token_hash; the current one gets token
 * and token_hash_new. With it off, only the new address gets one.
 */
import { z } from "zod";

import {
  emailButton,
  emailHtml,
  emailParagraph,
  escapeHtml,
  type EmailBrand,
  type EmailMessage,
} from "@/services/email";

export const sendEmailHookSchema = z.object({
  user: z.object({
    id: z.string().min(1),
    email: z.string().default(""),
    new_email: z.string().nullish(),
  }),
  email_data: z.object({
    email_action_type: z.string().min(1),
    token: z.string().default(""),
    token_hash: z.string().default(""),
    redirect_to: z.string().default(""),
    site_url: z.string().default(""),
    token_new: z.string().default(""),
    token_hash_new: z.string().default(""),
    old_email: z.string().nullish(),
  }),
});
export type SendEmailHookPayload = z.output<typeof sendEmailHookSchema>;

/** Who the emails come from: a business (its team only), else MakerZone. */
export interface AuthEmailBrand extends EmailBrand {
  name: string;
  /** The sender's display name; EMAIL_FROM's own without it. */
  fromName?: string;
}

export const MAKERZONE_BRAND: AuthEmailBrand = { name: "MakerZone" };

interface Copy {
  subject: string;
  intro: string;
  /** The button's label, for emails with a link. */
  action?: string;
  outro: string;
}

const NOT_YOU = "If it wasn't you, reset your password now: someone else may have it.";

/** Copy for each kind of email; the email addresses are filled in by compose(). */
function copyFor(type: string, user: { email: string; newEmail: string; oldEmail: string }): Copy {
  switch (type) {
    case "signup":
      return {
        subject: "Confirm your email address",
        intro: "Confirm your email address to finish setting up your account.",
        action: "Confirm email address",
        outro: "If you didn't create an account, you can ignore this email.",
      };
    case "invite":
      return {
        subject: "You're invited",
        intro:
          "You've been invited to create an account. Accept the invitation to choose a password.",
        action: "Accept the invitation",
        outro: "If you weren't expecting this, you can ignore this email.",
      };
    case "magiclink":
      return {
        subject: "Your sign-in link",
        intro: "Use this link to sign in. It works once.",
        action: "Sign in",
        outro: "If you didn't ask to sign in, you can ignore this email.",
      };
    case "recovery":
      return {
        subject: "Reset your password",
        intro: `Someone asked to reset the password for ${user.email}. If it was you, choose a new password. The link works once.`,
        action: "Choose a new password",
        outro: "If it wasn't you, ignore this email: your password stays the same.",
      };
    case "reauthentication":
      return {
        subject: "Your verification code",
        intro: "Enter this code to confirm it's you:",
        outro: "If you didn't ask for a code, change your password.",
      };
    case "password_changed_notification":
      return {
        subject: "Your password was changed",
        intro: "The password for your account was just changed.",
        outro: NOT_YOU,
      };
    case "email_changed_notification":
      return {
        subject: "Your email address was changed",
        intro: user.oldEmail
          ? `Your account's email address was changed from ${user.oldEmail} to ${user.email}.`
          : `Your account's email address was changed to ${user.email}.`,
        outro: NOT_YOU,
      };
    case "phone_changed_notification":
      return {
        subject: "Your phone number was changed",
        intro: "The phone number on your account was just changed.",
        outro: NOT_YOU,
      };
    case "identity_linked_notification":
      return {
        subject: "A sign-in method was added",
        intro: "A new way to sign in was linked to your account.",
        outro: NOT_YOU,
      };
    case "identity_unlinked_notification":
      return {
        subject: "A sign-in method was removed",
        intro: "A way to sign in was removed from your account.",
        outro: NOT_YOU,
      };
    case "mfa_factor_enrolled_notification":
      return {
        subject: "An authenticator was added",
        intro: "An authenticator app was added to your account. Signing in now needs its codes.",
        outro: NOT_YOU,
      };
    case "mfa_factor_unenrolled_notification":
      return {
        subject: "An authenticator was removed",
        intro: "An authenticator app was removed from your account.",
        outro: NOT_YOU,
      };
    default:
      // A kind Supabase added later: still delivered, with its link if it has one.
      return {
        subject: "About your account",
        intro: "There's an update about your account.",
        action: "Continue",
        outro: "If you weren't expecting this, you can ignore this email.",
      };
  }
}

function verifyUrl(supabaseUrl: string, tokenHash: string, type: string, redirectTo: string) {
  const url = new URL("/auth/v1/verify", supabaseUrl);
  url.searchParams.set("token", tokenHash);
  url.searchParams.set("type", type);
  if (redirectTo) url.searchParams.set("redirect_to", redirectTo);
  return url.toString();
}

/** Resend tags: letters, digits, "_" and "-". */
const tagOf = (type: string) => `auth_${type.replace(/[^A-Za-z0-9_-]/g, "_")}`.slice(0, 64);

function message(
  to: string,
  copy: Copy,
  options: { brand: AuthEmailBrand; type: string; link: string | null; code: string | null },
): EmailMessage {
  const { brand, link, code } = options;
  const html = emailHtml(
    brand,
    `<h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(copy.subject)}</h1>` +
      emailParagraph(copy.intro) +
      (link && copy.action ? emailButton(link, copy.action, brand) : "") +
      (code
        ? `<p style="margin:0 0 24px;font-size:28px;font-weight:600;letter-spacing:4px">${escapeHtml(code)}</p>`
        : "") +
      emailParagraph(copy.outro, true),
  );
  const text = [
    copy.intro,
    ...(link && copy.action ? ["", `${copy.action}: ${link}`] : []),
    ...(code ? ["", code] : []),
    "",
    copy.outro,
  ].join("\n");
  return {
    to,
    subject: copy.subject,
    html,
    text,
    tag: tagOf(options.type),
    fromName: brand.fromName,
  };
}

/** The email(s) for one hook call, from `brand`. Empty when there is nobody to send to. */
export function composeAuthEmails(
  payload: SendEmailHookPayload,
  options: { supabaseUrl: string; brand: AuthEmailBrand },
): EmailMessage[] {
  const { user, email_data: data } = payload;
  const type = data.email_action_type;
  const addresses = {
    email: user.email,
    newEmail: user.new_email ?? "",
    oldEmail: data.old_email ?? "",
  };
  const link = (tokenHash: string) =>
    tokenHash ? verifyUrl(options.supabaseUrl, tokenHash, type, data.redirect_to) : null;
  const send = (to: string, copy: Copy, tokenHash: string, code: string | null = null) =>
    to ? [message(to, copy, { brand: options.brand, type, link: link(tokenHash), code })] : [];

  if (type === "email_change") {
    const newAddress = addresses.newEmail || user.email;
    const toNew = send(
      newAddress,
      {
        subject: "Confirm your new email address",
        intro: `Confirm ${newAddress} as the new email address for your account.`,
        action: "Confirm the new address",
        outro: "If you didn't ask for this, you can ignore this email.",
      },
      data.token_hash,
    );
    // Secure email change: the current address confirms too.
    const toCurrent =
      data.token_hash_new && addresses.newEmail
        ? send(
            user.email,
            {
              subject: "Confirm your email address change",
              intro: `Someone asked to change your account's email address from ${user.email} to ${newAddress}. If it was you, confirm the change.`,
              action: "Confirm the change",
              outro: "If it wasn't you, ignore this email and change your password.",
            },
            data.token_hash_new,
          )
        : [];
    return [...toCurrent, ...toNew];
  }

  const copy = copyFor(type, addresses);
  if (type === "reauthentication") return send(user.email, copy, "", data.token || null);
  // The warning goes to the address that was replaced.
  const to = type === "email_changed_notification" ? addresses.oldEmail || user.email : user.email;
  return send(to, copy, data.token_hash);
}

/**
 * The business named in the link's redirect (…&business=<slug>), from its
 * team sign-in page; null without one. Not trusted: the hook only uses its
 * branding for that business's own team.
 */
export function businessInRedirect(redirectTo: string): string | null {
  if (!redirectTo) return null;
  try {
    return new URL(redirectTo).searchParams.get("business");
  } catch {
    return null;
  }
}
