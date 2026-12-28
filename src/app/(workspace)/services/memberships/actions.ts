"use server";

// Memberships from the workspace (Task 11.2). Same guards and services as
// /api/v1/memberships; the database functions check permission, branches and
// the Salon module again, and audit.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { membershipSchema, updateMembershipSchema } from "@/modules/salon";
import { createMembership, deleteMembership, updateMembership } from "@/modules/salon/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const membershipId = z.uuid();

export async function createMembershipAction(values: unknown): Promise<ActionResult> {
  return runAction("memberships.create", async () => {
    const ctx = await getActionContext();
    const input = membershipSchema.parse(values);
    requireAccess(ctx, { module: "salon", permission: "core.service.create" });
    await createMembership(ctx.client, ctx.tenant.id, input);
    refresh();
    return undefined;
  });
}

export async function updateMembershipAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("memberships.update", async () => {
    const ctx = await getActionContext();
    const input = updateMembershipSchema.parse(values);
    requireAccess(ctx, { module: "salon", permission: "core.service.update" });
    await updateMembership(ctx.client, ctx.tenant.id, membershipId.parse(id), input);
    refresh();
    return undefined;
  });
}

export async function deleteMembershipAction(id: string): Promise<ActionResult> {
  return runAction("memberships.delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: "salon", permission: "core.service.delete" });
    await deleteMembership(ctx.client, ctx.tenant.id, membershipId.parse(id));
    refresh();
    return undefined;
  });
}
