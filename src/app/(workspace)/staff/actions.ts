"use server";

// Staff profiles from the workspace pages (FR-CORE-02). Same guards and
// services as /api/v1/staff; create_staff / update_staff check again.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { createStaffSchema, updateStaffSchema } from "@/modules/core";
import { createStaff, getStaff, updateStaff } from "@/modules/core/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const staffId = z.uuid();

export async function createStaffAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("staff.create", async () => {
    const ctx = await getActionContext();
    const input = createStaffSchema.parse(values);
    requireAccess(ctx, { module: "core", permission: "core.staff.create" });
    return createStaff(ctx.client, ctx.tenant.id, input);
  });
  if (!result.ok) return result;
  refresh();
  redirect(`/staff/${result.data}?created=1`);
}

export async function updateStaffAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("staff.update", async () => {
    const ctx = await getActionContext();
    const input = updateStaffSchema.parse(values);
    requireAccess(ctx, { module: "core", permission: "core.staff.update" });
    const staff = await getStaff(ctx.client, ctx.tenant.id, staffId.parse(id));
    await updateStaff(ctx.client, staff.id, input);
    refresh();
    return undefined;
  });
}

/** Deactivate (kept for history, hidden from booking) or reactivate. */
export async function setStaffActiveAction(id: string, active: boolean): Promise<ActionResult> {
  return runAction("staff.set_active", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: "core", permission: "core.staff.delete" });
    const staff = await getStaff(ctx.client, ctx.tenant.id, staffId.parse(id));
    await updateStaff(ctx.client, staff.id, { isActive: z.boolean().parse(active) });
    refresh();
    return undefined;
  });
}
