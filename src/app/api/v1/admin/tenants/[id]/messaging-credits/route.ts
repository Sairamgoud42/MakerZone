// /api/v1/admin/tenants/{id}/messaging-credits (Task 10.5).
//   GET   platform admins   { data: { balances: [{ channel, balance, usedThisMonth, updatedAt }],
//                           grants: [{ id, channel, amount, balanceAfter, reason, by, createdAt }] } }
//   POST  Super Admins      { channel: sms | whatsapp, amount (±, not 0), reason } → { data: { balance } }
//                           422 when it would take the balance below 0
// Every grant is audited (messaging_credits.granted).
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { messagingCreditsGrantSchema } from "@/modules/saas";
import { getAdminContext, getMessagingCredits, grantMessagingCredits } from "@/modules/saas/server";

const paramsSchema = z.object({ id: z.uuid() });
type Context = RouteContext<"/api/v1/admin/tenants/[id]/messaging-credits">;
const NAME = "/api/v1/admin/tenants/[id]/messaging-credits";

export const GET = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    return { data: await getMessagingCredits(ctx.client, id) };
  },
  { name: NAME },
);

export const POST = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, messagingCreditsGrantSchema);
    return { data: { balance: await grantMessagingCredits(ctx.client, id, input) } };
  },
  { name: NAME },
);
