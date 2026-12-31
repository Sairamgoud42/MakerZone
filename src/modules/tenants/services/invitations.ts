/**
 * Invitations (FR-BA-06): create, resend, revoke, list, preview, accept.
 *
 * The token is generated here, its SHA-256 hash goes to the database, and the
 * token itself only travels in the email link, after "#" so it never reaches
 * server logs: <app>/invitations/accept#token=…
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { publicEnv } from "@/lib/env/public";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import { generateToken, hashToken } from "@/lib/tokens";
import { sendEmail } from "@/services/email";
import type { Database } from "@/types/database";

import { invitationEmail } from "../emails/invitation-email";
import type { CreateInvitationInput, InvitationStatus } from "../validations";
import { emailLogoUrl, getEmailBranding } from "./branding";

type Client = SupabaseClient<Database>;

const custom =
  (code: ConstructorParameters<typeof AppError>[0], message: string, path?: string) => () =>
    new AppError(code, {
      message,
      details: path ? { issues: [{ path, message }] } : undefined,
    });

/** SQLSTATEs raised on purpose by the invitation functions (see the migration). */
const INVITATION_ERRORS: DatabaseErrorOptions = {
  fields: {
    invitations_one_pending_per_email_idx: {
      path: "email",
      message: "This person already has a pending invitation. Resend it instead.",
    },
  },
  codes: {
    MZ003: custom("RATE_LIMITED", "This invitation was sent moments ago. Try again in a minute."),
    MZ004: custom("CONFLICT", "This invitation has expired. Ask for a new one."),
    MZ005: custom("FORBIDDEN", "This business is not active."),
    MZ006: custom("CONFLICT", "This person is already a member.", "email"),
    MZ007: custom(
      "VALIDATION_FAILED",
      "Ownership is transferred, not given by invitation.",
      "roleIds",
    ),
    MZ008: custom("CONFLICT", "This invitation is no longer open."),
    MZ009: custom(
      "FORBIDDEN",
      "This invitation is for another email address. Sign in with that address.",
    ),
    MZ010: custom("FORBIDDEN", "Confirm your email address first."),
    // Inviting or joining would go over the plan's active users (Task 6.13).
    MZ016: () =>
      new AppError("QUOTA_EXCEEDED", {
        message:
          "This business has no free user places on its plan. The owner can upgrade, or deactivate someone first.",
        details: { metric: "users" },
      }),
    MZ011: custom(
      "VALIDATION_FAILED",
      "Choose a role and all branches or at least one branch.",
      "roleIds",
    ),
    P0002: custom(
      "NOT_FOUND",
      "This invitation was not found. It may have been revoked or replaced.",
    ),
    "42501": custom(
      "FORBIDDEN",
      "You cannot invite with these roles or branches. You can only grant access you have yourself.",
    ),
  },
};

interface InvitationDetails {
  invitation_id: string;
  tenant_id: string;
  email: string;
  tenant_display_name: string;
  inviter_name: string;
  expires_at: string;
}

const acceptUrl = (token: string) =>
  `${publicEnv.NEXT_PUBLIC_APP_URL}/invitations/accept#token=${token}`;

/** The business's branding for the email (Task 12.5); the plain email without it. */
async function brandOf(tenantId: string) {
  try {
    const branding = await getEmailBranding(tenantId);
    return (
      branding && {
        name: branding.name,
        colour: branding.primaryColour,
        logoUrl: emailLogoUrl(branding),
        fromName: branding.emailFromName,
      }
    );
  } catch (err) {
    logger.warn("invitation email without branding", { tenant_id: tenantId, err });
    return null;
  }
}

async function deliver(details: InvitationDetails, token: string): Promise<boolean> {
  try {
    await sendEmail(
      invitationEmail({
        to: details.email,
        tenantName: details.tenant_display_name,
        inviterName: details.inviter_name,
        acceptUrl: acceptUrl(token),
        expiresAt: details.expires_at,
        brand: await brandOf(details.tenant_id),
      }),
    );
    return true;
  } catch (err) {
    // The invitation exists; the admin can resend it.
    logger.error("invitation email not sent", { invitation_id: details.invitation_id, err });
    return false;
  }
}

