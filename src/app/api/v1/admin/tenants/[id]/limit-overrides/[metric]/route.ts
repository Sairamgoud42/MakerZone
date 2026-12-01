// /api/v1/admin/tenants/{id}/limit-overrides/{metric}, Super Admins (Task 4.7).
//   PUT     { soft, hard, reason, expiresAt? }  replace the plan's limit for this business
//   DELETE  { reason }                          back to the plan's limit
// Audited; the business's entitlements are recomputed at once.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { reasonSchema, limitOverrideSchema, MODULE_KEY } from "@/modules/saas";
import { getAdminContext, removeLimitOverride, setLimitOverride } from "@/modules/saas/server";

const paramsSchema = z.object({ id: z.uuid(), metric: z.string().regex(MODULE_KEY) });
type Context = RouteContext<"/api/v1/admin/tenants/[id]/limit-overrides/[metric]">;
const NAME = "/api/v1/admin/tenants/[id]/limit-overrides/[metric]";

export const PUT = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { id, metric } = await parseParams(context.params, paramsSchema);
    await setLimitOverride(ctx.client, id, metric, await parseJson(request, limitOverrideSchema));
    return undefined;
  },
  { name: NAME },
);

export const DELETE = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { id, metric } = await parseParams(context.params, paramsSchema);
    const { reason } = await parseJson(request, reasonSchema);
    await removeLimitOverride(ctx.client, id, metric, reason);
    return undefined;
  },
  { name: NAME },
);
