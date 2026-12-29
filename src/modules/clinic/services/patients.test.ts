import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { getPatientVisits, registerPatient, updatePatient } from "./patients";

const client = (reply: { data?: unknown; error?: unknown }) => {
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    void fn;
    void args;
    return { data: reply.data ?? null, error: reply.error ?? null };
  });
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

const someone = { customer: { fullName: "Meera", marketingConsent: false } };

describe("registerPatient", () => {
  it("sends a new customer's details with the registration", async () => {
    const { client: c, rpc } = client({ data: "c-1" });
    await expect(registerPatient(c, "t-1", { ...someone, bloodGroup: "O+" })).resolves.toBe("c-1");
    expect(rpc).toHaveBeenCalledWith("register_patient", {
      p_tenant_id: "t-1",
      p_data: {
        blood_group: "O+",
        customer: { full_name: "Meera", marketing_consent: false },
      },
    });
  });

  it("names the customer who already has the phone, on the field that was sent", async () => {
    const { client: c } = client({
      error: {
        code: "MZ017",
        message: "a customer with this phone already exists",
        details: '{"field": "phone", "customer_id": "c-9", "name": "Meera I"}',
      },
    });
    await expect(registerPatient(c, "t-1", someone)).rejects.toMatchObject({
      code: "CONFLICT",
      details: {
        duplicate: { id: "c-9", name: "Meera I" },
        issues: [{ path: "customer.phone", message: "Meera I already has this phone number." }],
      },
    });
  });

  it("says when a number is taken", async () => {
    const { client: c } = client({
      error: {
        code: "23505",
        message: 'duplicate key value violates unique constraint "clinic_patients_number_key"',
      },
    });
    await expect(registerPatient(c, "t-1", { customerId: "c-1" })).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Another patient already has this number.",
      details: { issues: [{ path: "patientNumber" }] },
    });
  });
});

it("puts the database's message on its field", async () => {
  const { client: c } = client({
    error: { code: "22023", message: "patient_number: a patient needs a number" },
  });
  await expect(updatePatient(c, "t-1", "c-1", { bloodGroup: null })).rejects.toMatchObject({
    code: "VALIDATION_FAILED",
    details: { issues: [{ path: "patientNumber", message: "A patient needs a number." }] },
  });
});

describe("getPatientVisits", () => {
  it("reads appointments and bills", async () => {
    const bill = {
      id: "i-1",
      invoice_number: "INV/1",
      status: "paid",
      grand_total: 600,
      amount_paid: 600,
    };
    const base = { at: "2026-12-01T05:00:00Z", branch_name: "Main" };
    const services = [{ name: "Consultation", staff_name: "Dr Rao", consultation: "new" }];
    const { client: c } = client({
      data: {
        items: [
          {
            ...base,
            kind: "appointment",
            id: "a-1",
            status: "completed",
            upcoming: false,
            services,
            bill: null,
            sees_bills: true,
          },
          { ...base, kind: "bill", id: "i-1", services: [], bill },
        ],
        next: { at: base.at, id: "i-1" },
      },
    });
    const history = await getPatientVisits(c, "t-1", "c-1");
    expect(history.data[0]).toMatchObject({
      bill: null,
      seesBills: true,
      services: [{ name: "Consultation", staffName: "Dr Rao", consultation: "new" }],
    });
    expect(history.data[1]).toMatchObject({ bill: { invoiceNumber: "INV/1", grandTotal: 600 } });
    expect(history.next).toEqual({ before: base.at, beforeId: "i-1" });
  });

  it("refuses an unexpected shape", async () => {
    const { client: c } = client({ data: { items: [{}], next: null } });
    await expect(getPatientVisits(c, "t-1", "c-1")).rejects.toMatchObject({ code: "INTERNAL" });
  });
});
