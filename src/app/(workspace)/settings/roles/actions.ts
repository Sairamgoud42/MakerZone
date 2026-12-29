"use server";

// Custom roles from the workspace (Task 11.8). Same guards and services as
// /api/v1/roles; the database functions check again and audit.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { roleChangesSchema, roleInputSchema } from "@/modules/tenants";
import {
  createRole,
  deleteRole,
  getActionContext,
  requireAccess,
  updateRole,
} from "@/modules/tenants/server";

const roleId = z.uuid();

export async function createRoleAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("roles.create", async () => {
    const ctx = await getActionContext();
    const input = roleInputSchema.parse(values);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.role.create" });
    return createRole(ctx.client, ctx.tenant.id, input);
  });
  if (!result.ok) return result;
  refresh();
  redirect("/settings/roles");
}

export async function updateRoleAction(id: string, values: unknown): Promise<ActionResult> {
  const result = await runAction("roles.update", async () => {
    const ctx = await getActionContext();
    const changes = roleChangesSchema.parse(values);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.role.update" });
    await updateRole(ctx.client, ctx.tenant.id, roleId.parse(id), changes);
    return undefined;
  });
  if (!result.ok) return result;
  refresh();
  redirect("/settings/roles");
}

export async function deleteRoleAction(id: string): Promise<ActionResult> {
  return runAction("roles.delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.role.delete" });
    await deleteRole(ctx.client, ctx.tenant.id, roleId.parse(id));
    refresh();
    return undefined;
  });
}
