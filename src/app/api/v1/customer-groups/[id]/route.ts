// /api/v1/customer-groups/{id} (Task 11.5)
//   PATCH   { name } (crm.note.update); 200 with the group
//   DELETE  the customers stay (crm.note.delete); 204
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { customerGroupSchema } from "@/modules/crm";
import { deleteCustomerGroup, renameCustomerGroup } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/customer-groups/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, customerGroupSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.update" });
    return renameCustomerGroup(ctx.client, ctx.tenant.id, id, input);
  },
  { name: "/api/v1/customer-groups/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/customer-groups/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.delete" });
    await deleteCustomerGroup(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/customer-groups/[id]" },
);
