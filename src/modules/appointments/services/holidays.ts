/**
 * Holidays (Task 7.2). Read through RLS (every member of the business);
 * written only by create_holiday / update_holiday / delete_holiday, which check
 * appointments.booking_policy.manage in the branch (all branches for a
 * business-wide holiday), and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import type { Holiday, HolidayInput, ListHolidaysQuery, UpdateHolidayInput } from "../holidays";
import { shortTime } from "../schedule";
import { appointmentsError } from "./errors";

type Client = SupabaseClient<Database>;

const holidayError = (error: Parameters<typeof appointmentsError>[0]) =>
  appointmentsError(error, {
    fields: {
      holidays_date_key: {
        path: "date",
        message: "There's already a holiday on that date (for the same branches).",
      },
    },
  });

const COLUMNS = "id, branch_id, holiday_date, name, is_full_day, start_time, end_time";

type Row = Pick<
  Database["public"]["Tables"]["holidays"]["Row"],
  "id" | "branch_id" | "holiday_date" | "name" | "is_full_day" | "start_time" | "end_time"
>;

const toHoliday = (r: Row): Holiday => ({
  id: r.id,
  branchId: r.branch_id,
  date: r.holiday_date,
  name: r.name,
  isFullDay: r.is_full_day,
  start: r.start_time === null ? null : shortTime(r.start_time),
  end: r.end_time === null ? null : shortTime(r.end_time),
});

/** By date; with branchId, that branch's days and the business-wide ones. */
export async function listHolidays(
  client: Client,
  tenantId: string,
  query: ListHolidaysQuery = {},
): Promise<Holiday[]> {
  let request = client.from("holidays").select(COLUMNS).eq("tenant_id", tenantId);
  if (query.from) request = request.gte("holiday_date", query.from);
  if (query.to) request = request.lte("holiday_date", query.to);
  if (query.branchId) request = request.or(`branch_id.is.null,branch_id.eq.${query.branchId}`);
  const { data, error } = await request.order("holiday_date").limit(1000);
  if (error) throw holidayError(error);
  return (data ?? []).map(toHoliday);
}

export async function getHoliday(client: Client, tenantId: string, id: string): Promise<Holiday> {
  const { data, error } = await client
    .from("holidays")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw holidayError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Holiday not found." });
  return toHoliday(data);
}

export async function createHoliday(
  client: Client,
  tenantId: string,
  input: HolidayInput,
): Promise<Holiday> {
  const { data: id, error } = await client.rpc("create_holiday", {
    p_tenant_id: tenantId,
    p_holiday: {
      holiday_date: input.date,
      name: input.name,
      branch_id: input.branchId,
      is_full_day: input.isFullDay,
      start_time: input.start,
      end_time: input.end,
    },
  });
  if (error) throw holidayError(error);
  return getHoliday(client, tenantId, id);
}

/** Changes only the fields given. */
export async function updateHoliday(
  client: Client,
  tenantId: string,
  id: string,
  input: UpdateHolidayInput,
): Promise<Holiday> {
  const changes = Object.fromEntries(
    Object.entries({
      holiday_date: input.date,
      name: input.name,
      branch_id: input.branchId,
      is_full_day: input.isFullDay,
      start_time: input.start,
      end_time: input.end,
    }).filter(([, value]) => value !== undefined),
  );
  await getHoliday(client, tenantId, id);
  const { error } = await client.rpc("update_holiday", { p_holiday_id: id, p_changes: changes });
  if (error) throw holidayError(error);
  return getHoliday(client, tenantId, id);
}

export async function deleteHoliday(client: Client, tenantId: string, id: string): Promise<void> {
  await getHoliday(client, tenantId, id);
  const { error } = await client.rpc("delete_holiday", { p_holiday_id: id });
  if (error) throw holidayError(error);
}
