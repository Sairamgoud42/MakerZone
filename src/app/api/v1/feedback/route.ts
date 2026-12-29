// /api/v1/feedback (FR-CRM-09, Task 11.7), with the CRM module
//   GET  ?customerId=&rating=&page=&pageSize= { items, total, summary, page,
//        pageSize }: customers' answers latest first (25 a page), of one
//        customer or one rating when given; summary: asked, answered, average
//        and how many of each rating, of every rating (crm.note.view and
//        core.customer.view)
import { parseQuery, route } from "@/lib/http";
import { listFeedbackQuerySchema } from "@/modules/crm";
import { listFeedback } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const query = parseQuery(request, listFeedbackQuerySchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.view" });
    return listFeedback(ctx.client, ctx.tenant.id, query);
  },
  { name: "/api/v1/feedback" },
);
