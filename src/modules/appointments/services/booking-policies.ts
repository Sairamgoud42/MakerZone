/**
 * Booking policies (Task 7.4). Read through RLS (every member of the
 * business); written only by set_booking_policy / clear_booking_policy, which
 * check appointments.booking_policy.manage in the branch (all branches for the
 * business's rules), add a version and audit. A deposit needs a connected
 * Razorpay account (MZ008 → 409). The refund rules (Task 10.7) come with them.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import {
  effectiveBookingPolicy,
  type BookingPolicy,
  type BookingPolicyInput,
} from "../booking-policies";
import { appointmentsError } from "./errors";

type Client = SupabaseClient<Database>;

const COLUMNS =
  "id, branch_id, version, min_advance_min, max_advance_days, cancel_cutoff_hours, reschedule_cutoff_hours, max_reschedules, slot_interval_min, reminder_hours, online_booking, deposit_type, deposit_value, cancel_refund_percent, late_cancel_refund_percent, no_show_refund_percent";

type Row = Pick<
  Database["public"]["Tables"]["booking_policies"]["Row"],
  | "id"
  | "branch_id"
  | "version"
  | "min_advance_min"
  | "max_advance_days"
  | "cancel_cutoff_hours"
  | "reschedule_cutoff_hours"
  | "max_reschedules"
  | "slot_interval_min"
  | "reminder_hours"
  | "online_booking"
  | "deposit_type"
  | "deposit_value"
  | "cancel_refund_percent"
  | "late_cancel_refund_percent"
  | "no_show_refund_percent"
>;

const toPolicy = (r: Row): BookingPolicy => ({
  id: r.id,
  branchId: r.branch_id,
  version: r.version,
  minAdvanceMin: r.min_advance_min,
  maxAdvanceDays: r.max_advance_days,
  cancelCutoffHours: r.cancel_cutoff_hours,
  rescheduleCutoffHours: r.reschedule_cutoff_hours,
  maxReschedules: r.max_reschedules,
  slotIntervalMin: r.slot_interval_min,
  reminderHours: r.reminder_hours,
  onlineBooking: r.online_booking,
  depositType: r.deposit_type as BookingPolicy["depositType"],
  depositValue: Number(r.deposit_value),
  cancelRefundPercent: r.cancel_refund_percent,
  lateCancelRefundPercent: r.late_cancel_refund_percent,
  noShowRefundPercent: r.no_show_refund_percent,
});

/**
 * The rules in force: the business's first (the built-in ones when it has
 * none), then each branch that has its own.
 */
export async function listBookingPolicies(
  client: Client,
  tenantId: string,
): Promise<BookingPolicy[]> {
  const { data, error } = await client
    .from("booking_policies")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .is("superseded_at", null)
    .order("branch_id", { nullsFirst: true })
    .limit(1000);
  if (error) throw appointmentsError(error);
  const policies = (data ?? []).map(toPolicy);
  return [effectiveBookingPolicy(policies, null), ...policies.filter((p) => p.branchId !== null)];
}

/** The rules in force at a branch (null: the business's). */
export async function getBookingPolicy(
  client: Client,
  tenantId: string,
  branchId: string | null,
): Promise<BookingPolicy> {
  return effectiveBookingPolicy(await listBookingPolicies(client, tenantId), branchId);
}

/** Changes the given rules (a new version); the others stay as they are in force. */
export async function setBookingPolicy(
  client: Client,
  tenantId: string,
  branchId: string | null,
  input: BookingPolicyInput,
): Promise<BookingPolicy> {
  const { error } = await client.rpc("set_booking_policy", {
    p_tenant_id: tenantId,
    p_branch_id: branchId ?? undefined,
    p_policy: {
      min_advance_min: input.minAdvanceMin,
      max_advance_days: input.maxAdvanceDays,
      cancel_cutoff_hours: input.cancelCutoffHours,
      reschedule_cutoff_hours: input.rescheduleCutoffHours,
      max_reschedules: input.maxReschedules,
      slot_interval_min: input.slotIntervalMin,
      reminder_hours: input.reminderHours,
      online_booking: input.onlineBooking,
      deposit_type: input.depositType,
      deposit_value: input.depositValue,
      cancel_refund_percent: input.cancelRefundPercent,
      late_cancel_refund_percent: input.lateCancelRefundPercent,
      no_show_refund_percent: input.noShowRefundPercent,
    },
  });
  if (error) {
    throw appointmentsError(error, {
      codes: {
        MZ008: (e) =>
          new AppError("CONFLICT", {
            message: "Deposits need a Razorpay account. Connect one in Settings, Online payments.",
            cause: e,
          }),
      },
    });
  }
  return getBookingPolicy(client, tenantId, branchId);
}

/** The branch follows the business's rules again. */
export async function clearBookingPolicy(
  client: Client,
  tenantId: string,
  branchId: string,
): Promise<void> {
  const { error } = await client.rpc("clear_booking_policy", {
    p_tenant_id: tenantId,
    p_branch_id: branchId,
  });
  if (error) throw appointmentsError(error);
}
