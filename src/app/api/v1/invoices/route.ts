// /api/v1/invoices (FR-CORE-06), invoices of the active business
//   GET   ?branchId=&status=&customerId=&from=&to=&q=&page=&pageSize=
//         newest first, within the branches the caller may see (core.invoice.view)
//   POST  create: lines resolved from the catalogue, GST by the engine,
//         gap-free number, all in one transaction (core.invoice.create in
//         that branch). Send an Idempotency key (idempotencyKey) to make
//         retries safe: the same key returns the first invoice.
import { parseJson, parseQuery, route } from "@/lib/http";
import { createInvoiceSchema, listInvoicesQuerySchema } from "@/modules/core";
import { createInvoice, getInvoice, listInvoices } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.invoice.view" });
    const query = parseQuery(request, listInvoicesQuerySchema);
    return listInvoices(ctx.client, ctx.tenant.id, query);
  },
  { name: "/api/v1/invoices" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createInvoiceSchema);
    requireAccess(ctx, {
      module: "core",
      permission: "core.invoice.create",
      branchId: input.branchId,
    });
    const id = await createInvoice(ctx.client, ctx.tenant.id, input);
    return Response.json(await getInvoice(ctx.client, ctx.tenant.id, id), { status: 201 });
  },
  { name: "/api/v1/invoices" },
);
