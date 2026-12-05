/**
 * Staff ↔ services (Task 7.1). Read through RLS (every member of the
 * business); written only by set_staff_services / set_service_staff, which
 * check core.staff.update and the caller's branch scope, and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import type { ServiceStaffInput, StaffServiceLink, StaffServicesInput } from "../staff-services";

type Client = SupabaseClient<Database>;

const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

const ERRORS: DatabaseErrorOptions = {
  codes: {
    "22023": (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message), cause: e }),
    P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message), cause: e }),
    "42501": (e) =>
      new AppError("FORBIDDEN", {
        message: /own branches/.test(e.message)
          ? "You can only change staff who work at your branches."
          : undefined,
        cause: e,
      }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
  },
};
const linkError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

const COLUMNS = "staff_id, service_id, duration_override, price_override";

type Row = Pick<
  Database["public"]["Tables"]["staff_services"]["Row"],
  "staff_id" | "service_id" | "duration_override" | "price_override"
>;

const toLink = (r: Row): StaffServiceLink => ({
  staffId: r.staff_id,
  serviceId: r.service_id,
  durationOverride: r.duration_override,
  priceOverride: r.price_override === null ? null : Number(r.price_override),
});

const blankAsNull = (value: number | null | undefined) => (value === undefined ? null : value);

/** The services a staff member performs. */
export async function listStaffServices(
  client: Client,
  tenantId: string,
  staffId: string,
): Promise<StaffServiceLink[]> {
  const { data, error } = await client
    .from("staff_services")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("staff_id", staffId);
  if (error) throw linkError(error);
  return (data ?? []).map(toLink);
}

/** The staff who perform a service. */
export async function listServiceStaff(
  client: Client,
  tenantId: string,
  serviceId: string,
): Promise<StaffServiceLink[]> {
  const { data, error } = await client
    .from("staff_services")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("service_id", serviceId);
  if (error) throw linkError(error);
  return (data ?? []).map(toLink);
}

/** Replaces the staff member's list (services left out are removed). */
export async function setStaffServices(
  client: Client,
  staffId: string,
  input: StaffServicesInput,
): Promise<void> {
  const { error } = await client.rpc("set_staff_services", {
    p_staff_id: staffId,
    p_services: input.services.map((s) => ({
      service_id: s.serviceId,
      duration_override: blankAsNull(s.durationOverride),
      price_override: blankAsNull(s.priceOverride),
    })) as Json,
  });
  if (error) throw linkError(error);
}

/** Replaces the service's list; rows that don't change need no branch scope. */
export async function setServiceStaff(
  client: Client,
  serviceId: string,
  input: ServiceStaffInput,
): Promise<void> {
  const { error } = await client.rpc("set_service_staff", {
    p_service_id: serviceId,
    p_staff: input.staff.map((s) => ({
      staff_id: s.staffId,
      duration_override: blankAsNull(s.durationOverride),
      price_override: blankAsNull(s.priceOverride),
    })) as Json,
  });
  if (error) throw linkError(error);
}
