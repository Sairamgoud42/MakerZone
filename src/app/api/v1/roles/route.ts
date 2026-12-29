// /api/v1/roles (FR-BA-07), the active business's roles
//   GET   roles with permissions and member counts (business_admin.role.view)
//   POST  { name, description?, permissions: [{ key, scope? }] }: a custom role
//         (business_admin.role.create, Task 11.8); 201 with its id. Nobody
//         grants permissions they don't hold (403).
// The functions check the permission again in the database.
import { parseJson, route } from "@/lib/http";
import { roleInputSchema } from "@/modules/tenants";
import { createRole, getRequestContext, listRoles, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.role.view" });
    return { data: await listRoles(ctx.client, ctx.tenant.id) };
  },
  { name: "/api/v1/roles" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, roleInputSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.role.create" });
    const id = await createRole(ctx.client, ctx.tenant.id, input);
    return Response.json({ id }, { status: 201 });
  },
  { name: "/api/v1/roles" },
);
