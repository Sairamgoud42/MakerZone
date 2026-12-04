// GET /api/v1/imports/{id}: an import's preview (the first ready rows), its
// problems by row and, once run, its result (core.import_export.view).
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { getImportJob } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/imports/[id]">) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.import_export.view" });
    const { id } = await parseParams(context.params, paramsSchema);
    return getImportJob(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/imports/[id]" },
);
