// /api/v1/appointments (FR-APT-10, Task 7.6)
//   GET   ?from=&to=&branchId=&staffId=&customerId=&status=
//         those overlapping [from, to) (instants with their offset, at most
//         62 days), by start, with their services; within the branches the
//         caller may see (appointments.appointment.view)
//   POST  { branchId, customerId, startAt, services: [{ serviceId, staffId? }],
//         notes?, idempotencyKey? } → 201 with the appointment. The database
//         checks each service's time (one after another) with the slot
//         engine's rules and refuses a double booking: 409 SLOT_UNAVAILABLE.
//         The same idempotencyKey returns the first appointment. Counts
//         toward the plan's appointments per month (Task 7.12): 402
//         QUOTA_EXCEEDED over the limit, `warnings` near it.
//         (appointments.appointment.create in the branch)
import { parseJson, parseQuery, route } from "@/lib/http";
import { createAppointmentSchema, listAppointmentsQuerySchema } from "@/modules/appointments";
import { createAppointment, getAppointment, listAppointments } from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const query = parseQuery(request, listAppointmentsQuerySchema);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.appointment.view",
      branchId: query.branchId,
    });
    return { data: await listAppointments(ctx.client, ctx.tenant.id, query) };
  },
  { name: "/api/v1/appointments" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createAppointmentSchema);
    const { warnings } = requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.appointment.create",
      branchId: input.branchId,
      quota: { metric: "appointments_per_month" },
    });
    const id = await createAppointment(ctx.client, ctx.tenant.id, input);
    const appointment = await getAppointment(ctx.client, ctx.tenant.id, id);
    return Response.json({ ...appointment, warnings }, { status: 201 });
  },
  { name: "/api/v1/appointments" },
);
