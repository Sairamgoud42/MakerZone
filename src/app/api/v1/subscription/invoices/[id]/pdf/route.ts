// GET /api/v1/subscription/invoices/{id}/pdf (Task 9.5): a GST tax invoice
// or credit note the platform issued to the business, as a PDF
// (business_admin.subscription.view; 404 otherwise). Shown in the browser;
// ?download=1 saves it. Works while the subscription is inactive too: the
// invoices are needed most then.
import { z } from "zod";

import { parseParams, parseQuery, route } from "@/lib/http";
import { renderSubscriptionInvoicePdf } from "@/modules/subscriptions/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });
const querySchema = z.object({ download: z.stringbool().optional() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/subscription/invoices/[id]/pdf">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const { download } = parseQuery(request, querySchema);
    requireAccess(ctx, {
      module: "business_admin",
      permission: "business_admin.subscription.view",
      allowInactiveSubscription: true,
    });

    const { fileName, pdf } = await renderSubscriptionInvoicePdf(ctx.client, ctx.tenant.id, id);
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
  { name: "/api/v1/subscription/invoices/[id]/pdf" },
);
