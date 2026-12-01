"use server";

// Branch management from the settings pages (FR-BA-04). Same guards and
// services as /api/v1/branches; create_branch / update_branch check again.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { runAction, type ActionResult } from "@/lib/http";
import { createBranchSchema, updateBranchSchema } from "@/modules/tenants";
import {
  createBranch,
  getActionContext,
  getBranch,
  requireAccess,
  updateBranch,
  type RequestContext,
} from "@/modules/tenants/server";

const MODULE = "business_admin" as const;
const branchId = z.uuid();

/** The branch, if it belongs to the active business. */
async function branchOfActiveBusiness(ctx: RequestContext, id: string) {
  const branch = await getBranch(ctx.client, branchId.parse(id));
  if (branch.tenantId !== ctx.tenant.id) {
    throw new AppError("NOT_FOUND", { message: "Branch not found." });
  }
  return branch;
}

export async function createBranchAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("branches.create", async () => {
    const ctx = await getActionContext();
    const input = createBranchSchema.parse(values);
    requireAccess(ctx, {
      module: MODULE,
      permission: "business_admin.branch.create",
      quota: { metric: "branches" },
    });
    return (await createBranch(ctx.client, ctx.tenant.id, input)).id;
  });
  if (!result.ok) return result;
  refresh();
  redirect(`/settings/branches/${result.data}?created=1`);
}

export async function updateBranchAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("branches.update", async () => {
    const ctx = await getActionContext();
    const branch = await branchOfActiveBusiness(ctx, id);
    const input = updateBranchSchema.parse(values);
    requireAccess(ctx, {
      module: MODULE,
      permission: "business_admin.branch.update",
      branchId: branch.id,
    });
    await updateBranch(ctx.client, branch.id, input);
    refresh();
    return undefined;
  });
}

/** Deactivate (kept with its history; frees a place in the plan) or reactivate. */
export async function setBranchActiveAction(id: string, active: boolean): Promise<ActionResult> {
  return runAction("branches.set_active", async () => {
    const ctx = await getActionContext();
    const branch = await branchOfActiveBusiness(ctx, id);
    requireAccess(ctx, {
      module: MODULE,
      permission: "business_admin.branch.delete",
      quota: active && !branch.isActive ? { metric: "branches" } : undefined,
    });
    await updateBranch(ctx.client, branch.id, { isActive: z.boolean().parse(active) });
    refresh();
    return undefined;
  });
}

export async function makeDefaultBranchAction(id: string): Promise<ActionResult> {
  return runAction("branches.make_default", async () => {
    const ctx = await getActionContext();
    const branch = await branchOfActiveBusiness(ctx, id);
    requireAccess(ctx, { module: MODULE, permission: "business_admin.branch.update" });
    await updateBranch(ctx.client, branch.id, { isDefault: true });
    refresh();
    return undefined;
  });
}
