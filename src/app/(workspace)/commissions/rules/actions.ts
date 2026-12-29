"use server";

// Commission rules from the workspace (Task 11.3). Same guards and services as
// /api/v1/commission-rules; the database functions check permission, branches
// and the Salon module again, and audit.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { commissionRuleSchema, updateCommissionRuleSchema } from "@/modules/salon";
import {
  createCommissionRule,
  deleteCommissionRule,
  updateCommissionRule,
} from "@/modules/salon/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const ruleId = z.uuid();
const MANAGE = { module: "salon", permission: "salon.commission.manage" } as const;

export async function createCommissionRuleAction(values: unknown): Promise<ActionResult> {
  return runAction("commission_rules.create", async () => {
    const ctx = await getActionContext();
    const input = commissionRuleSchema.parse(values);
    requireAccess(ctx, MANAGE);
    await createCommissionRule(ctx.client, ctx.tenant.id, input);
    refresh();
    return undefined;
  });
}

export async function updateCommissionRuleAction(
  id: string,
  values: unknown,
): Promise<ActionResult> {
  return runAction("commission_rules.update", async () => {
    const ctx = await getActionContext();
    const input = updateCommissionRuleSchema.parse(values);
    requireAccess(ctx, MANAGE);
    await updateCommissionRule(ctx.client, ctx.tenant.id, ruleId.parse(id), input);
    refresh();
    return undefined;
  });
}

export async function deleteCommissionRuleAction(id: string): Promise<ActionResult> {
  return runAction("commission_rules.delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, MANAGE);
    await deleteCommissionRule(ctx.client, ctx.tenant.id, ruleId.parse(id));
    refresh();
    return undefined;
  });
}
