"use server";

// Staff profiles from the workspace pages (FR-CORE-02). Same guards and
// services as /api/v1/staff; create_staff / update_staff check again.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import {
  leaveRequestSchema,
  leaveStatusSchema,
  oneOffBreakSchema,
  scheduleSchema,
  staffServicesSchema,
  type LeaveStatus,
} from "@/modules/appointments";
import {
  createBreak,
  deleteBreak,
  requestLeave,
  setLeaveStatus,
  setSchedule,
  setStaffServices,
} from "@/modules/appointments/server";
import { createStaffSchema, updateStaffSchema } from "@/modules/core";
import { createStaff, getStaff, updateStaff } from "@/modules/core/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const staffId = z.uuid();

/** The link table's rows: { id, durationOverride, priceOverride }. */
const drafts = z.array(
  z.object({ id: z.string(), durationOverride: z.unknown(), priceOverride: z.unknown() }),
);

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

/** The services this person performs, with their own duration / price (Task 7.1). */
export async function saveStaffServicesAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("staff.services", async () => {
    const ctx = await getActionContext();
    const input = staffServicesSchema.parse({
      services: drafts.parse(values).map(({ id: serviceId, ...rest }) => ({ serviceId, ...rest })),
    });
    requireAccess(ctx, { module: "appointments", permission: "core.staff.update" });
    await setStaffServices(ctx.client, staffId.parse(id), input);
    refresh();
    return undefined;
  });
}

// ── Working hours, breaks and leave (Task 7.2) ─────────────────────────────

export async function saveScheduleAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("staff.schedule", async () => {
    const ctx = await getActionContext();
    const input = scheduleSchema.parse(values);
    requireAccess(ctx, { module: "appointments", permission: "core.staff.update" });
    await setSchedule(ctx.client, staffId.parse(id), input);
    refresh();
    return undefined;
  });
}

export async function addBreakAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("staff.break_add", async () => {
    const ctx = await getActionContext();
    const input = oneOffBreakSchema.parse(values);
    requireAccess(ctx, { module: "appointments", permission: "core.staff.update" });
    await createBreak(ctx.client, staffId.parse(id), input);
    refresh();
    return undefined;
  });
}

export async function removeBreakAction(id: string, breakId: string): Promise<ActionResult> {
  return runAction("staff.break_remove", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: "appointments", permission: "core.staff.update" });
    await deleteBreak(ctx.client, ctx.tenant.id, staffId.parse(id), z.uuid().parse(breakId));
    refresh();
    return undefined;
  });
}

/** Returns whether it was approved at once or awaits approval. */
export async function requestLeaveAction(
  id: string,
  values: unknown,
): Promise<ActionResult<LeaveStatus>> {
  return runAction("staff.leave_request", async () => {
    const ctx = await getActionContext();
    const input = leaveRequestSchema.parse(values);
    requireAccess(ctx, { module: "appointments", permission: "core.staff_leave.create" });
    const leave = await requestLeave(ctx.client, staffId.parse(id), input);
    refresh();
    return leave.status;
  });
}

export async function setLeaveStatusAction(
  id: string,
  leaveId: string,
  values: unknown,
): Promise<ActionResult> {
  return runAction("staff.leave_status", async () => {
    const ctx = await getActionContext();
    const input = leaveStatusSchema.parse(values);
    requireAccess(ctx, {
      module: "appointments",
      permission:
        input.status === "cancelled" ? "core.staff_leave.create" : "core.staff_leave.approve",
    });
    await setLeaveStatus(ctx.client, staffId.parse(id), z.uuid().parse(leaveId), input);
    refresh();
    return undefined;
  });
}
