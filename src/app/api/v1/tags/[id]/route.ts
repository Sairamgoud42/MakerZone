// /api/v1/tags/{id} (FR-CRM-03, Task 8.1), with the CRM module
//   PATCH   { name }: renames it for every customer with it (crm.note.update);
//           200 with the tag; a name already in use → 409
//   DELETE  takes it off every customer and out of the list (crm.note.delete); 204
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { renameTagSchema } from "@/modules/crm";
import { deleteTag, renameTag } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/tags/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, renameTagSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.update" });
    return renameTag(ctx.client, ctx.tenant.id, id, input);
  },
  { name: "/api/v1/tags/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/tags/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.delete" });
    await deleteTag(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/tags/[id]" },
);
