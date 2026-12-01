// PUT /api/v1/admin/plans/{key} (FR-SA-05): create the plan if the key is new
// (name required), otherwise change the fields sent. Super Admins; audited.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { PLAN_KEY, savePlanSchema } from "@/modules/saas";
import { getAdminContext, savePlan } from "@/modules/saas/server";

const paramsSchema = z.object({ key: z.string().max(50).regex(PLAN_KEY) });

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/admin/plans/[key]">) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { key } = await parseParams(context.params, paramsSchema);
    await savePlan(ctx.client, key, await parseJson(request, savePlanSchema));
    return undefined;
  },
  { name: "/api/v1/admin/plans/[key]" },
);
