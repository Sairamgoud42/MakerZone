// PATCH /api/v1/admin/modules/{key} { description?, isActive? } (FR-SA-03).
// Super Admins with MFA. Switching a module on or off recomputes the
// entitlements of the businesses it affects; the response says how many.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { MODULE_KEY, updateModuleSchema } from "@/modules/saas";
import { getAdminContext, updateModule } from "@/modules/saas/server";

const paramsSchema = z.object({ key: z.string().regex(MODULE_KEY) });

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/admin/modules/[key]">) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { key } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateModuleSchema);
    return updateModule(ctx.client, key, input);
  },
  { name: "/api/v1/admin/modules/[key]" },
);
