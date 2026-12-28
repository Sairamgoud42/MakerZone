// /api/v1/memberships (Task 11.2): sessions or a balance, paid for now and used later.
//   GET   ?includeInactive=true  by name; on sale only unless includeInactive
//         (core.service.view)
//   POST  { kind: "sessions", name, description?, price, validityDays, isActive?,
//           services: [{ serviceId, sessions }], taxRateId?, priceIncludesTax?, sacCode? }
//         { kind: "value", name, description?, price, validityDays, isActive?, credit }
//         (core.service.create, all branches); 201 with the membership.
//         Same name: 409.
import { parseJson, parseQuery, route } from "@/lib/http";
import { listMembershipsQuerySchema, membershipSchema } from "@/modules/salon";
import { createMembership, listMemberships } from "@/modules/salon/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "salon", permission: "core.service.view" });
    const query = parseQuery(request, listMembershipsQuerySchema);
    return { data: await listMemberships(ctx.client, ctx.tenant.id, query) };
  },
  { name: "/api/v1/memberships" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, membershipSchema);
    requireAccess(ctx, { module: "salon", permission: "core.service.create" });
    return Response.json(await createMembership(ctx.client, ctx.tenant.id, input), { status: 201 });
  },
  { name: "/api/v1/memberships" },
);
