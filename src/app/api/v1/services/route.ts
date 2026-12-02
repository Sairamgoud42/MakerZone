// /api/v1/services (FR-CORE-03), the active business's services catalogue
//   GET   ?branchId=&q=  by name; with branchId only services offered there
//         (core.service.view)
//   POST  create (core.service.create; members with all branches)
// The guard runs first; create_service checks permission and branch scope
// again in the database and audits.
import { parseJson, parseQuery, route } from "@/lib/http";
import { createServiceSchema, listServicesQuerySchema } from "@/modules/core";
import { createService, getService, listServices } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.service.view" });
    const query = parseQuery(request, listServicesQuerySchema);
    return { data: await listServices(ctx.client, ctx.tenant.id, query) };
  },
  { name: "/api/v1/services" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createServiceSchema);
    requireAccess(ctx, { module: "core", permission: "core.service.create" });
    const id = await createService(ctx.client, ctx.tenant.id, input);
    return Response.json(await getService(ctx.client, ctx.tenant.id, id), { status: 201 });
  },
  { name: "/api/v1/services" },
);
