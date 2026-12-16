// POST /api/v1/subscription/cancel (§16.3, Task 9.4): cancels the plan at the
// end of the period already paid for (business_admin.subscription.manage).
// Nothing is refunded; the business keeps its plan until { endsAt }, then the
// lifecycle job moves it on. A plan paid through Razorpay is told not to renew.
// Cancelling again answers the same date.
//   409 CONFLICT   no paid plan to cancel (trial, or already lapsed)
import { route } from "@/lib/http";
import { cancelSubscription } from "@/modules/subscriptions/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, {
      module: "business_admin",
      permission: "business_admin.subscription.manage",
      allowInactiveSubscription: true,
    });
    return cancelSubscription(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/subscription/cancel" },
);
