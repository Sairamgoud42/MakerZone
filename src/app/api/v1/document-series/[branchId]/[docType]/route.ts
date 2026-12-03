// PUT /api/v1/document-series/{branchId}/{docType} (FR-CORE-06)
//   { prefix, includeFy, padding, resetYearly }: how this branch numbers this
//   document type (business_admin.settings.update; all branches). Applies at
//   once: this year's counter continues with the new prefix and digits.
//   409 when another branch uses the prefix (or did this year).
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { parseJson, parseParams, route } from "@/lib/http";
import { documentSeriesSchema, documentTypeSchema } from "@/modules/core";
import { listDocumentNumbering, setDocumentSeries } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ branchId: z.uuid(), docType: documentTypeSchema });

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/document-series/[branchId]/[docType]">) => {
    const ctx = await getRequestContext(request);
    const { branchId, docType } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, documentSeriesSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.update" });
    await setDocumentSeries(ctx.client, ctx.tenant.id, branchId, docType, input);
    const branch = (await listDocumentNumbering(ctx.client, ctx.tenant.id, docType)).find(
      (b) => b.branchId === branchId,
    );
    if (!branch) throw new AppError("NOT_FOUND", { message: "Branch not found." });
    return branch;
  },
  { name: "/api/v1/document-series/[branchId]/[docType]" },
);
