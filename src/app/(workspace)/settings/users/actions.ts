"use server";

// Users page (FR-BA-06): invitations and member status. Same guards and
// services as /api/v1/invitations and /api/v1/members; the database checks again.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { createInvitationSchema, memberAccessSchema, memberStatusSchema } from "@/modules/tenants";
import {
  createInvitation,
  getActionContext,
  requireAccess,
  resendInvitation,
  revokeInvitation,
  setMemberStatus,
  updateMemberAccess,
} from "@/modules/tenants/server";

const MODULE = "business_admin" as const;
const id = z.uuid();

export async function inviteAction(
  values: unknown,
): Promise<ActionResult<{ email: string; emailSent: boolean }>> {
  return runAction("users.invite", async () => {
    const ctx = await getActionContext();
    const input = createInvitationSchema.parse(values);
    requireAccess(ctx, {
      module: MODULE,
      permission: "business_admin.user.create",
      quota: { metric: "users" },
    });
    const sent = await createInvitation(ctx.client, ctx.tenant.id, input);
    refresh();
    return { email: sent.email, emailSent: sent.emailSent };
  });
}

export async function resendInvitationAction(
  invitationId: string,
): Promise<ActionResult<{ emailSent: boolean }>> {
  return runAction("users.resend_invitation", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: MODULE, permission: "business_admin.user.create" });
    const sent = await resendInvitation(ctx.client, id.parse(invitationId));
    refresh();
    return { emailSent: sent.emailSent };
  });
}

export async function revokeInvitationAction(invitationId: string): Promise<ActionResult> {
  return runAction("users.revoke_invitation", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: MODULE, permission: "business_admin.user.delete" });
    await revokeInvitation(ctx.client, id.parse(invitationId));
    refresh();
    return undefined;
  });
}

export async function updateAccessAction(memberId: string, values: unknown): Promise<ActionResult> {
  return runAction("users.update_access", async () => {
    const ctx = await getActionContext();
    const input = memberAccessSchema.parse(values);
    requireAccess(ctx, { module: MODULE, permission: "business_admin.user.update" });
    await updateMemberAccess(ctx.client, id.parse(memberId), input);
    refresh();
    return undefined;
  });
}

export async function setMemberStatusAction(
  memberId: string,
  status: unknown,
): Promise<ActionResult> {
  return runAction("users.set_status", async () => {
    const ctx = await getActionContext();
    const input = memberStatusSchema.parse({ status });
    requireAccess(ctx, {
      module: MODULE,
      permission: "business_admin.user.delete",
      quota: input.status === "active" ? { metric: "users" } : undefined,
    });
    await setMemberStatus(ctx.client, id.parse(memberId), input.status);
    refresh();
    return undefined;
  });
}
