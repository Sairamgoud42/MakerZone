// /api/v1/customers/{id}/communications (FR-CRM-06, Task 11.6), with the CRM module
//   GET   ?before=&beforeId=&limit= { data, next }: the messages sent to the
//         customer (email, SMS, WhatsApp; never their text) and the calls and
//         other contacts the team logged, latest first, `limit` (1–50, 20) at
//         a time. Pass `next` back as before / beforeId for the page before;
//         null at the start (crm.note.view)
//   POST  { channel, direction?, outcome?, note?, contactedAt? }: logs a call
//         or other contact (crm.note.create); 201 with its id
import { z } from "zod";

import { parseJson, parseParams, parseQuery, route } from "@/lib/http";
import { communicationsQuerySchema, logContactSchema } from "@/modules/crm";
import { getCustomerCommunications, logCustomerContact } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]/communications">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const query = parseQuery(request, communicationsQuerySchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.view" });
    return getCustomerCommunications(ctx.client, ctx.tenant.id, id, query);
  },
  { name: "/api/v1/customers/[id]/communications" },
);

export const POST = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]/communications">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, logContactSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.create" });
    const contactId = await logCustomerContact(ctx.client, ctx.tenant.id, id, input);
    return Response.json({ id: contactId }, { status: 201 });
  },
  { name: "/api/v1/customers/[id]/communications" },
);
