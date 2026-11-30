/**
 * The invitation email. Plain, accessible HTML plus a text version.
 * Branded templates come with the notification service (Task 3.9).
 */
import "server-only";

import { escapeHtml, type EmailMessage } from "@/services/email";

export interface InvitationEmailData {
  to: string;
  tenantName: string;
  inviterName: string;
  acceptUrl: string;
  expiresAt: string;
}

export function invitationEmail(data: InvitationEmailData): EmailMessage {
  const expires = new Date(data.expiresAt).toUTCString().replace(" GMT", " UTC");
  const subject = `${data.inviterName} invited you to ${data.tenantName} on MakerZone`;
  const tenant = escapeHtml(data.tenantName);
  const inviter = escapeHtml(data.inviterName);
  const url = escapeHtml(data.acceptUrl);

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#111827">
    <h1 style="font-size:20px;margin:0 0 16px">Join ${tenant} on MakerZone</h1>
    <p style="margin:0 0 16px">${inviter} invited you to work with ${tenant}.</p>
    <p style="margin:0 0 24px">
      <a href="${url}" style="display:inline-block;background:#111827;color:#ffffff;padding:10px 16px;border-radius:6px;text-decoration:none">
        Accept invitation
      </a>
    </p>
    <p style="margin:0 0 8px;color:#4b5563;font-size:14px">The link works once and expires on ${escapeHtml(expires)}.</p>
    <p style="margin:0;color:#4b5563;font-size:14px">If you were not expecting this, you can ignore this email.</p>
  </body>
</html>`;

  const text = [
    `${data.inviterName} invited you to work with ${data.tenantName} on MakerZone.`,
    "",
    `Accept the invitation: ${data.acceptUrl}`,
    "",
    `The link works once and expires on ${expires}.`,
    "If you were not expecting this, you can ignore this email.",
  ].join("\n");

  return { to: data.to, subject, html, text, tag: "invitation" };
}
