// /api/v1/customers/{id}/timeline (FR-CRM-04, Task 8.1), with the CRM module
//   GET  ?before=&beforeId=&limit= { data, next }: the customer's
//        appointments (at their start), invoices (when issued) and when they
//        were added, latest first, `limit` (1–50, 20) at a time. Pass `next`
//        back as before / beforeId for the page before; null at the start.
//        Appointments and invoices only in the branches where the caller may
//        see them (core.customer.view)
import { z } from "zod";

import { parseParams, parseQuery, route } from "@/lib/http";
import { timelineQuerySchema } from "@/modules/crm";
import { getCustomerTimeline } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]/timeline">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const query = parseQuery(request, timelineQuerySchema);
    requireAccess(ctx, { module: "crm", permission: "core.customer.view" });
    return getCustomerTimeline(ctx.client, ctx.tenant.id, id, query);
  },
  { name: "/api/v1/customers/[id]/timeline" },
);
