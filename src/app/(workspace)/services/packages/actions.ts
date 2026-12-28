"use server";

// Packages from the workspace (Task 11.1). Same guards and services as
// /api/v1/packages; the database functions check permission, branches and the
// Salon module again, and audit.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { packageSchema, updatePackageSchema } from "@/modules/salon";
import { createPackage, deletePackage, updatePackage } from "@/modules/salon/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const packageId = z.uuid();

export async function createPackageAction(values: unknown): Promise<ActionResult> {
  return runAction("packages.create", async () => {
    const ctx = await getActionContext();
    const input = packageSchema.parse(values);
    requireAccess(ctx, { module: "salon", permission: "core.service.create" });
    await createPackage(ctx.client, ctx.tenant.id, input);
    refresh();
    return undefined;
  });
}

export async function updatePackageAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("packages.update", async () => {
    const ctx = await getActionContext();
    const input = updatePackageSchema.parse(values);
    requireAccess(ctx, { module: "salon", permission: "core.service.update" });
    await updatePackage(ctx.client, ctx.tenant.id, packageId.parse(id), input);
    refresh();
    return undefined;
  });
}

export async function deletePackageAction(id: string): Promise<ActionResult> {
  return runAction("packages.delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: "salon", permission: "core.service.delete" });
    await deletePackage(ctx.client, ctx.tenant.id, packageId.parse(id));
    refresh();
    return undefined;
  });
}
