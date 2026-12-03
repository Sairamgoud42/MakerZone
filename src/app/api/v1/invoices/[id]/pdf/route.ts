// GET /api/v1/invoices/{id}/pdf: the invoice as a PDF (core.invoice.view in
// its branch; 404 otherwise). Shown in the browser; ?download=1 saves it.
import { z } from "zod";

import { parseParams, parseQuery, route } from "@/lib/http";
import { renderInvoicePdf } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });
const querySchema = z.object({ download: z.stringbool().optional() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/invoices/[id]/pdf">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const { download } = parseQuery(request, querySchema);
    requireAccess(ctx, { module: "core", permission: "core.invoice.view" });

    const { fileName, pdf } = await renderInvoicePdf(ctx.client, ctx.tenant.id, id);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        // fileName is ASCII letters, digits, ".", "_" and "-" only.
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${fileName}"`,
        "Content-Length": String(pdf.byteLength),
        // Invoices are private: never kept by shared caches or the browser.
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
  { name: "/api/v1/invoices/[id]/pdf" },
);
