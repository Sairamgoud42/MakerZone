// /api/v1/packages (Task 11.1): services sold together at one price.
//   GET   ?includeInactive=true  by name; on sale only unless includeInactive
//         (core.service.view)
//   POST  { name, description?, price, priceIncludesTax?, isActive?,
//         items: [{ serviceId, qty? }] }: 2 to 20 services in all
//         (core.service.create, all branches); 201 with the package.
//         Same name: 409.
import { parseJson, parseQuery, route } from "@/lib/http";
import { listPackagesQuerySchema, packageSchema } from "@/modules/salon";
import { createPackage, listPackages } from "@/modules/salon/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "salon", permission: "core.service.view" });
    const query = parseQuery(request, listPackagesQuerySchema);
    return { data: await listPackages(ctx.client, ctx.tenant.id, query) };
  },
  { name: "/api/v1/packages" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, packageSchema);
    requireAccess(ctx, { module: "salon", permission: "core.service.create" });
    return Response.json(await createPackage(ctx.client, ctx.tenant.id, input), { status: 201 });
  },
  { name: "/api/v1/packages" },
);
