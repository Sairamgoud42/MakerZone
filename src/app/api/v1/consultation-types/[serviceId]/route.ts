// /api/v1/consultation-types/{serviceId} (Task 11.4)
//   PUT  { kind: "new" | "follow_up" | "procedure" | null }; null: not a
//        consultation (core.service.update, all branches); 200 with
//        { serviceId, kind }
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { consultationTypeSchema } from "@/modules/clinic";
import { setConsultationType } from "@/modules/clinic/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ serviceId: z.uuid() });

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/consultation-types/[serviceId]">) => {
    const ctx = await getRequestContext(request);
    const { serviceId } = await parseParams(context.params, paramsSchema);
    const { kind } = await parseJson(request, consultationTypeSchema);
    requireAccess(ctx, { module: "clinic", permission: "core.service.update" });
    await setConsultationType(ctx.client, ctx.tenant.id, serviceId, kind);
    return { serviceId, kind };
  },
  { name: "/api/v1/consultation-types/[serviceId]" },
);
