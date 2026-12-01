// /api/v1/members (FR-BA-06), the active business's members
//   GET  list with name, email, roles and branch scope (business_admin.user.view;
//        ?includeRemoved=true for former members too)
// list_members checks the permission again in the database.
import { parseQuery, route } from "@/lib/http";
import { listMembersQuerySchema } from "@/modules/tenants";
import { getRequestContext, listMembers, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.user.view" });
    const { includeRemoved } = parseQuery(request, listMembersQuerySchema);
    return { data: await listMembers(ctx.client, ctx.tenant.id, { includeRemoved }) };
  },
  { name: "/api/v1/members" },
);
