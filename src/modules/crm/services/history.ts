/**
 * A customer's history (Task 8.1): customer_summary and customer_timeline,
 * which need core.customer.view and read appointments and invoices only in
 * the branches where the caller may see them.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import type { AppointmentStatus } from "@/modules/appointments";
import type { InvoiceStatus } from "@/modules/core";
import type { CustomerSource } from "@/modules/customers";
import type { Database } from "@/types/database";

import type {
  CustomerHistorySummary,
  CustomerTimeline,
  TimelineItem,
  TimelineQuery,
} from "../history";
import { crmError } from "./errors";

type Client = SupabaseClient<Database>;

const unexpected = (what: string, cause: unknown) =>
  new AppError("INTERNAL", { cause: new Error(`${what} returned an unexpected shape`, { cause }) });

const summarySchema = z.object({
  appointments: z
    .object({
      completed: z.number(),
      no_shows: z.number(),
      cancelled: z.number(),
      upcoming: z.number(),
      last_visit_at: z.string().nullable(),
      next_at: z.string().nullable(),
    })
    .nullable(),
  invoices: z
    .object({
      count: z.number(),
      total: z.number(),
      paid: z.number(),
      due: z.number(),
      last_at: z.string().nullable(),
    })
    .nullable(),
});

export async function getCustomerSummary(
  client: Client,
  tenantId: string,
  customerId: string,
): Promise<CustomerHistorySummary> {
  const { data, error } = await client.rpc("customer_summary", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
  });
  if (error) throw crmError(error);
  const parsed = summarySchema.safeParse(data);
  if (!parsed.success) throw unexpected("customer_summary", parsed.error);
  const { appointments: a, invoices: i } = parsed.data;
  return {
    appointments: a && {
      completed: a.completed,
      noShows: a.no_shows,
      cancelled: a.cancelled,
      upcoming: a.upcoming,
      lastVisitAt: a.last_visit_at,
      nextAt: a.next_at,
    },
    invoices: i && { count: i.count, total: i.total, paid: i.paid, due: i.due, lastAt: i.last_at },
  };
}

const itemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("appointment"),
    id: z.string(),
    at: z.string(),
    end_at: z.string(),
    status: z.string(),
    upcoming: z.boolean(),
    branch_name: z.string(),
    services: z.array(z.object({ name: z.string(), staff_name: z.string().nullable() })),
  }),
  z.object({
    kind: z.literal("invoice"),
    id: z.string(),
    at: z.string(),
    invoice_number: z.string(),
    status: z.string(),
    grand_total: z.number(),
    amount_paid: z.number(),
    branch_name: z.string(),
    appointment_id: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("customer_added"),
    id: z.string(),
    at: z.string(),
    source: z.string(),
  }),
]);

const timelineSchema = z.object({
  items: z.array(itemSchema),
  next: z.object({ at: z.string(), id: z.string() }).nullable(),
});

function toItem(item: z.infer<typeof itemSchema>): TimelineItem {
  switch (item.kind) {
    case "appointment":
      return {
        kind: "appointment",
        id: item.id,
        at: item.at,
        endAt: item.end_at,
        status: item.status as AppointmentStatus,
        upcoming: item.upcoming,
        branchName: item.branch_name,
        services: item.services.map((s) => ({ name: s.name, staffName: s.staff_name })),
      };
    case "invoice":
      return {
        kind: "invoice",
        id: item.id,
        at: item.at,
        invoiceNumber: item.invoice_number,
        status: item.status as InvoiceStatus,
        grandTotal: item.grand_total,
        amountPaid: item.amount_paid,
        branchName: item.branch_name,
        appointmentId: item.appointment_id,
      };
    case "customer_added":
      return {
        kind: "customer_added",
        id: item.id,
        at: item.at,
        source: item.source as CustomerSource,
      };
  }
}

/** Latest first, a page at a time; `next` says where the page before starts. */
export async function getCustomerTimeline(
  client: Client,
  tenantId: string,
  customerId: string,
  query: Partial<TimelineQuery> = {},
): Promise<CustomerTimeline> {
  const { data, error } = await client.rpc("customer_timeline", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
    p_before_at: query.before,
    p_before_id: query.beforeId,
    p_limit: query.limit,
  });
  if (error) throw crmError(error);
  const parsed = timelineSchema.safeParse(data);
  if (!parsed.success) throw unexpected("customer_timeline", parsed.error);
  return {
    data: parsed.data.items.map(toItem),
    next: parsed.data.next && { before: parsed.data.next.at, beforeId: parsed.data.next.id },
  };
}
