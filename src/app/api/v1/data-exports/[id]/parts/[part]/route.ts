// GET /api/v1/data-exports/{id}/parts/{part} (Task 12.6): redirects to a
// fresh 5-minute signed link to that ZIP part of a ready export, saved as
// makerzone-<business>-<date>[-part-n-of-m].zip. Owners only; each download
// is audited.
import { parseParams, route } from "@/lib/http";
import { dataExportPartParamsSchema } from "@/modules/privacy";
import { dataExportPartLink } from "@/modules/privacy/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request, context: RouteContext<"/api/v1/data-exports/[id]/parts/[part]">) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, {
      module: "business_admin",
      permission: "business_admin.settings.view",
      allowInactiveSubscription: true,
    });
    const { id, part } = await parseParams(context.params, dataExportPartParamsSchema);
    const url = await dataExportPartLink(ctx.client, ctx.tenant, id, part);
    return new Response(null, {
      status: 302,
      headers: {
        location: url,
        "cache-control": "private, no-store",
        "referrer-policy": "no-referrer",
      },
    });
  },
  { name: "/api/v1/data-exports/[id]/parts/[part]" },
);
