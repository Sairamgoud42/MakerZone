/**
 * Working hours and breaks (Task 7.2). Read through RLS (every member of the
 * business); written only by set_staff_schedule / create_staff_break /
 * delete_staff_break, which check core.staff.update and the caller's branch
 * scope, and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import type { Database, Json } from "@/types/database";

import {
  WEEKDAY_NUMBER,
  shortTime,
  sortByWeek,
  weekdayOf,
  type OneOffBreak,
  type OneOffBreakInput,
  type Schedule,
  type ScheduleInput,
} from "../schedule";
import { appointmentsError } from "./errors";

type Client = SupabaseClient<Database>;

const scheduleError = (error: Parameters<typeof appointmentsError>[0]) => appointmentsError(error);

/** The business's time zone (tenant settings), for "today". */
export async function getBusinessTimeZone(client: Client, tenantId: string): Promise<string> {
  const { data, error } = await client
    .from("tenant_settings")
    .select("timezone")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw scheduleError(error);
  return data?.timezone ?? "Asia/Kolkata";
}

/** The weekly schedule: shifts and recurring breaks, Monday first. */
export async function getSchedule(
  client: Client,
  tenantId: string,
  staffId: string,
): Promise<Schedule> {
  const [hours, breaks] = await Promise.all([
    client
      .from("staff_availability")
      .select("weekday, branch_id, start_time, end_time")
      .eq("tenant_id", tenantId)
      .eq("staff_id", staffId),
    client
      .from("staff_breaks")
      .select("weekday, start_time, end_time")
      .eq("tenant_id", tenantId)
      .eq("staff_id", staffId)
      .eq("break_type", "recurring"),
  ]);
  if (hours.error) throw scheduleError(hours.error);
  if (breaks.error) throw scheduleError(breaks.error);
  return {
    hours: sortByWeek(
      (hours.data ?? []).map((h) => ({
        weekday: weekdayOf(h.weekday),
        branchId: h.branch_id,
        start: shortTime(h.start_time),
        end: shortTime(h.end_time),
      })),
    ),
    breaks: sortByWeek(
      (breaks.data ?? []).map((b) => ({
        weekday: weekdayOf(b.weekday ?? 0),
        start: shortTime(b.start_time),
        end: shortTime(b.end_time),
      })),
    ),
  };
}

/** Replaces the weekly schedule (shifts and recurring breaks). */
export async function setSchedule(
  client: Client,
  staffId: string,
  input: ScheduleInput,
): Promise<void> {
  const { error } = await client.rpc("set_staff_schedule", {
    p_staff_id: staffId,
    p_hours: input.hours.map((h) => ({
      weekday: WEEKDAY_NUMBER[h.weekday],
      branch_id: h.branchId,
      start_time: h.start,
      end_time: h.end,
    })) as Json,
    p_breaks: input.breaks.map((b) => ({
      weekday: WEEKDAY_NUMBER[b.weekday],
      start_time: b.start,
      end_time: b.end,
    })) as Json,
  });
  if (error) throw scheduleError(error);
}

const BREAK_COLUMNS = "id, staff_id, break_date, start_time, end_time, reason";

type BreakRow = Pick<
  Database["public"]["Tables"]["staff_breaks"]["Row"],
  "id" | "staff_id" | "break_date" | "start_time" | "end_time" | "reason"
>;

const toBreak = (r: BreakRow): OneOffBreak => ({
  id: r.id,
  staffId: r.staff_id,
  date: r.break_date ?? "",
  start: shortTime(r.start_time),
  end: shortTime(r.end_time),
  reason: r.reason,
});

/** One-off breaks from a date (default: all), by date and time. */
export async function listBreaks(
  client: Client,
  tenantId: string,
  staffId: string,
  query: { from?: string } = {},
): Promise<OneOffBreak[]> {
  let request = client
    .from("staff_breaks")
    .select(BREAK_COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("staff_id", staffId)
    .eq("break_type", "one_off");
  if (query.from) request = request.gte("break_date", query.from);
  const { data, error } = await request.order("break_date").order("start_time").limit(500);
  if (error) throw scheduleError(error);
  return (data ?? []).map(toBreak);
}

export async function createBreak(
  client: Client,
  staffId: string,
  input: OneOffBreakInput,
): Promise<OneOffBreak> {
  const { data: id, error } = await client.rpc("create_staff_break", {
    p_staff_id: staffId,
    p_break: {
      break_date: input.date,
      start_time: input.start,
      end_time: input.end,
      reason: input.reason ?? null,
    },
  });
  if (error) throw scheduleError(error);
  const { data, error: readError } = await client
    .from("staff_breaks")
    .select(BREAK_COLUMNS)
    .eq("id", id)
    .single();
  if (readError) throw scheduleError(readError);
  return toBreak(data);
}

/** Removes one of this staff member's one-off breaks. */
export async function deleteBreak(
  client: Client,
  tenantId: string,
  staffId: string,
  breakId: string,
): Promise<void> {
  const { data, error: readError } = await client
    .from("staff_breaks")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("staff_id", staffId)
    .eq("id", breakId)
    .eq("break_type", "one_off")
    .maybeSingle();
  if (readError) throw scheduleError(readError);
  if (!data) throw new AppError("NOT_FOUND", { message: "Break not found." });
  const { error } = await client.rpc("delete_staff_break", { p_break_id: breakId });
  if (error) throw scheduleError(error);
}
