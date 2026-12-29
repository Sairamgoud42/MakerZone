// /api/v1/follow-ups (FR-CRM-07, Task 11.5), with the CRM module
//   GET   ?state=open|closed&customerId=&assignedTo=&page=&pageSize=: open ones
//         soonest first, or closed ones last closed first, with `total` and
//         how many are `overdue` (crm.note.view)
//   POST  { customerId, note, dueAt, assignedTo? }; no assignedTo: the caller
//         (crm.note.create); 201 with { id }. They get an in-app reminder at dueAt.
import { parseJson, parseQuery, route } from "@/lib/http";
import { createFollowUpSchema, listFollowUpsQuerySchema } from "@/modules/crm";
import { createFollowUp, listFollowUps } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "crm", permission: "crm.note.view" });
    const query = parseQuery(request, listFollowUpsQuerySchema);
    return listFollowUps(ctx.client, ctx.tenant.id, query);
  },
  { name: "/api/v1/follow-ups" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createFollowUpSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.create" });
    const id = await createFollowUp(ctx.client, ctx.tenant.id, input);
    return Response.json({ id }, { status: 201 });
  },
  { name: "/api/v1/follow-ups" },
);
