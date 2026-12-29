// /api/v1/patients/{id} (Task 11.4): id is the customer's
//   GET     (clinic.patient.view)
//   PATCH   patientNumber, bloodGroup or the emergency contact; name, phone and
//           date of birth are the customer's (clinic.patient.update)
//   DELETE  undoes the registration; the customer stays (clinic.patient.delete); 204
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updatePatientSchema } from "@/modules/clinic";
import { deletePatient, getPatient, updatePatient } from "@/modules/clinic/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/patients/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "clinic", permission: "clinic.patient.view" });
    return getPatient(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/patients/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/patients/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updatePatientSchema);
    requireAccess(ctx, { module: "clinic", permission: "clinic.patient.update" });
    await updatePatient(ctx.client, ctx.tenant.id, id, input);
    return getPatient(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/patients/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/patients/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "clinic", permission: "clinic.patient.delete" });
    await deletePatient(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/patients/[id]" },
);
