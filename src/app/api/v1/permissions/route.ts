// GET /api/v1/permissions (FR-BA-08, Task 11.8): the permission catalogue a
// custom role is made from, in registry order (business_admin.role.view).
//   { data: [{ key, module, moduleName, resource, action, ownScope, held }] }
// ownScope: it can be limited to the member's own records. held: the caller
// holds it, so may give it to a role.
import { route } from "@/lib/http";
import { moduleRegistry, type ModuleKey } from "@/modules/registry";
import { OWN_SCOPE_PERMISSIONS, PERMISSION_CATALOGUE } from "@/modules/tenants";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.role.view" });
    return {
      data: PERMISSION_CATALOGUE.map((key) => {
        const [module, resource, action] = key.split(".") as [ModuleKey, string, string];
        return {
          key,
          module,
          moduleName: moduleRegistry[module].name,
          resource,
          action,
          ownScope: OWN_SCOPE_PERMISSIONS.has(key),
          held: ctx.permissions.has(key),
        };
      }),
    };
  },
  { name: "/api/v1/permissions" },
);
