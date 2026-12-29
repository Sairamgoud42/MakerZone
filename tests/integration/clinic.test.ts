/**
 * Task 11.4: patients and consultation types through the real API and
 * PostgREST. (The rules are covered by pgTAP 086.)
 *
 *   Mia owns "Care" (Professional: Clinic). Noor owns "Bare" on Starter,
 *   which has no Clinic.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { PUT as putType } from "@/app/api/v1/consultation-types/[serviceId]/route";
import { GET as getTypes } from "@/app/api/v1/consultation-types/route";
import { GET as getInvoice } from "@/app/api/v1/invoices/[id]/route";
import { POST as postInvoice } from "@/app/api/v1/invoices/route";
import {
  DELETE as deletePatient,
  GET as getPatient,
  PATCH as patchPatient,
} from "@/app/api/v1/patients/[id]/route";
import { GET as getVisits } from "@/app/api/v1/patients/[id]/visits/route";
import { GET as getPatients, POST as postPatient } from "@/app/api/v1/patients/route";
import { POST as postService } from "@/app/api/v1/services/route";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  slug,
  userClient,
  type TestUser,
} from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

describe.skipIf(!INTEGRATION)("clinic", () => {
  let mia: TestUser, noor: TestUser;
  let care: string, bare: string, main: string, visit: string, meera: string;

  const provision = async (user: TestUser, name: string, plan: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(`clin-${name.toLowerCase()}`),
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "clinic",
      p_plan_key: plan,
    });
    if (created.error) throw created.error;
    return created.data;
  };
  const as = (user: TestUser, tenantId: string) => ({ token: user.token, tenantId });
  const register = (body: unknown) =>
    call(postPatient, "/api/v1/patients", { ...as(mia, care), method: "POST", body });
  const one = () => ({ ...as(mia, care), params: { id: meera } });

  beforeAll(async () => {
    [mia, noor] = await Promise.all([createUser("mia-clin"), createUser("noor-clin")]);
    [care, bare] = await Promise.all([
      provision(mia, "Care", "professional"),
      provision(noor, "Bare", "starter"),
    ]);
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", care)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;
    const service = await call(postService, "/api/v1/services", {
      ...as(mia, care),
      method: "POST",
      body: { name: "Consultation", durationMin: "20", price: "600" },
    });
    expect(service.status).toBe(201);
    visit = service.json.id as string;
  });

  it("marks a service as a consultation", async () => {
    const put = await call(putType, `/api/v1/consultation-types/${visit}`, {
      ...as(mia, care),
      method: "PUT",
      params: { serviceId: visit },
      body: { kind: "new" },
    });
    expect(put.json).toEqual({ serviceId: visit, kind: "new" });
    const types = await call(getTypes, "/api/v1/consultation-types", as(mia, care));
    expect(types.json).toEqual({ data: [{ serviceId: visit, kind: "new" }] });
  });

  it("registers, finds and changes a patient", async () => {
    const created = await register({
      customer: { fullName: "Meera Iyer", phone: "98123 45678", dob: "1990-05-01" },
      bloodGroup: "O+",
    });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({
      patientNumber: "P-00001",
      fullName: "Meera Iyer",
      phone: "+919812345678",
      bloodGroup: "O+",
    });
    meera = created.json.customerId as string;

    const again = await register({ customer: { fullName: "M", phone: "9812345678" } });
    expect(again.status).toBe(409);
    expect(again.json).toMatchObject({ error: { details: { duplicate: { id: meera } } } });
    expect((await register({ customerId: meera })).status).toBe(409);

    const found = await call(getPatients, "/api/v1/patients?q=p-00001", as(mia, care));
    expect(found.json).toMatchObject({ total: 1, items: [{ customerId: meera }] });
    const patched = await call(patchPatient, `/api/v1/patients/${meera}`, {
      ...one(),
      method: "PATCH",
      body: { bloodGroup: null, emergencyContactName: "Ravi" },
    });
    expect(patched.json).toMatchObject({ bloodGroup: null, emergencyContactName: "Ravi" });
  });

  it("shows the bill among their visits, with their number on it", async () => {
    const bill = await call(postInvoice, "/api/v1/invoices", {
      ...as(mia, care),
      method: "POST",
      body: { branchId: main, customerId: meera, lines: [{ serviceId: visit }] },
    });
    expect(bill.status).toBe(201);
    const id = bill.json.id as string;
    const invoice = await call(getInvoice, `/api/v1/invoices/${id}`, {
      ...as(mia, care),
      params: { id },
    });
    expect(invoice.json).toMatchObject({ patientNumber: "P-00001" });
    const visits = await call(getVisits, `/api/v1/patients/${meera}/visits`, one());
    expect(visits.json).toMatchObject({
      data: [{ kind: "bill", id, services: [{ consultation: "new" }], bill: { grandTotal: 600 } }],
      next: null,
    });
  });

  it("removes the registration, not the customer", async () => {
    const remove = () =>
      call(deletePatient, `/api/v1/patients/${meera}`, { ...one(), method: "DELETE" });
    expect((await remove()).status).toBe(204);
    expect((await call(getPatient, `/api/v1/patients/${meera}`, one())).status).toBe(404);
    const back = await register({ customerId: meera });
    expect(back.json).toMatchObject({ patientNumber: "P-00002", fullName: "Meera Iyer" });
  });

  it("is refused without the Clinic module, and across businesses", async () => {
    const list = (tenantId: string) => call(getPatients, "/api/v1/patients", as(noor, tenantId));
    expect((await list(bare)).status).toBe(403);
    expect((await list(care)).status).toBe(403);
  });
});
