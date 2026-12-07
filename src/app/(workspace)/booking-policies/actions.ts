"use server";

// Booking rules from the workspace (FR-APT-12, Task 7.4). Same guards and
// services as /api/v1/booking-policies; set_booking_policy /
// clear_booking_policy check the permission and branch again and audit.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { bookingPolicySchema } from "@/modules/appointments";
import { clearBookingPolicy, setBookingPolicy } from "@/modules/appointments/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const branchIdSchema = z.uuid().nullable();

/** branchId null: the business's rules. */
export async function saveBookingPolicyAction(
  branchId: string | null,
  values: unknown,
): Promise<ActionResult> {
  return runAction("booking-policies.save", async () => {
    const ctx = await getActionContext();
    const branch = branchIdSchema.parse(branchId);
    const input = bookingPolicySchema.parse(values);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
      branchId: branch,
    });
    await setBookingPolicy(ctx.client, ctx.tenant.id, branch, input);
    refresh();
    return undefined;
  });
}

export async function clearBookingPolicyAction(branchId: string): Promise<ActionResult> {
  return runAction("booking-policies.clear", async () => {
    const ctx = await getActionContext();
    const branch = z.uuid().parse(branchId);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
      branchId: branch,
    });
    await clearBookingPolicy(ctx.client, ctx.tenant.id, branch);
    refresh();
    return undefined;
  });
}
