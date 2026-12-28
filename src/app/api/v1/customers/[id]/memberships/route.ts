// /api/v1/customers/{id}/memberships (Task 11.2), with the Salon module
//   GET  ?usable=true  the memberships the customer bought, those that can be
//        used first, each with what is left and its last 50 uses. usable: only
//        those that can be used today, without uses (core.customer.view)
import { z } from "zod";

import { parseParams, parseQuery, route } from "@/lib/http";
import { getCustomer } from "@/modules/customers/server";
import { customerMembershipsQuerySchema } from "@/modules/salon";
import { listCustomerMemberships } from "@/modules/salon/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]/memberships">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "salon", permission: "core.customer.view" });
    const query = parseQuery(request, customerMembershipsQuerySchema);
    // Of the active business, not another the caller belongs to.
    await getCustomer(ctx.client, ctx.tenant.id, id);
    return { data: await listCustomerMemberships(ctx.client, id, query) };
  },
  { name: "/api/v1/customers/[id]/memberships" },
);
