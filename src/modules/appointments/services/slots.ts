/**
 * Free start times (Task 7.5), from the engine in the database
 * (available_slots → app_private.find_slots), which needs
 * appointments.appointment.view.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import type { Slot, SlotsQuery } from "../slots";
import { appointmentsError } from "./errors";
import { getBusinessTimeZone } from "./schedule";

type Client = SupabaseClient<Database>;

interface Row {
  start_at: string;
  end_at: string;
  local_start: string;
  staff_id: string;
  resource_id: string | null;
}

/** The branch's time zone: its own, else the business's. */
export async function getBranchTimeZone(
  client: Client,
  tenantId: string,
  branchId: string,
): Promise<string> {
  const { data, error } = await client
    .from("tenant_branches")
    .select("timezone")
    .eq("tenant_id", tenantId)
    .eq("id", branchId)
    .maybeSingle();
  if (error) throw appointmentsError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Branch not found." });
  return data.timezone ?? (await getBusinessTimeZone(client, tenantId));
}

/** Free start times on a local date at the branch, by start. */
export async function findSlots(
  client: Client,
  tenantId: string,
  query: SlotsQuery,
): Promise<Slot[]> {
  const { data, error } = await client.rpc("available_slots", {
    p_tenant_id: tenantId,
    p_branch_id: query.branchId,
    p_service_id: query.serviceId,
    p_date: query.date,
    p_staff_id: query.staffId,
    p_online: query.online,
  });
  if (error) throw appointmentsError(error);
  return ((data ?? []) as unknown as Row[]).map((r) => ({
    startAt: r.start_at,
    endAt: r.end_at,
    localStart: r.local_start,
    staffId: r.staff_id,
    resourceId: r.resource_id,
  }));
}
