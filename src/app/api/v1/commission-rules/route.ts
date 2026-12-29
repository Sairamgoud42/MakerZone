// /api/v1/commission-rules (Task 11.3): what staff earn on what they do and sell.
//   GET   every rule (salon.commission.view for everyone's, not only one's own)
//   POST  { staffId?, appliesTo: services | category | service | memberships |
//         other, categoryId?, serviceId?, rateType: percent | amount, rate };
//         no staffId: everyone (salon.commission.manage, all branches); 201
//         with the rule. A second for the same person and thing: 409.
import { parseJson, route } from "@/lib/http";
import { commissionRuleSchema } from "@/modules/salon";
import { createCommissionRule, listCommissionRules } from "@/modules/salon/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "salon", permission: "salon.commission.view" });
    return { data: await listCommissionRules(ctx.client, ctx.tenant.id) };
  },
  { name: "/api/v1/commission-rules" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, commissionRuleSchema);
    requireAccess(ctx, { module: "salon", permission: "salon.commission.manage" });
    return Response.json(await createCommissionRule(ctx.client, ctx.tenant.id, input), {
      status: 201,
    });
  },
  { name: "/api/v1/commission-rules" },
);
