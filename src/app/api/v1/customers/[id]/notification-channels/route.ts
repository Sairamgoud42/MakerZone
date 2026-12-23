// /api/v1/customers/{id}/notification-channels (§8.F, A11, Task 10.2): what
// the customer accepts on each channel. Email and SMS unless they said no;
// WhatsApp only once they agreed.
//   GET    { data: [{ channel, accepted, recordedAt, source }] } for email,
//          sms and whatsapp (core.customer.view)
//   PATCH  { channel, accepted }: records it (who and when); their upcoming
//          reminders follow (core.customer.update); { data } as for GET
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { getCustomer } from "@/modules/customers/server";
import { customerChannelInputSchema } from "@/modules/notifications";
import { getCustomerChannels, setCustomerChannel } from "@/modules/notifications/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]/notification-channels">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "core", permission: "core.customer.view" });
    await getCustomer(ctx.client, ctx.tenant.id, id);
    return { data: await getCustomerChannels(ctx.client, ctx.tenant.id, id) };
  },
  { name: "/api/v1/customers/[id]/notification-channels" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]/notification-channels">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, customerChannelInputSchema);
    requireAccess(ctx, { module: "core", permission: "core.customer.update" });
    return { data: await setCustomerChannel(ctx.client, ctx.tenant.id, id, input) };
  },
  { name: "/api/v1/customers/[id]/notification-channels" },
);
