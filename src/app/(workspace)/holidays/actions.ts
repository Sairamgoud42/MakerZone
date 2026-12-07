"use server";

// Holidays from the workspace (FR-APT-06, Task 7.2). Same guards and services
// as /api/v1/holidays; create_holiday / update_holiday / delete_holiday check
// the permission and branch again and audit.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { holidaySchema, updateHolidaySchema } from "@/modules/appointments";
import { createHoliday, deleteHoliday, updateHoliday } from "@/modules/appointments/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const holidayId = z.uuid();

export async function createHolidayAction(values: unknown): Promise<ActionResult> {
  return runAction("holidays.create", async () => {
    const ctx = await getActionContext();
    const input = holidaySchema.parse(values);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
      branchId: input.branchId,
    });
    await createHoliday(ctx.client, ctx.tenant.id, input);
    refresh();
    return undefined;
  });
}

export async function updateHolidayAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("holidays.update", async () => {
    const ctx = await getActionContext();
    const input = updateHolidaySchema.parse(values);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
    });
    await updateHoliday(ctx.client, ctx.tenant.id, holidayId.parse(id), input);
    refresh();
    return undefined;
  });
}

export async function deleteHolidayAction(id: string): Promise<ActionResult> {
  return runAction("holidays.delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
    });
    await deleteHoliday(ctx.client, ctx.tenant.id, holidayId.parse(id));
    refresh();
    return undefined;
  });
}
