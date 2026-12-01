// /api/v1/admin/modules/{key}/dependencies/{requires} (FR-SA-03), Super Admins.
//   PUT     { type: "hard" | "soft" }  add or change the dependency
//   DELETE  remove it
// Hard dependencies must stay loop-free; affected businesses are recomputed.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { MODULE_KEY, moduleDependencySchema } from "@/modules/saas";
import { getAdminContext, setModuleDependency } from "@/modules/saas/server";

const paramsSchema = z.object({
  key: z.string().regex(MODULE_KEY),
  requires: z.string().regex(MODULE_KEY),
});
type Context = RouteContext<"/api/v1/admin/modules/[key]/dependencies/[requires]">;
const NAME = "/api/v1/admin/modules/[key]/dependencies/[requires]";

export const PUT = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { key, requires } = await parseParams(context.params, paramsSchema);
    const { type } = await parseJson(request, moduleDependencySchema);
    return setModuleDependency(ctx.client, key, requires, type);
  },
  { name: NAME },
);

export const DELETE = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { key, requires } = await parseParams(context.params, paramsSchema);
    return setModuleDependency(ctx.client, key, requires, null);
  },
  { name: NAME },
);
