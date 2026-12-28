/**
 * Appointments (Tasks 7.6–7.10). Read through RLS (appointments.appointment.view
 * in the appointment's branch); booked only by create_appointment, which needs
 * appointments.appointment.create in the branch, checks every service's time
 * with the slot engine's rules and audits appointment.created; moved by
 * reschedule_appointment and changed by set_appointment_status (update), which
 * keeps appointment_status_history; billed by invoice_appointment. Its
 * reminders (email, WhatsApp or SMS) follow every change (database triggers).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import type { InvoiceStatus } from "@/modules/core";
import { invoiceError } from "@/modules/core/server";
import type { Database } from "@/types/database";

import type {
  Appointment,
  AppointmentInvoice,
  AppointmentReminder,
  AppointmentStatusChange,
  AppointmentStatusChangeInput,
  AppointmentSource,
  AppointmentStatus,
  CreateAppointmentInput,
  InvoiceAppointmentInput,
  ListAppointmentsQuery,
  ReminderStatus,
  RescheduleAppointmentInput,
  TargetStatus,
} from "../appointments";
import type { BookingDeposit } from "../deposits";
import { appointmentsError, sentence } from "./errors";

type Client = SupabaseClient<Database>;

/**
 * A time that isn't free, from the functions (MZ022) or the exclusion
 * constraints (23P01); a change from a stale version (MZ023); a status change
 * the appointment's status or time doesn't allow (MZ025); a booking over the
 * plan's appointments per month (MZ016, 402).
 */
const bookingError = (error: Parameters<typeof appointmentsError>[0]) =>
  appointmentsError(error, {
    codes: {
      MZ016: (e) => {
        const limit = Number(/"limit"\s*:\s*(\d+)/.exec(e.details ?? "")?.[1]);
        return new AppError("QUOTA_EXCEEDED", {
          message: Number.isFinite(limit)
            ? `Your plan allows ${limit.toLocaleString("en-IN")} appointments per month. Upgrade to add more.`
            : "Your plan's appointments for this month are used up. Upgrade to add more.",
          details: {
            metric: "appointments_per_month",
            ...(Number.isFinite(limit) ? { limit } : {}),
          },
          cause: e,
        });
      },
      MZ022: (e) => new AppError("SLOT_UNAVAILABLE", { message: sentence(e.message), cause: e }),
      "23P01": (e) => new AppError("SLOT_UNAVAILABLE", { cause: e }),
      MZ023: (e) =>
        new AppError("CONFLICT", {
          message: "Someone else changed this appointment meanwhile. Reload it and try again.",
          cause: e,
        }),
      MZ025: (e) => new AppError("CONFLICT", { message: sentence(e.message), cause: e }),
    },
  });

// The customer comes with it where the caller can see customers (RLS), else
// null; an online booking's deposit (one per appointment) likewise.
const COLUMNS =
  "id, branch_id, customer_id, primary_staff_id, start_at, end_at, status, source, notes, " +
  "booking_policy_id, reschedule_count, cancelled_reason, version, created_at, " +
  "customers(full_name, phone_e164), " +
  "appointment_deposits(id, amount, currency, status, expires_at, paid_at, refund_amount, refund_reason, " +
  "refunded_at), " +
  "appointment_services(id, position, service_id, staff_id, resource_id, start_at, end_at, " +
  "buffer_before_min, buffer_after_min, blocked_start, blocked_end, price, is_active)";

type AppointmentRow = Database["public"]["Tables"]["appointments"]["Row"];
type LineRow = Database["public"]["Tables"]["appointment_services"]["Row"];
type DepositRow = Pick<
  Database["public"]["Tables"]["appointment_deposits"]["Row"],
  | "id"
  | "amount"
  | "currency"
  | "status"
  | "expires_at"
  | "paid_at"
  | "refund_amount"
  | "refund_reason"
  | "refunded_at"
>;
type Row = Omit<
  AppointmentRow,
  "tenant_id" | "idempotency_key" | "created_by" | "updated_at" | "updated_by"
> & {
  customers: { full_name: string; phone_e164: string | null } | null;
  appointment_services: Omit<LineRow, "tenant_id" | "appointment_id" | "created_at">[];
  appointment_deposits?: DepositRow | null;
};

