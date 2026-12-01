// /api/v1/roles (FR-BA-07), the active business's roles
//   GET  roles with permissions and member counts (business_admin.role.view)
// list_roles checks the permission again in the database.
import { route } from "@/lib/http";
import { getRequestContext, listRoles, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.role.view" });
    return { data: await listRoles(ctx.client, ctx.tenant.id) };
  },
  { name: "/api/v1/roles" },
);
