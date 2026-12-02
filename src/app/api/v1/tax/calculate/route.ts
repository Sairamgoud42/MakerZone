// POST /api/v1/tax/calculate (FR-CORE-05): the GST engine's answer for some
// lines at a branch, without saving anything. Used for the billing screen's
// live totals; invoices use the same engine when they are saved.
//   body: { branchId, placeOfSupply?, lines: [{ unitPrice, qty?, discount?,
//           taxRateId?, priceIncludesTax? }] }
// Any member of the business may preview.
import { parseJson, route } from "@/lib/http";
import { calculateTaxSchema } from "@/modules/core";
import { calculateTax } from "@/modules/core/server";
import { getRequestContext } from "@/modules/tenants/server";

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, calculateTaxSchema);
    return calculateTax(ctx.client, ctx.tenant.id, input);
  },
  { name: "/api/v1/tax/calculate" },
);
