// /api/v1/tax-rates/{id}
//   PATCH  { name?, isActive? } (business_admin.settings.update; all branches).
//          The percentages never change: add a new rate instead. A rate
//          still used by services can't be deactivated (409).
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { parseJson, parseParams, route } from "@/lib/http";
import { updateTaxRateSchema } from "@/modules/core";
import { listTaxRates, updateTaxRate } from "@/modules/core/server";
import { getRequestContext, requireAccess, type RequestContext } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

async function rateOf(ctx: RequestContext, id: string) {
  const rate = (await listTaxRates(ctx.client, ctx.tenant.id, { includeInactive: true })).find(
    (r) => r.id === id,
  );
  if (!rate) throw new AppError("NOT_FOUND", { message: "Tax rate not found." });
  return rate;
}

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/tax-rates/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateTaxRateSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.update" });
    await rateOf(ctx, id);
    await updateTaxRate(ctx.client, id, input);
    return rateOf(ctx, id);
  },
  { name: "/api/v1/tax-rates/[id]" },
);
