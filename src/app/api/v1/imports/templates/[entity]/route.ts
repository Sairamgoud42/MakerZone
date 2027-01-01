// GET /api/v1/imports/templates/{customers|services|opening_stock}?format=xlsx|csv: the
// file to fill in (header, an example row; Excel adds notes on each column).
import { z } from "zod";

import { downloadResponse, parseParams, parseQuery, route } from "@/lib/http";
import { importEntitySchema, spreadsheetFormatSchema } from "@/modules/core";
import { importTemplateFile } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ entity: importEntitySchema });
const querySchema = z.object({ format: spreadsheetFormatSchema });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/imports/templates/[entity]">) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.import_export.view" });
    const { entity } = await parseParams(context.params, paramsSchema);
    const { format } = parseQuery(request, querySchema);
    return downloadResponse(await importTemplateFile(entity, format));
  },
  { name: "/api/v1/imports/templates/[entity]" },
);
