// GET /api/v1/subscription (FR-BA-10): the active business's plan, status and
// dates, price, modules, add-ons, usage against limits and recent changes
// (business_admin.subscription.view). View only: plan changes go through
// support until self-service billing (CR).
import { AppError } from "@/lib/errors";
import { route } from "@/lib/http";
import {
  getRequestContext,
  getSubscriptionOverview,
  requireAccess,
} from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, {
      module: "business_admin",
      permission: "business_admin.subscription.view",
      // Owners must see their subscription especially when it has lapsed.
      allowInactiveSubscription: true,
    });
    const overview = await getSubscriptionOverview(ctx.client, ctx.tenant.id);
    if (!overview) throw new AppError("NOT_FOUND", { message: "No subscription." });
    return overview;
  },
  { name: "/api/v1/subscription" },
);
