/**
 * Appointments (FR-APT-08 – FR-APT-10, Task 7.6). Client-safe. Booking is
 * done by the database (create_appointment): it checks each service's time
 * with the slot engine's rules, and exclusion constraints refuse a double
 * booking even when two arrive at once. These schemas only check the shape.
 */
import { z } from "zod";

import { billDiscountSchema, type InvoiceStatus } from "@/modules/core";

import type { BookingDeposit } from "./deposits";

export const APPOINTMENT_STATUSES = [
  "booked",
  "confirmed",
  "checked_in",
  "in_progress",
  "completed",
  "cancelled",
  "no_show",
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
export const APPOINTMENT_STATUS_LABEL: Record<AppointmentStatus, string> = {
  booked: "Booked",
  confirmed: "Confirmed",
  checked_in: "Checked in",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
  no_show: "No-show",
};

export const APPOINTMENT_SOURCES = ["staff", "online"] as const;
export type AppointmentSource = (typeof APPOINTMENT_SOURCES)[number];

/** At most this many services in one appointment. */
export const MAX_APPOINTMENT_SERVICES = 10;

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** An instant with its offset: "2027-01-04T10:00:00+05:30" or "…Z". */
const instant = (error: string) => z.iso.datetime({ offset: true, error });

/** POST /api/v1/appointments (staff-side booking). */
export const createAppointmentSchema = z
  .object({
    branchId: z.uuid({ error: "Choose a branch." }),
    customerId: z.uuid({ error: "Choose a customer." }),
    startAt: instant("Give the start as a date and time with its offset."),
    /** One after another: each starts when the one before (and its buffers) is over. */
    services: z
      .array(
        z
          .object({
            serviceId: z.uuid({ error: "Choose a service." }),
            /** Missing: the first one free, by name. */
            staffId: z.preprocess(
              blankToUndefined,
              z.uuid({ error: "Choose a staff member." }).optional(),
            ),
          })
          .strict(),
      )
      .min(1, { error: "Add a service." })
      .max(MAX_APPOINTMENT_SERVICES, {
        error: `At most ${MAX_APPOINTMENT_SERVICES} services in one appointment.`,
      }),
    notes: z.preprocess(
      blankToUndefined,
      z.string().trim().max(1000, { error: "Keep notes to 1000 characters." }).optional(),
    ),
    /** The same key returns the appointment the first request made. */
    idempotencyKey: z.string().trim().min(1).max(100).optional(),
  })
  .strict();
export type CreateAppointmentInput = z.infer<typeof createAppointmentSchema>;

/** The longest span GET /api/v1/appointments covers at once. */
export const MAX_APPOINTMENT_RANGE_DAYS = 62;

/** GET /api/v1/appointments: those overlapping [from, to). */
export const listAppointmentsQuerySchema = z
  .object({
    from: instant("Give from as a date and time with its offset."),
    to: instant("Give to as a date and time with its offset."),
    branchId: z.preprocess(blankToUndefined, z.uuid({ error: "Choose a branch." }).optional()),
    staffId: z.preprocess(blankToUndefined, z.uuid({ error: "Choose a staff member." }).optional()),
    customerId: z.preprocess(blankToUndefined, z.uuid({ error: "Choose a customer." }).optional()),
    status: z.preprocess(
      blankToUndefined,
      z.enum(APPOINTMENT_STATUSES, { error: "Choose a status." }).optional(),
    ),
  })
  .refine((q) => Date.parse(q.to) > Date.parse(q.from), {
    error: "End after the start.",
    path: ["to"],
  })
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= MAX_APPOINTMENT_RANGE_DAYS * 86_400_000, {
    error: `At most ${MAX_APPOINTMENT_RANGE_DAYS} days at a time.`,
    path: ["to"],
  });
export type ListAppointmentsQuery = z.infer<typeof listAppointmentsQuerySchema>;

/**
 * POST /api/v1/appointments/{id}/reschedule: the appointment's new start, the
 * version read (a stale one is refused), and optionally the service dragged
 * to another staff member.
 */
export const rescheduleAppointmentSchema = z
  .object({
    startAt: instant("Give the start as a date and time with its offset."),
    version: z.number({ error: "Send the version you read." }).int().min(1),
    lineId: z.uuid({ error: "Choose a service of this appointment." }).optional(),
    staffId: z.uuid({ error: "Choose a staff member." }).optional(),
  })
  .strict()
  .refine((v) => (v.lineId === undefined) === (v.staffId === undefined), {
    error: "To change who does a service, send both the service and the staff member.",
    path: ["staffId"],
  });
export type RescheduleAppointmentInput = z.infer<typeof rescheduleAppointmentSchema>;

/**
 * Where each status can go (Task 7.8; set_appointment_status decides): on
 * along booked → confirmed → checked in → in progress → completed, steps
 * skippable; cancelled from booked, confirmed or checked in; a no-show from
 * booked or confirmed, and checked in after all if they turn up.
 */
export const STATUS_CHANGES: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  booked: ["confirmed", "checked_in", "in_progress", "completed", "cancelled", "no_show"],
  confirmed: ["checked_in", "in_progress", "completed", "cancelled", "no_show"],
  checked_in: ["in_progress", "completed", "cancelled"],
  in_progress: ["completed"],
  completed: [],
  cancelled: [],
  no_show: ["checked_in"],
};

