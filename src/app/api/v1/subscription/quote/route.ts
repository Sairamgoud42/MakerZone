// GET /api/v1/subscription/quote?plan=&cycle= (§16.3, Task 9.2): what the plan
// would cost the active business each cycle: the plan, the add-on modules it
// keeps, GST and the total (business_admin.subscription.view). 404 for a plan
// that can't be bought online (custom, hidden, retired), 422 without a price.
import { parseQuery, route } from "@/lib/http";
import { checkoutQuoteQuerySchema } from "@/modules/subscriptions";
import { getCheckoutQuote } from "@/modules/subscriptions/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const query = parseQuery(request, checkoutQuoteQuerySchema);
    requireAccess(ctx, {
      module: "business_admin",
      permission: "business_admin.subscription.view",
      // A lapsed business must be able to pay to come back.
      allowInactiveSubscription: true,
    });
    return getCheckoutQuote(ctx.client, ctx.tenant.id, query.plan, query.cycle);
  },
  { name: "/api/v1/subscription/quote" },
);
