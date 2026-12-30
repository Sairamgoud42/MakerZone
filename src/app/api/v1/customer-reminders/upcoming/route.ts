// GET /api/v1/customer-reminders/upcoming?days= (FR-CRM-08, Task 11.10), with
// the CRM module: { data }, the birthdays and anniversaries in the next 1–31
// days (7), today first, in the business's time zone, at most 200
// (crm.note.view; the database also asks for core.customer.view)
import { parseQuery, route } from "@/lib/http";
import { upcomingCustomerDatesQuerySchema } from "@/modules/crm";
import { listUpcomingCustomerDates } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const query = parseQuery(request, upcomingCustomerDatesQuerySchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.view" });
    return { data: await listUpcomingCustomerDates(ctx.client, ctx.tenant.id, query.days) };
  },
  { name: "/api/v1/customer-reminders/upcoming" },
);
