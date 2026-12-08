// /api/v1/tags (FR-CRM-03, Task 8.1), the business's customer tags, with the CRM module
//   GET  { data }: by name, each with customerCount (crm.note.view). Tags are
//        added by tagging a customer (PUT /api/v1/customers/{id}/tags).
import { route } from "@/lib/http";
import { listTags } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "crm", permission: "crm.note.view" });
    return { data: await listTags(ctx.client, ctx.tenant.id) };
  },
  { name: "/api/v1/tags" },
);
