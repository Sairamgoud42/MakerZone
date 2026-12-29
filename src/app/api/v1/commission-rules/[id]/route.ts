// /api/v1/commission-rules/{id} (Task 11.3), salon.commission.manage with all
// branches
//   PATCH   { rateType?, rate? }; 200 with the rule. What was earned stays.
//   DELETE  for good; 204
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updateCommissionRuleSchema } from "@/modules/salon";
import { deleteCommissionRule, updateCommissionRule } from "@/modules/salon/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/commission-rules/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateCommissionRuleSchema);
    requireAccess(ctx, { module: "salon", permission: "salon.commission.manage" });
    return updateCommissionRule(ctx.client, ctx.tenant.id, id, input);
  },
  { name: "/api/v1/commission-rules/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/commission-rules/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "salon", permission: "salon.commission.manage" });
    await deleteCommissionRule(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/commission-rules/[id]" },
);
