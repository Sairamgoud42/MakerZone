// PUT /api/v1/admin/module-prices/{module}/{monthly|yearly} { amount } (FR-SA-04):
// a new add-on price version; null stops selling it for that cycle. Super Admins; audited.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { BILLING_CYCLES, MODULE_KEY, priceSchema } from "@/modules/saas";
import { getAdminContext, setModulePrice } from "@/modules/saas/server";

const paramsSchema = z.object({
  module: z.string().regex(MODULE_KEY),
  cycle: z.enum(BILLING_CYCLES),
});

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/admin/module-prices/[module]/[cycle]">) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { module, cycle } = await parseParams(context.params, paramsSchema);
    const { amount } = await parseJson(request, priceSchema);
    await setModulePrice(ctx.client, module, cycle, amount);
    return undefined;
  },
  { name: "/api/v1/admin/module-prices/[module]/[cycle]" },
);
