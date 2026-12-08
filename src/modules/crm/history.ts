/**
 * A customer's history (Task 8.1, FR-CRM-04): a summary of their visits and
 * spending, and a timeline of appointments, invoices and when they were
 * added, latest first. Client-safe. Each part covers the branches where the
 * caller may see appointments / invoices (customer_summary, customer_timeline).
 */
import { z } from "zod";

import type { AppointmentStatus } from "@/modules/appointments";
import type { InvoiceStatus } from "@/modules/core";
import type { CustomerSource } from "@/modules/customers";

export interface CustomerHistorySummary {
  /** Null when the caller sees no appointments. */
  appointments: {
    completed: number;
    noShows: number;
    cancelled: number;
    /** Booked or confirmed, still ahead. */
    upcoming: number;
    lastVisitAt: string | null;
    nextAt: string | null;
  } | null;
  /** Invoices not cancelled; null when the caller sees no invoices. */
  invoices: {
    count: number;
    total: number;
    paid: number;
    due: number;
    lastAt: string | null;
  } | null;
}

export interface TimelineAppointment {
  kind: "appointment";
  id: string;
  /** Its start. */
  at: string;
  endAt: string;
  status: AppointmentStatus;
  /** Booked or confirmed, and still ahead. */
  upcoming: boolean;
  branchName: string;
  services: { name: string; staffName: string | null }[];
}

export interface TimelineInvoice {
  kind: "invoice";
  id: string;
  /** When it was issued. */
  at: string;
  invoiceNumber: string;
  status: InvoiceStatus;
  grandTotal: number;
  amountPaid: number;
  branchName: string;
  /** The appointment it bills, if any. */
  appointmentId: string | null;
}

export interface TimelineCustomerAdded {
  kind: "customer_added";
  /** The customer's id. */
  id: string;
  at: string;
  source: CustomerSource;
}

export type TimelineItem = TimelineAppointment | TimelineInvoice | TimelineCustomerAdded;

/** Where the next page starts: pass both back as before / beforeId. */
export interface TimelineCursor {
  before: string;
  beforeId: string;
}

export interface CustomerTimeline {
  data: TimelineItem[];
  next: TimelineCursor | null;
}

export const TIMELINE_PAGE_SIZE = 20;

/** GET /api/v1/customers/{id}/timeline. */
export const timelineQuerySchema = z
  .object({
    before: z.iso
      .datetime({ offset: true, error: "Use a date and time with its offset." })
      .optional(),
    beforeId: z.uuid({ error: "Use the id the last page gave." }).optional(),
    limit: z.coerce
      .number({ error: "Use a number." })
      .int({ error: "Use a whole number." })
      .min(1, { error: "Ask for 1 to 50." })
      .max(50, { error: "Ask for 1 to 50." })
      .default(TIMELINE_PAGE_SIZE),
  })
  .refine((q) => (q.before === undefined) === (q.beforeId === undefined), {
    error: "Give both before and beforeId, as the last page gave them.",
    path: ["beforeId"],
  });
export type TimelineQuery = z.infer<typeof timelineQuerySchema>;
