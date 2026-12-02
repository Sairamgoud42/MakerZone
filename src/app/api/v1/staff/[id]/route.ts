// /api/v1/staff/{id}, a staff profile of the active business
//   GET    the profile (core.staff.view; scope 'own' sees only their own)
//   PATCH  any field (core.staff.update); isActive deactivates / reactivates
//          (core.staff.delete). Branch-scoped members only for staff of
//          their own branches.
// Staff are never deleted: past appointments and invoices point at them.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updateStaffSchema } from "@/modules/core";
import { getStaff, updateStaff } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/staff/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "core", permission: "core.staff.view" });
    return getStaff(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/staff/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/staff/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateStaffSchema);
    const { isActive, ...fields } = input;
    if (isActive !== undefined) {
      requireAccess(ctx, { module: "core", permission: "core.staff.delete" });
    }
    if (Object.values(fields).some((v) => v !== undefined)) {
      requireAccess(ctx, { module: "core", permission: "core.staff.update" });
    }
    await getStaff(ctx.client, ctx.tenant.id, id); // 404 outside the active business
    await updateStaff(ctx.client, id, input);
    return getStaff(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/staff/[id]" },
);