const toDeposit = (d: DepositRow | null | undefined): BookingDeposit | null =>
  d
    ? {
        id: d.id,
        amount: Number(d.amount),
        currency: d.currency,
        status: d.status as BookingDeposit["status"],
        expiresAt: d.expires_at,
        paidAt: d.paid_at,
        refundAmount: d.refund_amount === null ? null : Number(d.refund_amount),
        refundReason: d.refund_reason as BookingDeposit["refundReason"],
        refundedAt: d.refunded_at,
      }
    : null;

function toAppointment(r: Row): Appointment {
  return {
    id: r.id,
    branchId: r.branch_id,
    customerId: r.customer_id,
    customer: r.customers ? { name: r.customers.full_name, phone: r.customers.phone_e164 } : null,
    primaryStaffId: r.primary_staff_id,
    startAt: r.start_at,
    endAt: r.end_at,
    status: r.status as AppointmentStatus,
    source: r.source as AppointmentSource,
    notes: r.notes,
    bookingPolicyId: r.booking_policy_id,
    rescheduleCount: r.reschedule_count,
    cancelledReason: r.cancelled_reason,
    version: r.version,
    createdAt: r.created_at,
    lines: [...r.appointment_services]
      .sort((a, b) => a.position - b.position)
      .map((l) => ({
        id: l.id,
        position: l.position,
        serviceId: l.service_id,
        staffId: l.staff_id,
        resourceId: l.resource_id,
        startAt: l.start_at,
        endAt: l.end_at,
        bufferBeforeMin: l.buffer_before_min,
        bufferAfterMin: l.buffer_after_min,
        blockedStart: l.blocked_start,
        blockedEnd: l.blocked_end,
        price: Number(l.price),
        isActive: l.is_active,
      })),
    deposit: toDeposit(r.appointment_deposits),
  };
}

