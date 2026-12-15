// POST /api/v1/subscription/checkout { planKey, billingCycle } (§16.3, Task 9.2):
// starts paying for a plan online (business_admin.subscription.manage, owners).
// The database prices it; a Razorpay subscription is made for that charge, and
// the answer carries what Razorpay Checkout opens with (key, subscription id,
// the amounts). The same choice again within a day reopens the same checkout.
// The plan is applied when Razorpay's subscription.charged webhook arrives.
//   404 FEATURE_DISABLED  no payment provider configured
//   409 CONFLICT          already paying online (plan changes: Task 9.4)
import { parseJson, route } from "@/lib/http";
import { startCheckoutSchema } from "@/modules/subscriptions";
import { startCheckout } from "@/modules/subscriptions/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, startCheckoutSchema);
    requireAccess(ctx, {
      module: "business_admin",
      permission: "business_admin.subscription.manage",
      allowInactiveSubscription: true,
    });
    return startCheckout(
      ctx.client,
      { tenantId: ctx.tenant.id, name: ctx.tenant.displayName, email: ctx.email },
      input,
    );
  },
  { name: "/api/v1/subscription/checkout" },
);
