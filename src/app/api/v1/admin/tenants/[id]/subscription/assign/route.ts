// POST /api/v1/admin/tenants/{id}/subscription/assign { planKey, billingCycle, reason }
// (FR-SA-06): set the plan and start a paid period. Super Admins; audited.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { assignPlanSchema } from "@/modules/saas";
import { assignPlan, getAdminContext } from "@/modules/saas/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/admin/tenants/[id]/subscription/assign">) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { id } = await parseParams(context.params, paramsSchema);
    return assignPlan(ctx.client, id, await parseJson(request, assignPlanSchema));
  },
  { name: "/api/v1/admin/tenants/[id]/subscription/assign" },
);