/** Appointments overlapping [from, to), by start. */
export async function listAppointments(
  client: Client,
  tenantId: string,
  query: ListAppointmentsQuery,
): Promise<Appointment[]> {
  let request = client
    .from("appointments")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .lt("start_at", query.to)
    .gt("end_at", query.from);
  if (query.branchId) request = request.eq("branch_id", query.branchId);
  if (query.customerId) request = request.eq("customer_id", query.customerId);
  if (query.status) request = request.eq("status", query.status);
  const { data, error } = await request
    .order("start_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(2000);
  if (error) throw appointmentsError(error);
  const appointments = (data as unknown as Row[]).map(toAppointment);
  return query.staffId
    ? appointments.filter((a) => a.lines.some((l) => l.staffId === query.staffId))
    : appointments;
}

export async function getAppointment(
  client: Client,
  tenantId: string,
  id: string,
): Promise<Appointment> {
  const { data, error } = await client
    .from("appointments")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw appointmentsError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Appointment not found." });
  return toAppointment(data as unknown as Row);
}

/** Books it; returns its id (the first one's, for a repeated idempotency key). */
export async function createAppointment(
  client: Client,
  tenantId: string,
  input: CreateAppointmentInput,
): Promise<string> {
  const { data, error } = await client.rpc("create_appointment", {
    p_tenant_id: tenantId,
    p_appointment: {
      branch_id: input.branchId,
      customer_id: input.customerId,
      start_at: input.startAt,
      services: input.services.map((s) => ({
        service_id: s.serviceId,
        ...(s.staffId ? { staff_id: s.staffId } : {}),
      })),
      ...(input.notes ? { notes: input.notes } : {}),
      ...(input.idempotencyKey ? { idempotency_key: input.idempotencyKey } : {}),
    },
  });
  if (error) throw bookingError(error);
  return data;
}

/** Moves it (and maybe one service to another staff member); re-checked by the database. */
export async function rescheduleAppointment(
  client: Client,
  id: string,
  input: RescheduleAppointmentInput,
): Promise<void> {
  const { error } = await client.rpc("reschedule_appointment", {
    p_appointment_id: id,
    p_changes: {
      start_at: input.startAt,
      version: input.version,
      ...(input.lineId ? { line_id: input.lineId, staff_id: input.staffId } : {}),
    },
  });
  if (error) throw bookingError(error);
}

/** Moves it to another status; the database checks the change is allowed then. */
export async function setAppointmentStatus(
  client: Client,
  id: string,
  status: TargetStatus,
  input: AppointmentStatusChangeInput,
): Promise<void> {
  const { error } = await client.rpc("set_appointment_status", {
    p_appointment_id: id,
    p_change: {
      status,
      version: input.version,
      ...(input.reason ? { reason: input.reason } : {}),
      ...(input.refundInFull ? { refund_in_full: true } : {}),
    },
  });
  if (error) throw bookingError(error);
}

/**
 * Its own refusals (stale version, cancelled, before its day) as the other
 * appointment changes; the invoice's (a line, the discount and its approval)
 * as POST /api/v1/invoices.
 */
const billingError = (error: Parameters<typeof appointmentsError>[0]) =>
  ["MZ023", "MZ025", "P0002"].includes(error.code ?? "")
    ? bookingError(error)
    : invoiceError(error);

/**
 * Bills it in one step and completes it; its invoice and whether it is new
 * (false: it was billed already, and that invoice comes back).
 */
export async function invoiceAppointment(
  client: Client,
  id: string,
  input: InvoiceAppointmentInput,
): Promise<{ created: boolean; invoice: AppointmentInvoice }> {
  const { data, error } = await client.rpc("invoice_appointment", {
    p_appointment_id: id,
    p_data: {
      version: input.version,
      ...(input.discount ? { discount: input.discount } : {}),
      ...(input.discountApprovalCode ? { discount_approval_code: input.discountApprovalCode } : {}),
      ...(input.notes ? { notes: input.notes } : {}),
      ...(input.useMemberships ? { use_memberships: true } : {}),
    },
  });
  if (error) throw billingError(error);
  const r = data as {
    created: boolean;
    id: string;
    invoice_number: string;
    status: InvoiceStatus;
    grand_total: number | string;
  };
  return {
    created: r.created,
    invoice: {
      id: r.id,
      invoiceNumber: r.invoice_number,
      status: r.status,
      grandTotal: Number(r.grand_total),
    },
  };
}

/** Its invoice (not cancelled) where the caller can see invoices (RLS), else null. */
export async function getAppointmentInvoice(
  client: Client,
  tenantId: string,
  id: string,
): Promise<AppointmentInvoice | null> {
  const { data, error } = await client
    .from("invoices")
    .select("id, invoice_number, status, grand_total")
    .eq("tenant_id", tenantId)
    .eq("source_type", "appointment")
    .eq("source_id", id)
    .neq("status", "cancelled")
    .maybeSingle();
  if (error) throw invoiceError(error);
  return data
    ? {
        id: data.id,
        invoiceNumber: data.invoice_number,
        status: data.status as InvoiceStatus,
        grandTotal: Number(data.grand_total),
      }
    : null;
}

/**
 * Its reminders (email, WhatsApp or SMS), latest first: those scheduled (or
 * sent), then any cancelled when something changed. Queued, moved and
 * cancelled by the database.
 */
export async function listAppointmentReminders(
  client: Client,
  tenantId: string,
  id: string,
): Promise<AppointmentReminder[]> {
  const { data, error } = await client
    .from("appointment_reminders")
    .select("id, channel, hours_before, send_at, status, sent_at")
    .eq("tenant_id", tenantId)
    .eq("appointment_id", id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(20);
  if (error) throw appointmentsError(error);
  return data.map((r) => ({
    id: r.id,
    channel: r.channel as AppointmentReminder["channel"],
    hoursBefore: r.hours_before,
    sendAt: r.send_at,
    status: r.status as ReminderStatus,
    sentAt: r.sent_at,
  }));
}

/** Its history, oldest first: the booking, then each change. */
export async function listAppointmentHistory(
  client: Client,
  tenantId: string,
  id: string,
): Promise<AppointmentStatusChange[]> {
  const { data, error } = await client
    .from("appointment_status_history")
    .select("from_status, to_status, changed_by_name, reason, late, changed_at")
    .eq("tenant_id", tenantId)
    .eq("appointment_id", id)
    .order("changed_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw appointmentsError(error);
  return data.map((r) => ({
    fromStatus: r.from_status as AppointmentStatus | null,
    toStatus: r.to_status as AppointmentStatus,
    changedBy: r.changed_by_name,
    reason: r.reason,
    late: r.late,
    changedAt: r.changed_at,
  }));
}
