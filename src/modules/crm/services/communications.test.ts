import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { communicationsQuerySchema, logContactSchema, messageLabel } from "../communications";
import {
  deleteCustomerContact,
  getCustomerCommunications,
  logCustomerContact,
} from "./communications";

const client = (reply: { data?: unknown; error?: unknown }) => {
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    void fn;
    void args;
    return { data: reply.data ?? null, error: reply.error ?? null };
  });
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

const T = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a01";
const C = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";
const K = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a03";

describe("schemas", () => {
  it("logs how, and optionally made or received, how it went, a note and when", () => {
    expect(
      logContactSchema.parse({ channel: "call", outcome: "no_answer", note: "  Later " }),
    ).toEqual({ channel: "call", outcome: "no_answer", note: "Later" });
    expect(
      logContactSchema.safeParse({
        channel: "whatsapp",
        direction: "inbound",
        contactedAt: "2026-12-28T10:00:00+05:30",
      }).success,
    ).toBe(true);
  });

  it("refuses what the database would", () => {
    const issues = (value: unknown) =>
      logContactSchema.safeParse(value).error?.issues.map((i) => i.message);
    expect(issues({ channel: "fax" })).toEqual(["Choose how you were in touch."]);
    expect(issues({ channel: "sms", outcome: "reached" })).toEqual(["Only a call has an outcome."]);
    expect(issues({ channel: "call", note: "n".repeat(1001) })).toEqual([
      "Use up to 1000 characters.",
    ]);
    expect(issues({ channel: "call", contactedAt: "2999-01-01T00:00:00Z" })).toEqual([
      "It can't be in the future.",
    ]);
    expect(logContactSchema.safeParse({ channel: "call", by: "me" }).success).toBe(false);
  });

  it("pages by time and id together", () => {
    expect(communicationsQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(
      communicationsQuerySchema.safeParse({ before: "2026-12-01T06:00:00Z" }).error?.issues[0]
        .message,
    ).toBe("Give both before and beforeId, as the last page gave them.");
    expect(communicationsQuerySchema.safeParse({ limit: "51" }).success).toBe(false);
  });

  it("names the messages sent to customers", () => {
    expect(messageLabel("appointment.reminder")).toBe("Appointment reminder");
    expect(messageLabel("customer.login_code")).toBe("Sign-in code for My bookings");
    expect(messageLabel("booking.moved_online")).toBe("Booking moved online");
  });
});

describe("services", () => {
  it("reads a page of the history", async () => {
    const { client: c, rpc } = client({
      data: {
        items: [
          {
            kind: "message",
            id: "n-1",
            at: "2026-12-28T04:30:00+00:00",
            channel: "sms",
            event_key: "appointment.reminder",
            status: "delivered",
            to: "+919800000001",
          },
          {
            kind: "contact",
            id: K,
            at: "2026-12-27T09:00:00+00:00",
            channel: "call",
            direction: "outbound",
            outcome: "reached",
            note: "Booked the facial",
            by: "Sita",
            mine: true,
          },
        ],
        next: { at: "2026-12-27T09:00:00+00:00", id: K },
      },
    });
    const page = await getCustomerCommunications(c, T, C, {
      before: "2026-12-29T00:00:00Z",
      beforeId: K,
      limit: 2,
    });
    expect(rpc).toHaveBeenCalledWith("customer_communications", {
      p_tenant_id: T,
      p_customer_id: C,
      p_before_at: "2026-12-29T00:00:00Z",
      p_before_id: K,
      p_limit: 2,
    });
    expect(page.data[0]).toEqual({
      kind: "message",
      id: "n-1",
      at: "2026-12-28T04:30:00+00:00",
      channel: "sms",
      eventKey: "appointment.reminder",
      status: "delivered",
      to: "+919800000001",
    });
    expect(page.data[1]).toMatchObject({ kind: "contact", outcome: "reached", mine: true });
    expect(page.next).toEqual({ before: "2026-12-27T09:00:00+00:00", beforeId: K });
  });

  it("treats an unexpected reply as an internal error", async () => {
    const { client: c } = client({ data: { items: [{ kind: "letter" }], next: null } });
    await expect(getCustomerCommunications(c, T, C)).rejects.toMatchObject({ code: "INTERNAL" });
  });

  it("logs a contact, with when it happened in the database's terms", async () => {
    const { client: c, rpc } = client({ data: K });
    await expect(
      logCustomerContact(c, T, C, {
        channel: "call",
        outcome: "busy",
        contactedAt: "2026-12-28T10:00:00+05:30",
      }),
    ).resolves.toBe(K);
    expect(rpc).toHaveBeenCalledWith("log_customer_contact", {
      p_tenant_id: T,
      p_customer_id: C,
      p_contact: { channel: "call", outcome: "busy", contacted_at: "2026-12-28T10:00:00+05:30" },
    });
  });

  it("turns the database's refusals into readable errors", async () => {
    const { client: c } = client({
      error: { code: "22023", message: "outcome: only for a call" },
    });
    const error = await logCustomerContact(c, T, C, { channel: "sms" }).catch((e: unknown) => e);
    expect(isAppError(error) && error.code).toBe("VALIDATION_FAILED");
    expect((error as Error).message).toBe("Outcome: only for a call.");

    const { client: gone } = client({ error: { code: "P0002", message: "contact not found" } });
    await expect(deleteCustomerContact(gone, T, C, K)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("removes a contact", async () => {
    const { client: c, rpc } = client({});
    await deleteCustomerContact(c, T, C, K);
    expect(rpc).toHaveBeenCalledWith("delete_customer_contact", {
      p_tenant_id: T,
      p_customer_id: C,
      p_contact_id: K,
    });
  });
});
