/**
 * Staff leave (Task 7.2). Read through RLS: everyone's with
 * core.staff_leave.view, only your own with the own scope. Written only by
 * request_staff_leave / set_staff_leave_status, which check who may request,
 * approve, reject and cancel, and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import type {
  LeaveRequestInput,
  LeaveStatus,
  LeaveStatusInput,
  LeaveType,
  ListLeaveQuery,
  StaffLeave,
} from "../leave";
import { appointmentsError, sentence } from "./errors";

type Client = SupabaseClient<Database>;

const leaveError = (error: Parameters<typeof appointmentsError>[0]) =>
  appointmentsError(error, {
    codes: {
      "23P01": (e) =>
        new AppError("CONFLICT", {
          message: /overlaps/.test(e.message)
            ? sentence(e.message)
            : "This overlaps leave they already have.",
          cause: e,
        }),
    },
  });

const COLUMNS =
  "id, staff_id, start_at, end_at, leave_type, status, note, decision_note, decided_at, created_at";

type Row = Pick<
  Database["public"]["Tables"]["staff_leaves"]["Row"],
  | "id"
  | "staff_id"
  | "start_at"
  | "end_at"
  | "leave_type"
  | "status"
  | "note"
  | "decision_note"
  | "decided_at"
  | "created_at"
>;

const toLeave = (r: Row): StaffLeave => ({
  id: r.id,
  staffId: r.staff_id,
  startAt: r.start_at,
  endAt: r.end_at,
  leaveType: r.leave_type as LeaveType,
  status: r.status as LeaveStatus,
  note: r.note,
  decisionNote: r.decision_note,
  decidedAt: r.decided_at,
  createdAt: r.created_at,
});

/** Leave by start; one person's, or everyone's the caller may see. */
export async function listLeave(
  client: Client,
  tenantId: string,
  query: ListLeaveQuery & { staffId?: string } = {},
): Promise<StaffLeave[]> {
  let request = client.from("staff_leaves").select(COLUMNS).eq("tenant_id", tenantId);
  if (query.staffId) request = request.eq("staff_id", query.staffId);
  if (query.status?.length) request = request.in("status", query.status);
  if (query.from) request = request.gt("end_at", `${query.from}T00:00:00`);
  if (query.to) {
    const next = new Date(`${query.to}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    request = request.lt("start_at", `${next.toISOString().slice(0, 10)}T00:00:00`);
  }
  const { data, error } = await request.order("start_at").limit(500);
  if (error) throw leaveError(error);
  return (data ?? []).map(toLeave);
}

async function getLeave(client: Client, leaveId: string): Promise<StaffLeave> {
  const { data, error } = await client
    .from("staff_leaves")
    .select(COLUMNS)
    .eq("id", leaveId)
    .maybeSingle();
  if (error) throw leaveError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Leave not found." });
  return toLeave(data);
}

/**
 * Records leave. Approved at once when the caller could approve it,
 * otherwise awaiting approval.
 */
export async function requestLeave(
  client: Client,
  staffId: string,
  input: LeaveRequestInput,
): Promise<StaffLeave> {
  const { data: id, error } = await client.rpc("request_staff_leave", {
    p_staff_id: staffId,
    p_leave: {
      start_date: input.startDate,
      end_date: input.endDate ?? null,
      start_time: input.startTime ?? null,
      end_time: input.endTime ?? null,
      leave_type: input.leaveType,
      note: input.note ?? null,
    },
  });
  if (error) throw leaveError(error);
  return getLeave(client, id);
}

/** Approves, rejects or cancels this staff member's leave. */
export async function setLeaveStatus(
  client: Client,
  staffId: string,
  leaveId: string,
  input: LeaveStatusInput,
): Promise<StaffLeave> {
  const current = await getLeave(client, leaveId);
  if (current.staffId !== staffId) throw new AppError("NOT_FOUND", { message: "Leave not found." });
  const { error } = await client.rpc("set_staff_leave_status", {
    p_leave_id: leaveId,
    p_status: input.status,
    p_note: input.note,
  });
  if (error) throw leaveError(error);
  return getLeave(client, leaveId);
}
