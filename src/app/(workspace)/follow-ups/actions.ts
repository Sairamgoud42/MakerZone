"use server";

// Follow-ups from the workspace (Task 11.5). Same guards and services as
// /api/v1/follow-ups; the database functions check who may change one and audit.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { createFollowUpSchema, updateFollowUpSchema } from "@/modules/crm";
import { createFollowUp, updateFollowUp } from "@/modules/crm/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

export async function createFollowUpAction(values: unknown): Promise<ActionResult> {
  return runAction("follow_ups.create", async () => {
    const ctx = await getActionContext();
    const input = createFollowUpSchema.parse(values);
    requireAccess(ctx, { module: "crm", permission: "crm.note.create" });
    await createFollowUp(ctx.client, ctx.tenant.id, input);
    refresh();
    return undefined;
  });
}

export async function updateFollowUpAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("follow_ups.update", async () => {
    const ctx = await getActionContext();
    const input = updateFollowUpSchema.parse(values);
    requireAccess(ctx, { module: "crm", permission: "crm.note.view" });
    await updateFollowUp(ctx.client, ctx.tenant.id, z.uuid().parse(id), input);
    refresh();
    return undefined;
  });
}
