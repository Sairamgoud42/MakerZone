// /api/v1/customers/{id}/tags (FR-CRM-03, Task 8.1), with the CRM module
//   GET  { data }: the customer's tags, by name (crm.note.view)
//   PUT  { tags: [name] }: gives the customer exactly these (at most 20);
//        names not in the business's list yet are added to it
//        (crm.note.create); { data } with the tags
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { setCustomerTagsSchema } from "@/modules/crm";
import { listCustomerTags, setCustomerTags } from "@/modules/crm/server";
import { getCustomer } from "@/modules/customers/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]/tags">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.view" });
    await getCustomer(ctx.client, ctx.tenant.id, id);
    return { data: await listCustomerTags(ctx.client, ctx.tenant.id, id) };
  },
  { name: "/api/v1/customers/[id]/tags" },
);

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]/tags">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, setCustomerTagsSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.create" });
    return { data: await setCustomerTags(ctx.client, ctx.tenant.id, id, input) };
  },
  { name: "/api/v1/customers/[id]/tags" },
);
