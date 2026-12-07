/**
 * What the calendar shades (Task 7.7): staff working hours at a branch, as
 * wall-clock times. Every member reads them (RLS).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database";

import { appointmentsError } from "./errors";

type Client = SupabaseClient<Database>;

export interface WorkingHours {
  staffId: string;
  /** 0 = Sunday. */
  weekday: number;
  /** "09:00". */
  start: string;
  end: string;
}

export async function listWorkingHours(
  client: Client,
  tenantId: string,
  branchId: string,
): Promise<WorkingHours[]> {
  const { data, error } = await client
    .from("staff_availability")
    .select("staff_id, weekday, start_time, end_time")
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .order("start_time")
    .limit(5000);
  if (error) throw appointmentsError(error);
  return data.map((r) => ({
    staffId: r.staff_id,
    weekday: r.weekday,
    start: r.start_time.slice(0, 5),
    end: r.end_time.slice(0, 5),
  }));
}
