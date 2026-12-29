// /api/v1/consultation-types (FR-CLN-01, Task 11.4), with the Clinic module
//   GET  { data: [{ serviceId, kind }] }: the services that are consultations;
//        kind is new, follow_up or procedure (core.service.view)
import { route } from "@/lib/http";
import { listConsultationTypes } from "@/modules/clinic/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "clinic", permission: "core.service.view" });
    return { data: await listConsultationTypes(ctx.client, ctx.tenant.id) };
  },
  { name: "/api/v1/consultation-types" },
);
