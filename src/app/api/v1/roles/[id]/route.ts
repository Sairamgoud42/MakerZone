// /api/v1/roles/{id} (FR-BA-07/08, Task 11.8), a custom role. System roles
// come with MakerZone and can't be changed or deleted (409).
//   PATCH   { name?, description?, permissions? }: changes it; the permissions
//           are replaced (business_admin.role.update); 204
//   DELETE  once nobody holds it and no pending invitation offers it
//           (business_admin.role.delete); 204, else 409
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { roleChangesSchema } from "@/modules/tenants";
import { deleteRole, getRequestContext, requireAccess, updateRole } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/roles/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const changes = await parseJson(request, roleChangesSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.role.update" });
    await updateRole(ctx.client, ctx.tenant.id, id, changes);
  },
  { name: "/api/v1/roles/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/roles/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.role.delete" });
    await deleteRole(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/roles/[id]" },
);
