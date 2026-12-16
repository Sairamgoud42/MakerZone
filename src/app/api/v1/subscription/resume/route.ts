// POST /api/v1/subscription/resume (§16.3, Task 9.4): undoes a cancellation
// before the period ends (business_admin.subscription.manage), for a plan paid
// by hand. A Razorpay subscription can't be made to renew again once told to
// stop, so a plan paid online is resumed by choosing it again on the
// subscription page: it starts when the current period ends.
//   409 CONFLICT   nothing to resume, or the plan is paid online
import { route } from "@/lib/http";
import { resumeSubscription } from "@/modules/subscriptions/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, {
      module: "business_admin",
      permission: "business_admin.subscription.manage",
      allowInactiveSubscription: true,
    });
    await resumeSubscription(ctx.client, ctx.tenant.id);
    return { resumed: true };
  },
  { name: "/api/v1/subscription/resume" },
);
