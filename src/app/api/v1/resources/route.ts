// /api/v1/resources (Task 7.3): rooms, chairs and machines a booking can need.
//   GET   ?branchId=&includeInactive=true  by branch and name; in use only
//         unless includeInactive (appointments.booking_policy.view)
//   POST  { branchId, name, type, isActive?, serviceIds? } (room | chair |
//         machine | other; serviceIds: the services that take it)
//         (appointments.booking_policy.manage in the branch); 201 with the
//         resource. Same name at the branch: 409.
import { parseJson, parseQuery, route } from "@/lib/http";
import { listResourcesQuerySchema, resourceSchema } from "@/modules/appointments";
import { createResource, listResources } from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "appointments", permission: "appointments.booking_policy.view" });
    const query = parseQuery(request, listResourcesQuerySchema);
    return { data: await listResources(ctx.client, ctx.tenant.id, query) };
  },
  { name: "/api/v1/resources" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, resourceSchema);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
      branchId: input.branchId,
    });
    return Response.json(await createResource(ctx.client, ctx.tenant.id, input), { status: 201 });
  },
  { name: "/api/v1/resources" },
);
