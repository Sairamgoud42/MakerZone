import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { getCustomerSummary, getCustomerTimeline } from "./history";
import { createCustomerNote } from "./notes";
import { renameTag } from "./tags";

const client = (rpc: { data?: unknown; error?: unknown }) => {
  const fn = vi.fn().mockResolvedValue({ data: rpc.data ?? null, error: rpc.error ?? null });
  return { rpc: fn, client: { rpc: fn } as unknown as SupabaseClient<Database> };
};

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

describe("getCustomerSummary", () => {
  it("maps both parts, and leaves out what the caller can't see", async () => {
    const c = client({
      data: {
        appointments: {
          completed: 3,
          no_shows: 1,
          cancelled: 0,
          upcoming: 1,
          last_visit_at: "2026-12-01T05:00:00+00:00",
          next_at: "2026-12-14T04:30:00+00:00",
        },
        invoices: null,
      },
    });
    await expect(getCustomerSummary(c.client, "t-1", "c-1")).resolves.toEqual({
      appointments: {
        completed: 3,
        noShows: 1,
        cancelled: 0,
        upcoming: 1,
        lastVisitAt: "2026-12-01T05:00:00+00:00",
        nextAt: "2026-12-14T04:30:00+00:00",
      },
      invoices: null,
    });
    expect(c.rpc).toHaveBeenCalledWith("customer_summary", {
      p_tenant_id: "t-1",
      p_customer_id: "c-1",
    });
  });

  it("is not found for another business's customer", async () => {
    await rejectsWith(
      getCustomerSummary(
        client({ error: { code: "P0002", message: "customer not found" } }).client,
        "t-1",
        "c-x",
      ),
      (e) => e.code === "NOT_FOUND" && e.message === "Customer not found.",
    );
  });
});

describe("getCustomerTimeline", () => {
  it("maps each kind and the next page's start", async () => {
    const c = client({
      data: {
        items: [
          {
            kind: "appointment",
            id: "a-1",
            at: "2026-12-14T04:30:00+00:00",
            end_at: "2026-12-14T05:30:00+00:00",
            status: "booked",
            upcoming: true,
            branch_name: "Main",
            services: [{ name: "Massage", staff_name: "Asha" }],
          },
          {
            kind: "invoice",
            id: "i-1",
            at: "2026-12-01T06:00:00+00:00",
            invoice_number: "INV/1",
            status: "partially_paid",
            grand_total: 1770,
            amount_paid: 1000,
            branch_name: "Main",
            appointment_id: "a-0",
          },
          { kind: "customer_added", id: "c-1", at: "2026-11-01T06:00:00+00:00", source: "pos" },
        ],
        next: { at: "2026-11-01T06:00:00+00:00", id: "c-1" },
      },
    });
    const timeline = await getCustomerTimeline(c.client, "t-1", "c-1", { limit: 3 });
    expect(timeline).toEqual({
      data: [
        {
          kind: "appointment",
          id: "a-1",
          at: "2026-12-14T04:30:00+00:00",
          endAt: "2026-12-14T05:30:00+00:00",
          status: "booked",
          upcoming: true,
          branchName: "Main",
          services: [{ name: "Massage", staffName: "Asha" }],
        },
        {
          kind: "invoice",
          id: "i-1",
          at: "2026-12-01T06:00:00+00:00",
          invoiceNumber: "INV/1",
          status: "partially_paid",
          grandTotal: 1770,
          amountPaid: 1000,
          branchName: "Main",
          appointmentId: "a-0",
        },
        { kind: "customer_added", id: "c-1", at: "2026-11-01T06:00:00+00:00", source: "pos" },
      ],
      next: { before: "2026-11-01T06:00:00+00:00", beforeId: "c-1" },
    });
    expect(c.rpc).toHaveBeenCalledWith("customer_timeline", {
      p_tenant_id: "t-1",
      p_customer_id: "c-1",
      p_before_at: undefined,
      p_before_id: undefined,
      p_limit: 3,
    });
  });

  it("fails loudly on a shape it doesn't know", async () => {
    await rejectsWith(
      getCustomerTimeline(
        client({ data: { items: [{ kind: "email" }], next: null } }).client,
        "t-1",
        "c-1",
      ),
      (e) => e.code === "INTERNAL",
    );
  });
});

describe("errors", () => {
  it("names a tag that's taken on the name field", async () => {
    await rejectsWith(
      renameTag(
        client({
          error: {
            code: "23505",
            message: 'duplicate key value violates unique constraint "tags_name_key"',
          },
        }).client,
        "t-1",
        "tag-1",
        { name: "VIP" },
      ),
      (e) =>
        e.code === "CONFLICT" &&
        JSON.stringify(e.details?.issues) ===
          JSON.stringify([{ path: "name", message: "There's already a tag with that name." }]),
    );
  });

  it("shows the database's own words as a sentence", async () => {
    await rejectsWith(
      createCustomerNote(
        client({ error: { code: "22023", message: "body: at most 2000 characters" } }).client,
        "t-1",
        "c-1",
        { body: "x", isPinned: false },
      ),
      (e) => e.code === "VALIDATION_FAILED" && e.message === "Body: at most 2000 characters.",
    );
  });
});
