// GET /api/v1/admin/support/tickets (§8.D, Task 12.1) ?state=active|done|all
// &assigned=me|none&tenantId=&q=&page= { items, total, page, pageSize,
// counts: { active, overdue, unassigned } }: every business's tickets, overdue
// unanswered ones first. q: a subject, a business's name or "#1042". Any
// platform admin with MFA.
import { parseQuery, route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { adminListTicketsQuerySchema } from "@/modules/support";
import { adminListTickets } from "@/modules/support/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return adminListTickets(ctx.client, parseQuery(request, adminListTicketsQuerySchema));
  },
  { name: "/api/v1/admin/support/tickets" },
);
