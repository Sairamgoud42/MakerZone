// PATCH /api/v1/modules/{key}: { enabled } switches one module on or off
//   (business_admin.module.manage, all branches). Turning on adds the modules
//   it needs; turning off is refused (409) while an active module needs it;
//   modules outside the plan are refused (403).
// set_enabled_modules checks permission, plan and dependencies again and audits.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { moduleToggleSchema } from "@/modules/tenants";
import { getRequestContext, requireAccess, switchModule } from "@/modules/tenants/server";

const paramsSchema = z.object({ key: z.string().regex(/^[a-z][a-z0-9_]*$/) });

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/modules/[key]">) => {
    const ctx = await getRequestContext(request);
    const { key } = await parseParams(context.params, paramsSchema);
    const { enabled } = await parseJson(request, moduleToggleSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.module.manage" });
    return switchModule(ctx, key, enabled);
  },
  { name: "/api/v1/modules/[key]" },
);
