// /api/v1/customer-groups (FR-CRM-05, Task 11.5), with the CRM module
//   GET   { data }: by name, each with customerCount (crm.note.view). Who is in
//         one: GET /api/v1/customers?groupId=
//   POST  { name } (crm.note.create); 201 with the group. A name in use: 409
import { parseJson, route } from "@/lib/http";
import { customerGroupSchema } from "@/modules/crm";
import { createCustomerGroup, listCustomerGroups } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "crm", permission: "crm.note.view" });
    return { data: await listCustomerGroups(ctx.client, ctx.tenant.id) };
  },
  { name: "/api/v1/customer-groups" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, customerGroupSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.create" });
    return Response.json(await createCustomerGroup(ctx.client, ctx.tenant.id, input), {
      status: 201,
    });
  },
  { name: "/api/v1/customer-groups" },
);
