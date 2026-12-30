import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import {
  adminListTicketsQuerySchema,
  adminTicketChangesSchema,
  adminTicketReplySchema,
  createTicketSchema,
  listTicketsQuerySchema,
  ticketChangesSchema,
  ticketRatingSchema,
} from "../tickets";
import {
  adminGetTicket,
  adminListTickets,
  adminReplyToTicket,
  adminUpdateTicket,
  listSupportAgents,
} from "./admin-tickets";
import {
  closeTicket,
  createTicket,
  getTicket,
  listTickets,
  rateTicket,
  replyToTicket,
} from "./tickets";

const client = (reply: { data?: unknown; error?: unknown }) => {
  const rpc = vi.fn(async (fn: string, args?: Record<string, unknown>) => {
    void fn;
    void args;
    return { data: reply.data ?? null, error: reply.error ?? null };
  });
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

const T = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a01";
const K = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";

const SUMMARY = {
  id: K,
  number: 1042,
  category: "billing",
  priority: "normal",
  status: "pending_customer",
  subject: "Invoice shows the wrong GSTIN",
  created_by: "Sam Staff",
  created_at: "2026-12-30T05:00:00+00:00",
  last_activity_at: "2026-12-30T06:00:00+00:00",
  sla_due_at: "2026-12-31T05:00:00+00:00",
  first_response_at: "2026-12-30T06:00:00+00:00",
  overdue: false,
  rating: null,
};
const ADMIN = {
  tenant_id: T,
  business_name: "Glow",
  assigned_to: null,
  assigned_to_name: null,
};
const THREAD = {
  resolved_at: null,
  closed_at: null,
  rating_comment: null,
  rated_at: null,
  messages: [
    {
      id: "m-1",
      author_type: "member",
      author_name: "Sam Staff",
      body: "Our GSTIN changed.",
      is_internal: false,
      created_at: "2026-12-30T05:00:00+00:00",
    },
  ],
  events: [
    {
      event: "created",
      from: null,
      to: "open",
      actor_type: "member",
      created_at: "2026-12-30T05:00:00+00:00",
    },
  ],
  attachments: [
    {
      id: "a-1",
      name: "invoice.pdf",
      mime: "application/pdf",
      size_bytes: 2048,
      author_type: "member",
      author_name: "Sam Staff",
      is_internal: false,
      created_at: "2026-12-30T05:01:00+00:00",
    },
  ],
};

describe("schemas", () => {
  it("opens a ticket with a category, a subject and a message; normal priority unless said", () => {
    expect(
      createTicketSchema.parse({ category: "billing", subject: "  Invoice  ", body: " Hi " }),
    ).toEqual({ category: "billing", priority: "normal", subject: "Invoice", body: "Hi" });
    const issues = (value: unknown) =>
      createTicketSchema.safeParse(value).error?.issues.map((i) => `${i.path}: ${i.message}`);
    expect(issues({ category: "", subject: "Hi", body: "" })).toEqual([
      "category: Choose what it is about.",
      "subject: Use 3 to 200 characters.",
      "body: Write a message.",
    ]);
    expect(issues({ category: "other", subject: "Help", body: "x", priority: "asap" })).toEqual([
      "priority: Choose low, normal, high or urgent.",
    ]);
    expect(
      createTicketSchema.safeParse({
        category: "other",
        subject: "Help",
        body: "x",
        status: "closed",
      }).success,
    ).toBe(false);
  });

  it("lets the business only close a ticket, and rate it 1 to 5", () => {
    expect(ticketChangesSchema.safeParse({ status: "closed" }).success).toBe(true);
    expect(ticketChangesSchema.safeParse({ status: "resolved" }).success).toBe(false);
    expect(ticketRatingSchema.parse({ rating: 5, comment: " Quick " })).toEqual({
      rating: 5,
      comment: "Quick",
    });
    expect(ticketRatingSchema.safeParse({ rating: 0 }).error?.issues[0]?.message).toBe(
      "Choose 1 to 5.",
    );
    expect(ticketRatingSchema.safeParse({ rating: 4.5 }).success).toBe(false);
  });

  it("reads the list filters from the URL", () => {
    expect(listTicketsQuerySchema.parse({})).toEqual({ page: 1 });
    expect(listTicketsQuerySchema.parse({ state: "done", page: "2" })).toEqual({
      state: "done",
      page: 2,
    });
    expect(adminListTicketsQuerySchema.parse({ q: "  " })).toEqual({ state: "active", page: 1 });
    expect(adminListTicketsQuerySchema.safeParse({ assigned: "them" }).success).toBe(false);
  });

  it("takes support's replies and changes", () => {
    expect(adminTicketReplySchema.parse({ body: "On it" })).toEqual({
      body: "On it",
      internal: false,
    });
    expect(adminTicketReplySchema.safeParse({ body: "x", status: "closed" }).success).toBe(false);
    expect(adminTicketChangesSchema.safeParse({}).error?.issues[0]?.message).toBe(
      "Send at least one change.",
    );
    expect(adminTicketChangesSchema.parse({ assignedTo: null })).toEqual({ assignedTo: null });
  });
});

describe("for the business", () => {
  it("lists the tickets a page at a time", async () => {
    const c = client({ data: { items: [SUMMARY], total: 26 } });
    const page = await listTickets(c.client, T, { state: "active", page: 2 });
    expect(c.rpc).toHaveBeenCalledWith("list_support_tickets", {
      p_tenant_id: T,
      p_state: "active",
      p_limit: 25,
      p_offset: 25,
    });
    expect(page).toMatchObject({ total: 26, page: 2, pageSize: 25 });
    expect(page.items[0]).toEqual({
      id: K,
      number: 1042,
      category: "billing",
      priority: "normal",
      status: "pending_customer",
      subject: "Invoice shows the wrong GSTIN",
      createdBy: "Sam Staff",
      createdAt: "2026-12-30T05:00:00+00:00",
      lastActivityAt: "2026-12-30T06:00:00+00:00",
      slaDueAt: "2026-12-31T05:00:00+00:00",
      firstResponseAt: "2026-12-30T06:00:00+00:00",
      overdue: false,
      rating: null,
    });
  });

  it("gets one with its conversation", async () => {
    const c = client({ data: { ...SUMMARY, ...THREAD } });
    const ticket = await getTicket(c.client, T, K);
    expect(c.rpc).toHaveBeenCalledWith("support_ticket", { p_tenant_id: T, p_ticket_id: K });
    expect(ticket.messages).toEqual([
      {
        id: "m-1",
        authorType: "member",
        authorName: "Sam Staff",
        body: "Our GSTIN changed.",
        isInternal: false,
        createdAt: "2026-12-30T05:00:00+00:00",
      },
    ]);
    expect(ticket.events[0]).toMatchObject({ event: "created", actorType: "member" });
    expect(ticket.attachments).toEqual([
      {
        id: "a-1",
        name: "invoice.pdf",
        mime: "application/pdf",
        sizeBytes: 2048,
        authorType: "member",
        authorName: "Sam Staff",
        isInternal: false,
        createdAt: "2026-12-30T05:01:00+00:00",
      },
    ]);
  });

  it("opens, replies, closes and rates", async () => {
    const c = client({ data: K });
    expect(
      await createTicket(c.client, T, {
        category: "billing",
        priority: "high",
        subject: "Invoice",
        body: "Hi",
      }),
    ).toBe(K);
    expect(c.rpc).toHaveBeenLastCalledWith("create_support_ticket", {
      p_tenant_id: T,
      p_ticket: { category: "billing", priority: "high", subject: "Invoice", body: "Hi" },
    });
    await replyToTicket(c.client, T, K, { body: "Thanks" });
    expect(c.rpc).toHaveBeenLastCalledWith("reply_support_ticket", {
      p_tenant_id: T,
      p_ticket_id: K,
      p_body: "Thanks",
    });
    await closeTicket(c.client, T, K);
    expect(c.rpc).toHaveBeenLastCalledWith("close_support_ticket", {
      p_tenant_id: T,
      p_ticket_id: K,
    });
    await rateTicket(c.client, T, K, { rating: 4 });
    expect(c.rpc).toHaveBeenLastCalledWith("rate_support_ticket", {
      p_tenant_id: T,
      p_ticket_id: K,
      p_rating: { rating: 4 },
    });
    await rateTicket(c.client, T, K, { rating: 5, comment: "Quick" });
    expect(c.rpc).toHaveBeenLastCalledWith("rate_support_ticket", {
      p_tenant_id: T,
      p_ticket_id: K,
      p_rating: { rating: 5, comment: "Quick" },
    });
  });

  it("says what the database refused, on the field it names", async () => {
    const bad = client({ error: { code: "22023", message: "subject: use 3 to 200 characters" } });
    await expect(
      createTicket(bad.client, T, { category: "other", priority: "low", subject: "Hi", body: "x" }),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      message: "Use 3 to 200 characters.",
      details: { issues: [{ path: "subject", message: "Use 3 to 200 characters." }] },
    });
    const closed = client({
      error: { code: "MZ031", message: "this ticket is closed; open a new one" },
    });
    await expect(replyToTicket(closed.client, T, K, { body: "Hello?" })).rejects.toMatchObject({
      code: "CONFLICT",
      message: "This ticket is closed; open a new one.",
    });
    const missing = client({ error: { code: "P0002", message: "ticket not found" } });
    await expect(getTicket(missing.client, T, K)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Ticket not found.",
    });
    const other = client({ error: { code: "42501", message: "permission denied" } });
    await expect(listTickets(other.client, T, { page: 1 })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("treats an unexpected shape as our bug", async () => {
    const c = client({ data: { items: [{ id: K }], total: 1 } });
    await expect(listTickets(c.client, T, { page: 1 })).rejects.toMatchObject({
      code: "INTERNAL",
    });
  });
});

describe("for platform support", () => {
  it("lists the queue with its counts", async () => {
    const c = client({
      data: {
        items: [{ ...SUMMARY, ...ADMIN, overdue: true }],
        total: 1,
        counts: { active: 3, overdue: 1, unassigned: 2 },
      },
    });
    const page = await adminListTickets(c.client, {
      state: "active",
      assigned: "none",
      q: "#1042",
      page: 1,
    });
    expect(c.rpc).toHaveBeenCalledWith("admin_list_support_tickets", {
      p_state: "active",
      p_assigned: "none",
      p_tenant_id: undefined,
      p_search: "#1042",
      p_limit: 25,
      p_offset: 0,
    });
    expect(page.counts).toEqual({ active: 3, overdue: 1, unassigned: 2 });
    expect(page.items[0]).toMatchObject({
      tenantId: T,
      businessName: "Glow",
      assignedTo: null,
      overdue: true,
    });
  });

  it("gets a ticket, replies and notes", async () => {
    const detail = client({ data: { ...SUMMARY, ...ADMIN, ...THREAD } });
    expect((await adminGetTicket(detail.client, K)).businessName).toBe("Glow");
    expect(detail.rpc).toHaveBeenCalledWith("admin_support_ticket", { p_ticket_id: K });

    const c = client({ data: "m-2" });
    expect(
      await adminReplyToTicket(c.client, K, { body: "Fixed", internal: false, status: "resolved" }),
    ).toBe("m-2");
    expect(c.rpc).toHaveBeenLastCalledWith("admin_reply_support_ticket", {
      p_ticket_id: K,
      p_body: "Fixed",
      p_internal: false,
      p_status: "resolved",
    });
  });

  it("sends only what changed, assignedTo as assigned_to", async () => {
    const c = client({ data: { ...SUMMARY, ...ADMIN, ...THREAD, priority: "urgent" } });
    const ticket = await adminUpdateTicket(c.client, K, { priority: "urgent", assignedTo: null });
    expect(c.rpc).toHaveBeenCalledWith("admin_update_support_ticket", {
      p_ticket_id: K,
      p_changes: { priority: "urgent", assigned_to: null },
    });
    expect(ticket.priority).toBe("urgent");

    const bad = client({
      error: { code: "22023", message: "assigned_to: choose a platform admin" },
    });
    await expect(adminUpdateTicket(bad.client, K, { assignedTo: T })).rejects.toMatchObject({
      details: { issues: [{ path: "assignedTo", message: "Choose a platform admin." }] },
    });
  });

  it("lists who a ticket can go to", async () => {
    const c = client({ data: [{ user_id: "u-1", name: "Priya", role: "support_admin" }] });
    expect(await listSupportAgents(c.client)).toEqual([
      { userId: "u-1", name: "Priya", role: "support_admin" },
    ]);
  });
});
