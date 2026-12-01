// PUT /api/v1/admin/plans/{key}/prices/{monthly|yearly} { amount } (FR-SA-05).
// A new price version (the old one is kept as history); null stops offering the
// cycle. Super Admins; audited.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { BILLING_CYCLES, PLAN_KEY, priceSchema } from "@/modules/saas";
import { getAdminContext, setPlanPrice } from "@/modules/saas/server";

const paramsSchema = z.object({ key: z.string().regex(PLAN_KEY), cycle: z.enum(BILLING_CYCLES) });

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/admin/plans/[key]/prices/[cycle]">) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { key, cycle } = await parseParams(context.params, paramsSchema);
    const { amount } = await parseJson(request, priceSchema);
    await setPlanPrice(ctx.client, key, cycle, amount);
    return undefined;
  },
  { name: "/api/v1/admin/plans/[key]/prices/[cycle]" },
);
