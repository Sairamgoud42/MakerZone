"use server";

// Rooms and equipment from the workspace (Task 7.3). Same guards and services
// as /api/v1/resources; create_resource / update_resource / delete_resource
// check the permission and branch again and audit.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { resourceSchema, updateResourceSchema } from "@/modules/appointments";
import { createResource, deleteResource, updateResource } from "@/modules/appointments/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const resourceId = z.uuid();

export async function createResourceAction(values: unknown): Promise<ActionResult> {
  return runAction("resources.create", async () => {
    const ctx = await getActionContext();
    const input = resourceSchema.parse(values);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
      branchId: input.branchId,
    });
    await createResource(ctx.client, ctx.tenant.id, input);
    refresh();
    return undefined;
  });
}

export async function updateResourceAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("resources.update", async () => {
    const ctx = await getActionContext();
    const input = updateResourceSchema.parse(values);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
    });
    await updateResource(ctx.client, ctx.tenant.id, resourceId.parse(id), input);
    refresh();
    return undefined;
  });
}

export async function deleteResourceAction(id: string): Promise<ActionResult> {
  return runAction("resources.delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
    });
    await deleteResource(ctx.client, ctx.tenant.id, resourceId.parse(id));
    refresh();
    return undefined;
  });
}
