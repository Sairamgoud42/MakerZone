// POST /api/v1/imports/{id}/cancel: drops a checked file that was not run (204).
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { cancelImportJob } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/imports/[id]/cancel">) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.import_export.create" });
    const { id } = await parseParams(context.params, paramsSchema);
    await cancelImportJob(ctx.client, id);
  },
  { name: "/api/v1/imports/[id]/cancel" },
);
