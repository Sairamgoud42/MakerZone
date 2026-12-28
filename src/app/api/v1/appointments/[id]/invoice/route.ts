// /api/v1/appointments/{id}/invoice (FR-APT-17, Task 7.9)
//   GET   { data: its invoice (the one not cancelled) or null }
//         (core.invoice.view in its branch)
//   POST  { version, discount?, discountApprovalCode?, notes?, useMemberships? }
//         (useMemberships: services the customer has membership sessions of are
//         billed as those, at 0) bills it in one step: an invoice of its services at the prices booked, to its
//         customer, and the appointment completed → 201 { invoice, appointment }.
//         Billed already → 200, with that invoice. 409 CONFLICT when it's
//         cancelled or a no-show, before its day, or the version is stale.
//         (appointments.appointment.update and core.invoice.create in its branch)
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { invoiceAppointmentSchema } from "@/modules/appointments";
import {
  getAppointment,
  getAppointmentInvoice,
  invoiceAppointment,
} from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/appointments/[id]/invoice">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const appointment = await getAppointment(ctx.client, ctx.tenant.id, id);
    requireAccess(ctx, {
      module: "core",
      permission: "core.invoice.view",
      branchId: appointment.branchId,
    });
    return { data: await getAppointmentInvoice(ctx.client, ctx.tenant.id, id) };
  },
  { name: "/api/v1/appointments/[id]/invoice" },
);

export const POST = route(
  async (request, context: RouteContext<"/api/v1/appointments/[id]/invoice">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, invoiceAppointmentSchema);
    const before = await getAppointment(ctx.client, ctx.tenant.id, id);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.appointment.update",
      branchId: before.branchId,
    });
    requireAccess(ctx, {
      module: "core",
      permission: "core.invoice.create",
      branchId: before.branchId,
    });
    const { created, invoice } = await invoiceAppointment(ctx.client, id, input);
    const appointment = await getAppointment(ctx.client, ctx.tenant.id, id);
    return Response.json({ invoice, appointment }, { status: created ? 201 : 200 });
  },
  { name: "/api/v1/appointments/[id]/invoice" },
);
