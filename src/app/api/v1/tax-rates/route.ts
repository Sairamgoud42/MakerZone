// /api/v1/tax-rates (FR-CORE-05), the active business's GST rates
//   GET   ?includeInactive=true  active rates by rate (every member: staff bill too)
//   POST  { name, rate, cessRate?, kind? } (business_admin.settings.update; all branches)
// The guard runs first; create_tax_rate checks again and audits.
import { z } from "zod";

import { parseJson, parseQuery, route } from "@/lib/http";
import { createTaxRateSchema } from "@/modules/core";
import { createTaxRate, listTaxRates } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const querySchema = z.object({
  includeInactive: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const { includeInactive } = parseQuery(request, querySchema);
    return { data: await listTaxRates(ctx.client, ctx.tenant.id, { includeInactive }) };
  },
  { name: "/api/v1/tax-rates" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createTaxRateSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.update" });
    const id = await createTaxRate(ctx.client, ctx.tenant.id, input);
    const rates = await listTaxRates(ctx.client, ctx.tenant.id, { includeInactive: true });
    return Response.json(
      rates.find((r) => r.id === id),
      { status: 201 },
    );
  },
  { name: "/api/v1/tax-rates" },
);
