"use server";

// Document numbering from the settings page (FR-CORE-06). Same guard and
// service as PUT /api/v1/document-series/{branchId}/{docType}.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { documentSeriesSchema, documentTypeSchema } from "@/modules/core";
import { setDocumentSeries } from "@/modules/core/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

export async function saveDocumentSeriesAction(
  branchId: string,
  docType: string,
  values: unknown,
): Promise<ActionResult> {
  return runAction("numbering.save", async () => {
    const ctx = await getActionContext();
    const input = documentSeriesSchema.parse(values);
    requireAccess(ctx, {
      module: "business_admin",
      permission: "business_admin.settings.update",
    });
    await setDocumentSeries(
      ctx.client,
      ctx.tenant.id,
      z.uuid().parse(branchId),
      documentTypeSchema.parse(docType),
      input,
    );
    refresh();
    return undefined;
  });
}
