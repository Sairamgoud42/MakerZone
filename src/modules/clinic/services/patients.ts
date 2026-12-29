/**
 * Patients (Task 11.4). Read through RLS (clinic.patient.view) and
 * search_patients / patient_visits; written only by register_patient /
 * update_patient / delete_patient, which check clinic.patient.create / update /
 * delete and the Clinic module, and audit which details changed (not what
 * they were).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import {
  toAppErrorFromDatabase,
  violatedConstraint,
  type DatabaseError,
  type DatabaseErrorOptions,
} from "@/lib/supabase/errors";
import type { AppointmentStatus } from "@/modules/appointments";
import type { InvoiceStatus } from "@/modules/core";
import type { Gender } from "@/modules/customers";
import { customerColumns, customerError } from "@/modules/customers/server";
import type { Database, Json } from "@/types/database";

import { CONSULTATION_KINDS } from "../consultations";
import {
  visitsQuerySchema,
  type BloodGroup,
  type ListPatientsQuery,
  type Patient,
  type PatientPage,
  type RegisterPatientInput,
  type UpdatePatientInput,
  type VisitHistory,
  type VisitsQuery,
} from "../patients";

type Client = SupabaseClient<Database>;

/** The database's field names → the form's. */
const FIELDS: Record<string, string> = {
  patient_number: "patientNumber",
  blood_group: "bloodGroup",
  emergency_contact_name: "emergencyContactName",
  emergency_contact_phone: "emergencyContactPhone",
  emergency_contact_relation: "emergencyContactRelation",
  customer_id: "customerId",
};

const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

const ERRORS: DatabaseErrorOptions = {
  fields: {
    clinic_patients_number_key: {
      path: "patientNumber",
      message: "Another patient already has this number.",
    },
    clinic_patients_pkey: {
      path: "customerId",
      message: "This customer is already registered as a patient.",
    },
  },
  codes: {
    // "blood_group: choose…" → the field, and the rest as a sentence.
    "22023": (e) => {
      const [, field, text] = /^(?:([a-z_]+): )?(.*)$/.exec(e.message)!;
      const path = field ? FIELDS[field] : undefined;
      const message = sentence(field && !path ? e.message : text);
      return new AppError("VALIDATION_FAILED", {
        message,
        ...(path ? { details: { issues: [{ path, message }] } } : {}),
        cause: e,
      });
    },
    P0002: (e) =>
      new AppError("NOT_FOUND", {
        message: /^customer/.test(e.message) ? "Customer not found." : "Patient not found.",
        cause: e,
      }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
  },
};

const patientError = (error: DatabaseError) => toAppErrorFromDatabase(error, ERRORS);

/** Errors of create_customer, with its fields under "customer." as they were sent. */
function registrationError(error: DatabaseError): AppError {
  const fromCustomer =
    ["MZ016", "MZ017", "22007", "22008"].includes(error.code) ||
    violatedConstraint(error)?.startsWith("customers_");
  if (!fromCustomer) return patientError(error);
  const mapped = customerError(error);
  const issues = mapped.details?.issues as { path: string; message: string }[] | undefined;
  if (!issues) return mapped;
  return new AppError(mapped.code, {
    message: mapped.message,
    details: {
      ...mapped.details,
      issues: issues.map((i) => ({ ...i, path: `customer.${i.path}` })),
    },
    cause: error,
  });
}

const unexpected = (name: string) =>
  new AppError("INTERNAL", { cause: new Error(`${name} returned an unexpected shape`) });

// ── Reads ──────────────────────────────────────────────────────────────────

const pageSchema = z.object({
  total: z.number(),
  items: z.array(
    z.object({
      customer_id: z.string(),
      patient_number: z.string(),
      full_name: z.string(),
      phone_e164: z.string().nullable(),
      gender: z.string().nullable(),
      dob: z.string().nullable(),
      registered_at: z.string(),
      last_visit_at: z.string().nullable(),
    }),
  ),
});

/** By number, name or phone; newest registration first without a query. */
export async function searchPatients(
  client: Client,
  tenantId: string,
  query: ListPatientsQuery,
): Promise<PatientPage> {
  const { data, error } = await client.rpc("search_patients", {
    p_tenant_id: tenantId,
    p_query: query.q,
    p_limit: query.pageSize,
    p_offset: (query.page - 1) * query.pageSize,
  });
  if (error) throw patientError(error);
  const parsed = pageSchema.safeParse(data);
  if (!parsed.success) throw unexpected("search_patients");
  return {
    items: parsed.data.items.map((p) => ({
      customerId: p.customer_id,
      patientNumber: p.patient_number,
      fullName: p.full_name,
      phone: p.phone_e164,
      gender: p.gender as Gender | null,
      dob: p.dob,
      registeredAt: p.registered_at,
      lastVisitAt: p.last_visit_at,
    })),
    total: parsed.data.total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** null when the customer isn't registered (or is deleted, or not visible). */
export async function findPatient(
  client: Client,
  tenantId: string,
  customerId: string,
): Promise<Patient | null> {
  const { data, error } = await client
    .from("clinic_patients")
    .select(
      "customer_id, patient_number, blood_group, emergency_contact_name, emergency_contact_phone, emergency_contact_relation, created_at, customers!inner(full_name, phone_e164, email, gender, dob)",
    )
    .eq("tenant_id", tenantId)
    .eq("customer_id", customerId)
    .maybeSingle();
  if (error) throw patientError(error);
  if (!data) return null;
  const customer = data.customers;
  return {
    customerId: data.customer_id,
    patientNumber: data.patient_number,
    fullName: customer.full_name,
    phone: customer.phone_e164,
    email: customer.email,
    gender: customer.gender as Gender | null,
    dob: customer.dob,
    bloodGroup: data.blood_group as BloodGroup | null,
    emergencyContactName: data.emergency_contact_name,
    emergencyContactPhone: data.emergency_contact_phone,
    emergencyContactRelation: data.emergency_contact_relation,
    registeredAt: data.created_at,
  };
}

export async function getPatient(
  client: Client,
  tenantId: string,
  customerId: string,
): Promise<Patient> {
  const patient = await findPatient(client, tenantId, customerId);
  if (!patient) throw new AppError("NOT_FOUND", { message: "Patient not found." });
  return patient;
}

const servicesSchema = z.array(
  z
    .object({
      name: z.string(),
      staff_name: z.string().nullable(),
      consultation: z.enum(CONSULTATION_KINDS).nullable(),
    })
    .transform((s) => ({ name: s.name, staffName: s.staff_name, consultation: s.consultation })),
);
const billSchema = z
  .object({
    id: z.string(),
    invoice_number: z.string(),
    status: z.string(),
    grand_total: z.coerce.number(),
    amount_paid: z.coerce.number(),
  })
  .transform((b) => ({
    id: b.id,
    invoiceNumber: b.invoice_number,
    status: b.status as InvoiceStatus,
    grandTotal: b.grand_total,
    amountPaid: b.amount_paid,
  }));
const visitSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("appointment"),
    id: z.string(),
    at: z.string(),
    status: z.string(),
    upcoming: z.boolean(),
    branch_name: z.string(),
    services: servicesSchema,
    bill: billSchema.nullable(),
    sees_bills: z.boolean(),
  }),
  z.object({
    kind: z.literal("bill"),
    id: z.string(),
    at: z.string(),
    branch_name: z.string(),
    services: servicesSchema,
    bill: billSchema,
  }),
]);
const historySchema = z.object({
  items: z.array(visitSchema),
  next: z.object({ at: z.string(), id: z.string() }).nullable(),
});

