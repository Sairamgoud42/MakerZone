// /api/v1/admin/plans/{key}/features/{module.feature} (FR-SA-05), Super Admins.
//   PUT     { enabled, value? }  set the feature on the plan
//   DELETE  remove it
// Businesses on the plan are recomputed at once; audited.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { FEATURE_KEY, PLAN_KEY, planFeatureSchema } from "@/modules/saas";
import { getAdminContext, setPlanFeature } from "@/modules/saas/server";

const paramsSchema = z.object({
  key: z.string().regex(PLAN_KEY),
  feature: z.string().regex(FEATURE_KEY),
});
type Context = RouteContext<"/api/v1/admin/plans/[key]/features/[feature]">;
const NAME = "/api/v1/admin/plans/[key]/features/[feature]";

export const PUT = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { key, feature } = await parseParams(context.params, paramsSchema);
    const { enabled, value } = await parseJson(request, planFeatureSchema);
    return setPlanFeature(ctx.client, key, feature, enabled, value);
  },
  { name: NAME },
);

export const DELETE = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { key, feature } = await parseParams(context.params, paramsSchema);
    return setPlanFeature(ctx.client, key, feature, null);
  },
  { name: NAME },
);
