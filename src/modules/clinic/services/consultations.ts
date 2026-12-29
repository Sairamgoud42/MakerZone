/**
 * Consultation types (Task 11.4). Read through RLS (core.service.view);
 * written only by set_consultation_type, which checks core.service.update with
 * all branches and the Clinic module, and audits.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import type { ConsultationKind, ConsultationType } from "../consultations";

type Client = SupabaseClient<Database>;

const ERRORS: DatabaseErrorOptions = {
  codes: {
    "22023": (e) =>
      new AppError("VALIDATION_FAILED", {
        message: /Clinic Management/.test(e.message)
          ? "This needs the Clinic Management module."
          : "Choose new, follow_up or procedure.",
        cause: e,
      }),
    P0002: (e) => new AppError("NOT_FOUND", { message: "Service not found.", cause: e }),
    "42501": (e) =>
      new AppError("FORBIDDEN", {
        message: /all branches/.test(e.message)
          ? "Only people who manage every branch can change consultation types."
          : undefined,
        cause: e,
      }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
  },
};

/** The services that are consultations. */
export async function listConsultationTypes(
  client: Client,
  tenantId: string,
): Promise<ConsultationType[]> {
  // Removed services keep their row; the inner join on what the caller sees drops them.
  const { data, error } = await client
    .from("consultation_types")
    .select("service_id, kind, services!inner(name)")
    .eq("tenant_id", tenantId);
  if (error) throw toAppErrorFromDatabase(error, ERRORS);
  return (data ?? []).map((r) => ({
    serviceId: r.service_id,
    kind: r.kind as ConsultationKind,
  }));
}

/** null: the service is not a consultation. */
export async function setConsultationType(
  client: Client,
  tenantId: string,
  serviceId: string,
  kind: ConsultationKind | null,
): Promise<void> {
  const { error } = await client.rpc("set_consultation_type", {
    p_tenant_id: tenantId,
    p_service_id: serviceId,
    // The generated type leaves out that it may be null.
    p_kind: kind as string,
  });
  if (error) throw toAppErrorFromDatabase(error, ERRORS);
}