/** The statuses a change leads to, each with its endpoint: POST /api/v1/appointments/{id}/{action}. */
export const STATUS_ACTIONS = {
  confirmed: "confirm",
  checked_in: "check-in",
  in_progress: "start",
  completed: "complete",
  cancelled: "cancel",
  no_show: "no-show",
} as const satisfies Partial<Record<AppointmentStatus, string>>;
export type StatusAction = (typeof STATUS_ACTIONS)[keyof typeof STATUS_ACTIONS];
export type TargetStatus = keyof typeof STATUS_ACTIONS;

export const STATUS_ACTION_LABEL: Record<TargetStatus, string> = {
  confirmed: "Confirm",
  checked_in: "Check in",
  in_progress: "Start",
  completed: "Complete",
  cancelled: "Cancel appointment",
  no_show: "No-show",
};

/**
 * The body of each status endpoint: the version read, why (kept for a
 * cancellation) and, cancelling or marking a no-show, whether to refund the
 * deposit in full instead of as the booking rules say (core.refund.create).
 */
export const appointmentStatusChangeSchema = z
  .object({
    version: z.number({ error: "Send the version you read." }).int().min(1),
    reason: z.preprocess(
      blankToUndefined,
      z.string().trim().max(500, { error: "Keep the reason to 500 characters." }).optional(),
    ),
    refundInFull: z.boolean({ error: "Use true or false." }).optional(),
  })
  .strict();
export type AppointmentStatusChangeInput = z.infer<typeof appointmentStatusChangeSchema>;

/**
 * POST /api/v1/appointments/{id}/invoice (Task 7.9): bills its services at
 * the prices booked and completes it. The version read; optionally a discount
 * on the whole bill (with an approval code when it's above the business's
 * limit) and notes for the invoice.
 */
export const invoiceAppointmentSchema = z
  .object({
    version: z.number({ error: "Send the version you read." }).int().min(1),
    discount: billDiscountSchema.optional(),
    discountApprovalCode: z.preprocess(blankToUndefined, z.string().trim().max(20).optional()),
    notes: z.preprocess(
      blankToUndefined,
      z.string().trim().max(1000, { error: "Keep notes to 1000 characters." }).optional(),
    ),
    /** Bill the services the customer has membership sessions of as sessions (Task 11.2). */
    useMemberships: z.boolean({ error: "Use true or false." }).optional(),
  })
  .strict();
export type InvoiceAppointmentInput = z.infer<typeof invoiceAppointmentSchema>;

/** An appointment's invoice (the one not cancelled). */
export interface AppointmentInvoice {
  id: string;
  invoiceNumber: string;
  status: InvoiceStatus;
  grandTotal: number;
}

/**
 * scheduled → sent, or failed; cancelled when the appointment, the customer
 * or the channels it went by changed (FR-APT-15).
 */
export const REMINDER_STATUSES = ["scheduled", "sent", "failed", "cancelled"] as const;
export type ReminderStatus = (typeof REMINDER_STATUSES)[number];

/**
 * A reminder to the customer, reminderHours before the start (Task 7.10): by
 * email, and by WhatsApp or SMS (Task 10.2).
 */
export interface AppointmentReminder {
  id: string;
  channel: "email" | "sms" | "whatsapp";
  hoursBefore: number;
  sendAt: string;
  status: ReminderStatus;
  sentAt: string | null;
}

/** One entry of an appointment's history: the booking, then each change. */
export interface AppointmentStatusChange {
  /** Null for the booking. */
  fromStatus: AppointmentStatus | null;
  toStatus: AppointmentStatus;
  /** Who, as named then; null when unknown. */
  changedBy: string | null;
  reason: string | null;
  /** After the booking rules' cut-off (a late cancellation). */
  late: boolean;
  changedAt: string;
}

/** One service of an appointment. */
export interface AppointmentLine {
  id: string;
  position: number;
  serviceId: string;
  staffId: string;
  resourceId: string | null;
  /** The service itself (instants). */
  startAt: string;
  endAt: string;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  /** Kept free around it: start − buffer before to end + buffer after. */
  blockedStart: string;
  blockedEnd: string;
  price: number;
  /** False while the appointment is cancelled or a no-show. */
  isActive: boolean;
}

export interface Appointment {
  id: string;
  branchId: string;
  customerId: string;
  /** Null when the caller can't see customers. */
  customer: { name: string; phone: string | null } | null;
  primaryStaffId: string;
  /** The first service's start to the last one's end. */
  startAt: string;
  endAt: string;
  status: AppointmentStatus;
  source: AppointmentSource;
  notes: string | null;
  /** The booking rules' version it was booked under; null: the built-in rules. */
  bookingPolicyId: string | null;
  rescheduleCount: number;
  cancelledReason: string | null;
  version: number;
  createdAt: string;
  lines: AppointmentLine[];
  /** Booked online with a deposit to pay (Task 10.6); null: none. */
  deposit: BookingDeposit | null;
}

/** The appointment's total price. */
export const appointmentTotal = (appointment: Pick<Appointment, "lines">) =>
  Math.round(appointment.lines.reduce((sum, l) => sum + l.price, 0) * 100) / 100;

/** Minutes from its first start to its last end. */
export const appointmentMinutes = (appointment: Pick<Appointment, "startAt" | "endAt">) =>
  Math.round((Date.parse(appointment.endAt) - Date.parse(appointment.startAt)) / 60_000);