/** Appointments with their bills, and bills without one, latest first. */
export async function getPatientVisits(
  client: Client,
  tenantId: string,
  customerId: string,
  query: VisitsQuery = {},
): Promise<VisitHistory> {
  const { before, beforeId, limit } = visitsQuerySchema.parse(query);
  const { data, error } = await client.rpc("patient_visits", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
    p_before_at: before,
    p_before_id: beforeId,
    p_limit: limit,
  });
  if (error) throw patientError(error);
  const parsed = historySchema.safeParse(data);
  if (!parsed.success) throw unexpected("patient_visits");
  const { items, next } = parsed.data;
  return {
    data: items.map((v) =>
      v.kind === "bill"
        ? {
            kind: v.kind,
            id: v.id,
            at: v.at,
            branchName: v.branch_name,
            services: v.services,
            bill: v.bill,
          }
        : {
            kind: v.kind,
            id: v.id,
            at: v.at,
            status: v.status as AppointmentStatus,
            upcoming: v.upcoming,
            branchName: v.branch_name,
            services: v.services,
            bill: v.bill,
            seesBills: v.sees_bills,
          },
    ),
    next: next && { before: next.at, beforeId: next.id },
  };
}

// ── Writes ─────────────────────────────────────────────────────────────────

/** Undefined keys are left out (PATCH semantics); null is kept (clears). */
const defined = (map: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(map).filter(([, v]) => v !== undefined));

const toColumns = (input: UpdatePatientInput | RegisterPatientInput) =>
  defined({
    patient_number: input.patientNumber,
    blood_group: input.bloodGroup,
    emergency_contact_name: input.emergencyContactName,
    emergency_contact_phone: input.emergencyContactPhone,
    emergency_contact_relation: input.emergencyContactRelation,
  });

/**
 * Registers a customer, adding them first when they are new: both or neither.
 * Returns the customer's id. 409 with details.duplicate when a new one's phone
 * or email is already a customer's.
 */
export async function registerPatient(
  client: Client,
  tenantId: string,
  input: RegisterPatientInput,
): Promise<string> {
  const { data, error } = await client.rpc("register_patient", {
    p_tenant_id: tenantId,
    p_data: {
      ...toColumns(input),
      ...defined({
        customer_id: input.customerId,
        customer: input.customer && customerColumns(input.customer),
      }),
    } as Json,
  });
  if (error) throw registrationError(error);
  return data;
}

export async function updatePatient(
  client: Client,
  tenantId: string,
  customerId: string,
  input: UpdatePatientInput,
): Promise<void> {
  const { error } = await client.rpc("update_patient", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
    p_changes: toColumns(input) as Json,
  });
  if (error) throw patientError(error);
}

/** Undoes the registration: its details go for good, the customer stays. */
export async function deletePatient(
  client: Client,
  tenantId: string,
  customerId: string,
): Promise<void> {
  const { error } = await client.rpc("delete_patient", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
  });
  if (error) throw patientError(error);
}
