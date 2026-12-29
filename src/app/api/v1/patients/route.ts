// /api/v1/patients (FR-CLN-02, Task 11.4), with the Clinic module
//   GET   ?q=&page=&pageSize= by number, name or phone; newest registration
//         first without q (clinic.patient.view)
//   POST  { customerId } for a customer, or { customer: {…POST /customers} } for
//         someone new, plus patientNumber? (else the next one), bloodGroup?,
//         emergencyContactName?, emergencyContactPhone?, emergencyContactRelation?
//         (clinic.patient.create; a new customer also needs
//         core.customer.create and room on the plan); 201 with the patient.
//         Already registered, a number in use, or a new customer's phone or
//         email in use: 409.
// Nothing medical is accepted: unknown fields are refused.
import { parseJson, parseQuery, route } from "@/lib/http";
import { listPatientsQuerySchema, registerPatientSchema } from "@/modules/clinic";
import { getPatient, registerPatient, searchPatients } from "@/modules/clinic/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "clinic", permission: "clinic.patient.view" });
    const query = parseQuery(request, listPatientsQuerySchema);
    return searchPatients(ctx.client, ctx.tenant.id, query);
  },
  { name: "/api/v1/patients" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, registerPatientSchema);
    requireAccess(ctx, { module: "clinic", permission: "clinic.patient.create" });
    if (input.customer) {
      requireAccess(ctx, {
        module: "core",
        permission: "core.customer.create",
        quota: { metric: "customers" },
      });
    }
    const id = await registerPatient(ctx.client, ctx.tenant.id, input);
    return Response.json(await getPatient(ctx.client, ctx.tenant.id, id), { status: 201 });
  },
  { name: "/api/v1/patients" },
);
