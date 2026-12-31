/**
 * The invitation email: HTML plus a text version. It comes from the business
 * (Task 12.5): its name, logo and colour, and its sender name. Without its
 * branding (the lookup failed) it is MakerZone's plain email.
 */
import "server-only";

import {
  emailButton,
  emailHtml,
  emailParagraph,
  escapeHtml,
  type EmailBrand,
  type EmailMessage,
} from "@/services/email";

export interface InvitationEmailData {
  to: string;
  tenantName: string;
  inviterName: string;
  acceptUrl: string;
  expiresAt: string;
  /** The business's branding; null for the plain email. */
  brand?: (EmailBrand & { name: string; fromName: string }) | null;
}

export function invitationEmail(data: InvitationEmailData): EmailMessage {
  const expires = new Date(data.expiresAt).toUTCString().replace(" GMT", " UTC");
  const brand = data.brand ?? null;
  const name = brand?.name ?? data.tenantName;
  const subject = brand
    ? `${data.inviterName} invited you to join ${name}`
    : `${data.inviterName} invited you to ${name} on MakerZone`;
  const heading = brand ? `Join ${name}` : `Join ${name} on MakerZone`;

  const html = emailHtml(
    brand ?? {},
    `<h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(heading)}</h1>` +
      emailParagraph(`${data.inviterName} invited you to work with ${name}.`) +
      emailButton(data.acceptUrl, "Accept invitation", brand ?? {}) +
      emailParagraph(`The link works once and expires on ${expires}.`, true) +
      emailParagraph("If you were not expecting this, you can ignore this email.", true),
  );

  const text = [
    brand
      ? `${data.inviterName} invited you to work with ${name}.`
      : `${data.inviterName} invited you to work with ${name} on MakerZone.`,
    "",
    `Accept the invitation: ${data.acceptUrl}`,
    "",
    `The link works once and expires on ${expires}.`,
    "If you were not expecting this, you can ignore this email.",
  ].join("\n");

  return { to: data.to, subject, html, text, tag: "invitation", fromName: brand?.fromName };
}
