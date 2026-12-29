/**
 * Consultation types (FR-CLN-01, Task 11.4): which services of the catalogue
 * are consultations, and of what kind. Duration, fee, tax and doctors are the
 * service's, so a consultation is booked and billed like any other service.
 * Client-safe. set_consultation_type checks every rule again.
 */
import { z } from "zod";

export const CONSULTATION_KINDS = ["new", "follow_up", "procedure"] as const;
export type ConsultationKind = (typeof CONSULTATION_KINDS)[number];
export const CONSULTATION_KIND_LABELS: Record<ConsultationKind, string> = {
  new: "New visit",
  follow_up: "Follow-up",
  procedure: "Procedure",
};

export interface ConsultationType {
  serviceId: string;
  kind: ConsultationKind;
}

/** PUT /api/v1/consultation-types/{serviceId}; null: not a consultation. */
export const consultationTypeSchema = z
  .object({
    kind: z.enum(CONSULTATION_KINDS, { error: "Choose new, follow_up or procedure." }).nullable(),
  })
  .strict();
export type ConsultationTypeInput = z.infer<typeof consultationTypeSchema>;
