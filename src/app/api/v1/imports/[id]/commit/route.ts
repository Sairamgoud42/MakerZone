// POST /api/v1/imports/{id}/commit: imports the ready rows in one transaction
// with the result (each through create_customer / create_service). Safe to
// repeat: a finished import returns its result.
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { runImportJob } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/imports/[id]/commit">) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.import_export.create" });
    const { id } = await parseParams(context.params, paramsSchema);
    return runImportJob(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/imports/[id]/commit" },
);
