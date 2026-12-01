// /api/v1/admin/plans/{key}/limits/{metric} (FR-SA-05), Super Admins.
//   PUT     { soft, hard }  warning level and hard limit (null = none)
//   DELETE  remove the limit (unlimited)
// Businesses on the plan are recomputed at once; audited.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { MODULE_KEY, PLAN_KEY, planLimitSchema } from "@/modules/saas";
import { getAdminContext, setPlanLimit } from "@/modules/saas/server";

const paramsSchema = z.object({
  key: z.string().regex(PLAN_KEY),
  metric: z.string().regex(MODULE_KEY),
});
type Context = RouteContext<"/api/v1/admin/plans/[key]/limits/[metric]">;
const NAME = "/api/v1/admin/plans/[key]/limits/[metric]";

export const PUT = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { key, metric } = await parseParams(context.params, paramsSchema);
    return setPlanLimit(ctx.client, key, metric, await parseJson(request, planLimitSchema));
  },
  { name: NAME },
);

export const DELETE = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { key, metric } = await parseParams(context.params, paramsSchema);
    return setPlanLimit(ctx.client, key, metric, { soft: null, hard: null });
  },
  { name: NAME },
);
