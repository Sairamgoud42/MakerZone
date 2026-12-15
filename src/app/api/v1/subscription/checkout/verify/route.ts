// POST /api/v1/subscription/checkout/verify { subscriptionId, paymentId, signature }
// (§16.3, Task 9.2): checks the response Razorpay Checkout handed the page, so
// it can say "payment received" (business_admin.subscription.manage). Answers
// { status: "paid" } once the webhook has applied the payment, else "pending".
// It changes nothing: only the verified webhook activates a subscription.
import { parseJson, route } from "@/lib/http";
import { verifyCheckoutSchema } from "@/modules/subscriptions";
import { verifyCheckoutPayment } from "@/modules/subscriptions/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, verifyCheckoutSchema);
    requireAccess(ctx, {
      module: "business_admin",
      permission: "business_admin.subscription.manage",
      allowInactiveSubscription: true,
    });
    return verifyCheckoutPayment(ctx.client, ctx.tenant.id, input);
  },
  { name: "/api/v1/subscription/checkout/verify" },
);
