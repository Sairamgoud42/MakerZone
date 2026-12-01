// PUT /api/v1/admin/plans/{key}/modules { modules } (FR-SA-05): the sellable
// modules the plan includes (core modules are always included). Businesses on
// the plan are recomputed at once. Super Admins; audited.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { PLAN_KEY, planModulesSchema } from "@/modules/saas";
import { getAdminContext, setPlanModules } from "@/modules/saas/server";

const paramsSchema = z.object({ key: z.string().regex(PLAN_KEY) });

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/admin/plans/[key]/modules">) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { key } = await parseParams(context.params, paramsSchema);
    const { modules } = await parseJson(request, planModulesSchema);
    return setPlanModules(ctx.client, key, modules);
  },
  { name: "/api/v1/admin/plans/[key]/modules" },
);
