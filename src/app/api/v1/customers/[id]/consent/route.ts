// /api/v1/customers/{id}/consent (Task 12.8, DPDP Act §6)
//   GET  { marketing: { granted, source, since }, events: [{ purpose, granted,
//        source, recordedBy, recordedAt }] }: whether the customer agreed to
//        offers and greetings, and the latest 100 changes to it or to a
//        channel, newest first (core.customer.view); 404 for an unknown customer
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { getCustomerConsentHistory } from "@/modules/privacy/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]/consent">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "core", permission: "core.customer.view" });
    return getCustomerConsentHistory(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/customers/[id]/consent" },
);
