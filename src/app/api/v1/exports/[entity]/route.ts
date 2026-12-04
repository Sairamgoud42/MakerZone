// GET /api/v1/exports/{customers|services}?format=xlsx|csv: every record, in
// the import template's columns. core.import_export.export and the records'
// view permission (record_export checks and audits it).
import { z } from "zod";

import { downloadResponse, parseParams, parseQuery, route } from "@/lib/http";
import { importEntitySchema, spreadsheetFormatSchema } from "@/modules/core";
import { exportRecords } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ entity: importEntitySchema });
const querySchema = z.object({ format: spreadsheetFormatSchema });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/exports/[entity]">) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.import_export.export" });
    const { entity } = await parseParams(context.params, paramsSchema);
    const { format } = parseQuery(request, querySchema);
    return downloadResponse(await exportRecords(ctx.client, ctx.tenant.id, entity, format));
  },
  { name: "/api/v1/exports/[entity]" },
);
