// /api/v1/customers/{id}, a customer of the active business
//   GET     the customer (core.customer.view)
//   PATCH   any field; null or blank clears an optional one
//           (core.customer.update; duplicate phone / email → 409)
//   DELETE  soft delete (core.customer.delete); 204
// A customer of another business, or a deleted one, is 404.
// The guard runs first; the database functions check again and audit.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updateCustomerSchema } from "@/modules/customers";
import { deleteCustomer, getCustomer, updateCustomer } from "@/modules/customers/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "core", permission: "core.customer.view" });
    return getCustomer(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/customers/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateCustomerSchema);
    requireAccess(ctx, { module: "core", permission: "core.customer.update" });
    await getCustomer(ctx.client, ctx.tenant.id, id); // 404 outside the active business
    await updateCustomer(ctx.client, id, input);
    return getCustomer(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/customers/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "core", permission: "core.customer.delete" });
    await getCustomer(ctx.client, ctx.tenant.id, id);
    await deleteCustomer(ctx.client, id);
    return undefined;
  },
  { name: "/api/v1/customers/[id]" },
);
