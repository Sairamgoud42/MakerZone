// GET /api/v1/imports/{id}/errors: every problem of an import as CSV (row,
// column, problem), to fix the file and import it again.
import { z } from "zod";

import { downloadResponse, parseParams, route } from "@/lib/http";
import { importProblemsFile } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/imports/[id]/errors">) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.import_export.view" });
    const { id } = await parseParams(context.params, paramsSchema);
    return downloadResponse(await importProblemsFile(ctx.client, ctx.tenant.id, id));
  },
  { name: "/api/v1/imports/[id]/errors" },
);
