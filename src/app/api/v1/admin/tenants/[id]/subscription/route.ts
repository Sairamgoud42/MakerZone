// GET /api/v1/admin/tenants/{id}/subscription: the live subscription, its items
// and history, plus the plans and add-ons that can be assigned. Platform admins.
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { getAdminContext, getSubscription } from "@/modules/saas/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/admin/tenants/[id]/subscription">) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    return getSubscription(ctx.client, id);
  },
  { name: "/api/v1/admin/tenants/[id]/subscription" },
);
