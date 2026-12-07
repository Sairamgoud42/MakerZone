// /api/v1/booking-policies/{scope} (FR-APT-12, Task 7.4); scope: "business"
// or a branch id.
//   GET     the rules in force there: the branch's own, else the business's,
//           else the built-in ones (branchId and id say which)
//           (appointments.booking_policy.view)
//   PUT     { minAdvanceMin?, maxAdvanceDays?, cancelCutoffHours?,
//           rescheduleCutoffHours?, maxReschedules?, slotIntervalMin?,
//           reminderHours? }: a new version; rules left out stay as they are
//           in force there. A branch gets its own rules. A new reminder time
//           moves the reminders of upcoming appointments there.
//           (appointments.booking_policy.manage in the branch; all branches
//           for the business); 200 with the rules
//   DELETE  a branch only: it follows the business's rules again; 204
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { parseJson, parseParams, route } from "@/lib/http";
import { bookingPolicySchema, bookingPolicyScopeSchema } from "@/modules/appointments";
import {
  clearBookingPolicy,
  getBookingPolicy,
  setBookingPolicy,
} from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ scope: bookingPolicyScopeSchema });
const branchOf = (scope: string) => (scope === "business" ? null : scope);

export const GET = route(
  async (request, context: RouteContext<"/api/v1/booking-policies/[scope]">) => {
    const ctx = await getRequestContext(request);
    const { scope } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "appointments", permission: "appointments.booking_policy.view" });
    return getBookingPolicy(ctx.client, ctx.tenant.id, branchOf(scope));
  },
  { name: "/api/v1/booking-policies/[scope]" },
);

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/booking-policies/[scope]">) => {
    const ctx = await getRequestContext(request);
    const { scope } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, bookingPolicySchema);
    const branchId = branchOf(scope);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
      branchId,
    });
    return setBookingPolicy(ctx.client, ctx.tenant.id, branchId, input);
  },
  { name: "/api/v1/booking-policies/[scope]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/booking-policies/[scope]">) => {
    const ctx = await getRequestContext(request);
    const { scope } = await parseParams(context.params, paramsSchema);
    const branchId = branchOf(scope);
    if (branchId === null) {
      throw new AppError("VALIDATION_FAILED", {
        message: "The business's rules can be changed, not removed.",
      });
    }
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
      branchId,
    });
    await clearBookingPolicy(ctx.client, ctx.tenant.id, branchId);
  },
  { name: "/api/v1/booking-policies/[scope]" },
);
