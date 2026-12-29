// /api/v1/patients/{id}/visits (FR-CLN-03, Task 11.4)
//   GET  ?before=&beforeId=&limit= { data, next }: the patient's appointments
//        with their bills, and bills made without one, latest first. Pass
//        `next` back as before / beforeId for the page before. Appointments and
//        bills only in the branches where the caller may see each
//        (clinic.patient.view)
import { z } from "zod";

import { parseParams, parseQuery, route } from "@/lib/http";
import { visitsQuerySchema } from "@/modules/clinic";
import { getPatientVisits } from "@/modules/clinic/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/patients/[id]/visits">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const query = parseQuery(request, visitsQuerySchema);
    requireAccess(ctx, { module: "clinic", permission: "clinic.patient.view" });
    return getPatientVisits(ctx.client, ctx.tenant.id, id, query);
  },
  { name: "/api/v1/patients/[id]/visits" },
);
