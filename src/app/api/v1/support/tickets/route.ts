// /api/v1/support/tickets (§8.D, Task 12.1): asking MakerZone for help
//   GET   ?state=active|done&page= { items, total, page, pageSize }: the
//         caller's tickets (all the business's with support.ticket.update),
//         latest activity first, 25 a page (support.ticket.view)
//   POST  { category, priority?, subject, body } → 201 { id }: opens one
//         (support.ticket.create)
// Whatever the subscription's state: a business whose plan lapsed may need
// help most.
import { parseJson, parseQuery, route } from "@/lib/http";
import { createTicketSchema, listTicketsQuerySchema } from "@/modules/support";
import { createTicket, listTickets } from "@/modules/support/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const query = parseQuery(request, listTicketsQuerySchema);
    requireAccess(ctx, {
      module: "support",
      permission: "support.ticket.view",
      allowInactiveSubscription: true,
    });
    return listTickets(ctx.client, ctx.tenant.id, query);
  },
  { name: "/api/v1/support/tickets" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createTicketSchema);
    requireAccess(ctx, {
      module: "support",
      permission: "support.ticket.create",
      allowInactiveSubscription: true,
    });
    const id = await createTicket(ctx.client, ctx.tenant.id, input);
    return Response.json({ id }, { status: 201 });
  },
  { name: "/api/v1/support/tickets" },
);
