// GET /api/v1/document-series?docType=invoice (FR-CORE-06)
// Each active branch's numbering for a document type, with the current
// financial year and a preview of the next number (nothing is taken).
// Default series are created on the way. business_admin.settings.view.
import { z } from "zod";

import { parseQuery, route } from "@/lib/http";
import { documentTypeSchema } from "@/modules/core";
import { listDocumentNumbering } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const querySchema = z.object({ docType: documentTypeSchema.default("invoice") });

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.view" });
    const { docType } = parseQuery(request, querySchema);
    return { data: await listDocumentNumbering(ctx.client, ctx.tenant.id, docType) };
  },
  { name: "/api/v1/document-series" },
);
