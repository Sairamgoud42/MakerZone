// /api/v1/customers (FR-CORE-01), customers of the active business
//   GET   ?q=&page=&pageSize=&tagId=&groupId= search by name, phone, email or code; best
//         matches first, newest first without q (core.customer.view). With
//         the CRM module and crm.note.view, each has its `tags`, and tagId
//         keeps those with that tag (Task 8.1), groupId those in that group
//         (Task 11.5).
//   POST  create (core.customer.create; plan's customer limit). A live
//         customer with the same phone or email → 409 CONFLICT with
//         details.duplicate { id, name, field }.
// Customers belong to the whole business: any branch scope may add them.
// The guard runs first; create_customer checks permission, limit and
// duplicates again in the database and audits.
import { parseJson, parseQuery, route } from "@/lib/http";
import { createCustomerSchema, listCustomersQuerySchema } from "@/modules/customers";
import { createCustomer, getCustomer, searchCustomers } from "@/modules/customers/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.customer.view" });
    const query = parseQuery(request, listCustomersQuerySchema);
    if (query.tagId || query.groupId)
      requireAccess(ctx, { module: "crm", permission: "crm.note.view" });
    const page = await searchCustomers(ctx.client, ctx.tenant.id, query);
    if (ctx.enabledModules.has("crm")) return page;
    // Tags are the CRM module's: left out without it.
    return { ...page, items: page.items.map((c) => ({ ...c, tags: undefined })) };
  },
  { name: "/api/v1/customers" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createCustomerSchema);
    const { warnings } = requireAccess(ctx, {
      module: "core",
      permission: "core.customer.create",
      quota: { metric: "customers" },
    });
    const id = await createCustomer(ctx.client, ctx.tenant.id, input);
    const customer = await getCustomer(ctx.client, ctx.tenant.id, id);
    return Response.json({ ...customer, warnings }, { status: 201 });
  },
  { name: "/api/v1/customers" },
);
