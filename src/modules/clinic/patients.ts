/**
 * Patients (FR-CLN-02, FR-CLN-03, Task 11.4): customers registered with a
 * clinic. Administrative details only: diagnosis, treatment notes and
 * prescriptions never go here (they are for a separate Clinical Records
 * module). Client-safe. The database checks every rule again.
 */
import { z } from "zod";

import type { AppointmentStatus } from "@/modules/appointments";
import type { InvoiceStatus } from "@/modules/core";
import { createCustomerSchema, normalisePhone, type Gender } from "@/modules/customers";

import type { ConsultationKind } from "./consultations";

export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export type BloodGroup = (typeof BLOOD_GROUPS)[number];

/** Known by the customer's id: everyone is registered once. */
export interface Patient {
  customerId: string;
  patientNumber: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  gender: Gender | null;
  dob: string | null;
  bloodGroup: BloodGroup | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContactRelation: string | null;
  registeredAt: string;
}

export interface PatientSummary {
  customerId: string;
  patientNumber: string;
  fullName: string;
  phone: string | null;
  gender: Gender | null;
  dob: string | null;
  registeredAt: string;
  /** Their last completed appointment, in the branches the caller may see. */
  lastVisitAt: string | null;
}

export interface PatientPage {
  items: PatientSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface VisitService {
  name: string;
  staffName: string | null;
  consultation: ConsultationKind | null;
}

export interface VisitBill {
  id: string;
  invoiceNumber: string;
  status: InvoiceStatus;
  grandTotal: number;
  amountPaid: number;
}

/** An appointment with its bill, or a bill made without an appointment. */
export type Visit =
  | {
      kind: "appointment";
      id: string;
      at: string;
      status: AppointmentStatus;
      upcoming: boolean;
      branchName: string;
      services: VisitService[];
      bill: VisitBill | null;
      /** The caller may see this branch's bills, so none here means none was made. */
      seesBills: boolean;
    }
  | {
      kind: "bill";
      id: string;
      at: string;
      branchName: string;
      services: VisitService[];
      bill: VisitBill;
    };

export interface VisitHistory {
  data: Visit[];
  /** Send as before / beforeId for the visits before these. */
  next: { before: string; beforeId: string } | null;
}

// Blank means "not set".
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankToNull, schema.nullable());

const NUMBER = "Use up to 20 letters, digits, /, _ or -.";
const number = z
  .string({ error: "Enter the patient number." })
  .trim()
  .regex(/^[A-Za-z0-9/_-]{1,20}$/, { error: NUMBER });

const details = {
  bloodGroup: optional(z.enum(BLOOD_GROUPS, { error: "Choose a blood group from the list." })),
  emergencyContactName: optional(
    z.string().trim().max(200, { error: "Use up to 200 characters." }),
  ),
  emergencyContactPhone: optional(
    z.string().transform((value, ctx) => {
      const phone = normalisePhone(value);
      if (!phone) {
        ctx.addIssue({ code: "custom", message: "Enter a valid phone number, e.g. 98765 43210." });
        return z.NEVER;
      }
      return phone;
    }),
  ),
  emergencyContactRelation: optional(
    z.string().trim().max(40, { error: "Use up to 40 characters." }),
  ),
};

/**
 * POST /api/v1/patients: someone already a customer (customerId), or a new one
 * (customer). No patientNumber: the next one.
 */
export const registerPatientSchema = z
  .object({
    customerId: z.uuid({ error: "Choose a customer." }).optional(),
    customer: createCustomerSchema.optional(),
    patientNumber: optional(number).optional(),
    bloodGroup: details.bloodGroup.optional(),
    emergencyContactName: details.emergencyContactName.optional(),
    emergencyContactPhone: details.emergencyContactPhone.optional(),
    emergencyContactRelation: details.emergencyContactRelation.optional(),
  })
  .strict()
  .refine((v) => (v.customerId === undefined) !== (v.customer === undefined), {
    path: ["customerId"],
    error: "Choose a customer, or give a new one's details.",
  });
export type RegisterPatientInput = z.infer<typeof registerPatientSchema>;

/** PATCH /api/v1/patients/{id}: any field; null or blank clears an optional one. */
export const updatePatientSchema = z
  .object({
    patientNumber: number.optional(),
    bloodGroup: details.bloodGroup.optional(),
    emergencyContactName: details.emergencyContactName.optional(),
    emergencyContactPhone: details.emergencyContactPhone.optional(),
    emergencyContactRelation: details.emergencyContactRelation.optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  });
export type UpdatePatientInput = z.infer<typeof updatePatientSchema>;

export const PATIENT_PAGE_SIZE = 25;

/** GET /api/v1/patients?q=&page= */
export const listPatientsQuerySchema = z.object({
  q: z.string().trim().max(100, { error: "Search with up to 100 characters." }).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(PATIENT_PAGE_SIZE),
});
export type ListPatientsQuery = z.infer<typeof listPatientsQuerySchema>;

/** GET /api/v1/patients/{id}/visits */
export const visitsQuerySchema = z
  .object({
    before: z.iso.datetime({ offset: true, error: "Use a date and time." }).optional(),
    beforeId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .refine((v) => (v.before === undefined) === (v.beforeId === undefined), {
    path: ["beforeId"],
    error: "Send before and beforeId together.",
  });
export type VisitsQuery = z.input<typeof visitsQuerySchema>;

/** Whole years on a day (YYYY-MM-DD); babies: "5 months". null without a date of birth. */
export function describeAge(dob: string | null, today: string): string | null {
  if (!dob || dob > today) return null;
  const [y, m, d] = dob.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  const months = (ty - y) * 12 + (tm - m) - (td < d ? 1 : 0);
  const [n, unit] = months < 24 ? [months, "month"] : [Math.floor(months / 12), "year"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}
