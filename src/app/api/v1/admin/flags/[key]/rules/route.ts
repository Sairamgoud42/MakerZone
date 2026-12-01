// PUT /api/v1/admin/flags/{key}/rules { scope, target?, enabled, rolloutPercent?, reason? }
// (FR-SA-12): set one rule (global / plan / business); enabled null removes it.
// Super Admins; audited; applies at once.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { FLAG_KEY, flagRuleSchema } from "@/modules/saas";
import { getAdminContext, setFlagRule } from "@/modules/saas/server";

const paramsSchema = z.object({ key: z.string().max(100).regex(FLAG_KEY) });

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/admin/flags/[key]/rules">) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { key } = await parseParams(context.params, paramsSchema);
    await setFlagRule(ctx.client, key, await parseJson(request, flagRuleSchema));
    return undefined;
  },
  { name: "/api/v1/admin/flags/[key]/rules" },
);
