// /api/v1/staff (FR-CORE-02), staff profiles of the active business
//   GET   ?branchId=&includeInactive=true  by name (core.staff.view; the
//         Staff role sees only their own profile)
//   POST  create with branchIds (core.staff.create; branch-scoped members
//         only for their own branches)
// The guard runs first; create_staff checks permission and branch scope again
// in the database and audits.
import { parseJson, parseQuery, route } from "@/lib/http";
import { createStaffSchema, listStaffQuerySchema } from "@/modules/core";
import { createStaff, getStaff, listStaff } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.staff.view" });
    const query = parseQuery(request, listStaffQuerySchema);
    return { data: await listStaff(ctx.client, ctx.tenant.id, query) };
  },
  { name: "/api/v1/staff" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createStaffSchema);
    requireAccess(ctx, { module: "core", permission: "core.staff.create" });
    const id = await createStaff(ctx.client, ctx.tenant.id, input);
    return Response.json(await getStaff(ctx.client, ctx.tenant.id, id), { status: 201 });
  },
  { name: "/api/v1/staff" },
);