export interface InvitationSent {
  invitationId: string;
  email: string;
  expiresAt: string;
  emailSent: boolean;
}

export async function createInvitation(
  client: Client,
  tenantId: string,
  input: CreateInvitationInput,
): Promise<InvitationSent> {
  const token = generateToken();
  const { data, error } = await client.rpc("create_invitation", {
    p_tenant_id: tenantId,
    p_email: input.email,
    p_role_ids: input.roleIds,
    p_branch_ids: input.branchIds,
    p_all_branches: input.allBranches,
    p_token_hash: hashToken(token),
  });
  if (error) throw toAppErrorFromDatabase(error, INVITATION_ERRORS);

  const details = data as unknown as InvitationDetails;
  return {
    invitationId: details.invitation_id,
    email: details.email,
    expiresAt: details.expires_at,
    emailSent: await deliver(details, token),
  };
}

/** Sends a new link; the old one stops working. */
export async function resendInvitation(
  client: Client,
  invitationId: string,
): Promise<InvitationSent> {
  const token = generateToken();
  const { data, error } = await client.rpc("resend_invitation", {
    p_invitation_id: invitationId,
    p_token_hash: hashToken(token),
  });
  if (error) throw toAppErrorFromDatabase(error, INVITATION_ERRORS);

  const details = data as unknown as InvitationDetails;
  return {
    invitationId: details.invitation_id,
    email: details.email,
    expiresAt: details.expires_at,
    emailSent: await deliver(details, token),
  };
}

export async function revokeInvitation(client: Client, invitationId: string): Promise<void> {
  const { error } = await client.rpc("revoke_invitation", { p_invitation_id: invitationId });
  if (error) throw toAppErrorFromDatabase(error, INVITATION_ERRORS);
}

export interface InvitationSummary {
  id: string;
  email: string;
  status: InvitationStatus;
  roleIds: string[];
  branchIds: string[];
  allBranches: boolean;
  expiresAt: string;
  sendCount: number;
  createdAt: string;
}

/** Invitations of a tenant (RLS: business_admin.user.view). Newest first. */
export async function listInvitations(
  client: Client,
  tenantId: string,
): Promise<InvitationSummary[]> {
  const { data, error } = await client
    .from("invitations")
    .select(
      "id, email, status, role_ids, branch_ids, all_branches, expires_at, send_count, created_at",
    )
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw toAppErrorFromDatabase(error);

  const now = Date.now();
  return data.map((row) => ({
    id: row.id,
    email: row.email,
    status:
      row.status === "pending" && Date.parse(row.expires_at) <= now
        ? "expired"
        : (row.status as InvitationStatus),
    roleIds: row.role_ids,
    branchIds: row.branch_ids,
    allBranches: row.all_branches,
    expiresAt: row.expires_at,
    sendCount: row.send_count,
    createdAt: row.created_at,
  }));
}

export interface InvitationPreview {
  status: InvitationStatus;
  tenantName: string;
  email: string;
  inviterName: string;
  expiresAt: string;
}

/** What the accept page shows. Works without a session (the token is the proof). */
export async function previewInvitation(client: Client, token: string): Promise<InvitationPreview> {
  const { data, error } = await client.rpc("invitation_preview", {
    p_token_hash: hashToken(token),
  });
  if (error) throw toAppErrorFromDatabase(error);
  if (!data) throw INVITATION_ERRORS.codes!.P0002({ code: "P0002", message: "" });

  const p = data as unknown as InvitationDetails & { status: InvitationStatus };
  return {
    status: p.status,
    tenantName: p.tenant_display_name,
    email: p.email,
    inviterName: p.inviter_name,
    expiresAt: p.expires_at,
  };
}

/** The signed-in user joins the business. Returns the tenant id. */
export async function acceptInvitation(
  client: Client,
  token: string,
): Promise<{ tenantId: string }> {
  const { data, error } = await client.rpc("accept_invitation", { p_token_hash: hashToken(token) });
  if (error) throw toAppErrorFromDatabase(error, INVITATION_ERRORS);
  return { tenantId: data };
}
