// /api/v1/files/{id} (FR-CORE-10)
//   GET     the file's details (404 unless the caller may see its record)
//   DELETE  remove it (soft; the purpose's upload permission, checked by
//           remove_file); 204
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { getFile, removeFile } from "@/modules/core/server";
import { getRequestContext } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/files/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    return getFile(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/files/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/files/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    await getFile(ctx.client, ctx.tenant.id, id);
    await removeFile(ctx.client, id);
  },
  { name: "/api/v1/files/[id]" },
);
