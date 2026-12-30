/**
 * Task 12.1: support tickets through the real routes, from the business to
 * platform support and back. (Every rule in detail: pgTAP 093.)
 *
 *   Gita owns "Glow" and opens a ticket; Omar owns "Plain", whose plan is
 *   read-only, and may still ask for help. Asha is a Support Admin who
 *   passed MFA.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as adminAgents } from "@/app/api/v1/admin/support/agents/route";
import { POST as adminComment } from "@/app/api/v1/admin/support/tickets/[id]/comments/route";
import {
  GET as adminTicket,
  PATCH as adminPatch,
} from "@/app/api/v1/admin/support/tickets/[id]/route";
import { GET as adminTickets } from "@/app/api/v1/admin/support/tickets/route";
import { POST as comment } from "@/app/api/v1/support/tickets/[id]/comments/route";
import { PUT as rate } from "@/app/api/v1/support/tickets/[id]/rating/route";
import { GET as getTicket, PATCH as patchTicket } from "@/app/api/v1/support/tickets/[id]/route";
import { GET as listTickets, POST as openTicket } from "@/app/api/v1/support/tickets/route";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  createVerifiedPlatformAdmin,
  slug,
  userClient,
  type TestUser,
} from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

type Thread = {
  status: string;
  messages: { authorName: string | null; body: string; isInternal: boolean }[];
};

describe.skipIf(!INTEGRATION)("support tickets", () => {
  let gita: TestUser, omar: TestUser, asha: TestUser;
  let glow: string, plain: string, ticket: string, number: number;

  const provision = async (user: TestUser, name: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(`support-${name.toLowerCase()}`),
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    return created.data;
  };
  const tickets = "/api/v1/support/tickets";
  const admin = "/api/v1/admin/support/tickets";

  beforeAll(async () => {
    [gita, omar, asha] = await Promise.all([
      createUser("gita-support"),
      createUser("omar-support"),
      createVerifiedPlatformAdmin("asha-support", "support_admin"),
    ]);
    [glow, plain] = await Promise.all([provision(gita, "Glow"), provision(omar, "Plain")]);
  }, 60_000);

  it("lets the business open a ticket and see it", async () => {
    const as = { token: gita.token, tenantId: glow };
    const bad = await call(openTicket, tickets, {
      ...as,
      method: "POST",
      body: { category: "billing", subject: "Hi", body: "x" },
    });
    expect(bad.status).toBe(422);
    expect(bad.json.error).toMatchObject({
      details: { issues: [{ path: "subject", message: "Use 3 to 200 characters." }] },
    });

    const opened = await call(openTicket, tickets, {
      ...as,
      method: "POST",
      body: {
        category: "billing",
        priority: "high",
        subject: "Invoices show the wrong GSTIN",
        body: "Our GSTIN changed last month.",
      },
    });
    expect(opened.status).toBe(201);
    ticket = opened.json.id as string;

    const list = await call(listTickets, tickets, as);
    expect(list.status).toBe(200);
    expect(list.json).toMatchObject({ total: 1, page: 1, pageSize: 25 });
    const item = (list.json.items as { id: string; number: number; status: string }[])[0];
    expect(item).toMatchObject({ id: ticket, status: "open", priority: "high" });
    number = item.number;
  });

  it("keeps it from other businesses", async () => {
    const elsewhere = await call(getTicket, `${tickets}/${ticket}`, {
      token: omar.token,
      tenantId: plain,
      params: { id: ticket },
    });
    expect(elsewhere.status).toBe(404);
    const posing = await call(getTicket, `${tickets}/${ticket}`, {
      token: omar.token,
      tenantId: glow,
      params: { id: ticket },
    });
    expect(posing.status).toBe(403);
    // Straight to the database, past the app: nothing either.
    const direct = await userClient(omar.token).from("support_tickets").select("id");
    expect(direct.data ?? []).toEqual([]);
  });

  it("helps a business whose plan has lapsed", async () => {
    await adminClient()
      .from("subscriptions")
      .update({
        status: "read_only",
        read_only_ends_at: new Date(Date.now() + 86_400_000).toISOString(),
      })
      .eq("tenant_id", plain);
    const opened = await call(openTicket, tickets, {
      token: omar.token,
      tenantId: plain,
      method: "POST",
      body: { category: "billing", subject: "Renewal failed", body: "The card was charged." },
    });
    expect(opened.status).toBe(201);
  });

  it("shows support every business's tickets, after MFA only", async () => {
    const found = await call(adminTickets, `${admin}?q=%23${number}`, { token: asha.token });
    expect(found.status).toBe(200);
    expect(found.json).toMatchObject({
      total: 1,
      counts: { active: expect.any(Number), unassigned: expect.any(Number) },
    });
    expect((found.json.items as unknown[])[0]).toMatchObject({
      id: ticket,
      businessName: "Glow",
      createdBy: expect.any(String),
      assignedTo: null,
    });

    const notAdmin = await call(adminTickets, admin, { token: gita.token });
    expect(notAdmin.status).toBe(404);

    const agents = await call(adminAgents, "/api/v1/admin/support/agents", { token: asha.token });
    expect(agents.status).toBe(200);
    expect(agents.json.data).toEqual(
      expect.arrayContaining([expect.objectContaining({ userId: asha.id, role: "support_admin" })]),
    );
  });

  it("keeps internal notes from the business and tells it of replies", async () => {
    const as = { token: asha.token, params: { id: ticket } };
    const note = await call(adminComment, `${admin}/${ticket}/comments`, {
      ...as,
      method: "POST",
      body: { body: "Billing says the GSTIN is cached.", internal: true },
    });
    expect(note.status).toBe(201);
    const reply = await call(adminComment, `${admin}/${ticket}/comments`, {
      ...as,
      method: "POST",
      body: { body: "Fixed. Can you check the next invoice?" },
    });
    expect(reply.status).toBe(201);

    const theirs = await call(getTicket, `${tickets}/${ticket}`, {
      token: gita.token,
      tenantId: glow,
      params: { id: ticket },
    });
    const thread = theirs.json as unknown as Thread;
    expect(thread.status).toBe("pending_customer");
    expect(thread.messages.map((m) => m.body)).toEqual([
      "Our GSTIN changed last month.",
      "Fixed. Can you check the next invoice?",
    ]);
    expect(thread.messages[1].authorName).toBe("MakerZone support");

    const ours = (await call(adminTicket, `${admin}/${ticket}`, as)).json as unknown as Thread;
    expect(ours.messages.filter((m) => m.isInternal).map((m) => m.body)).toEqual([
      "Billing says the GSTIN is cached.",
    ]);

    const told = await adminClient()
      .from("notifications")
      .select("event_key, channel")
      .eq("recipient_user_id", gita.id)
      .like("event_key", "support.%");
    expect(told.data?.map((n) => `${n.event_key} ${n.channel}`).sort()).toEqual([
      "support.ticket_replied email",
      "support.ticket_replied in_app",
    ]);
  });

  it("lets support assign it, change its priority and resolve it", async () => {
    const as = { token: asha.token, params: { id: ticket } };
    const notAdmin = await call(adminPatch, `${admin}/${ticket}`, {
      ...as,
      method: "PATCH",
      body: { assignedTo: gita.id },
    });
    expect(notAdmin.status).toBe(422);
    expect(notAdmin.json.error).toMatchObject({
      details: { issues: [{ path: "assignedTo", message: "Choose a platform admin." }] },
    });

    const assigned = await call(adminPatch, `${admin}/${ticket}`, {
      ...as,
      method: "PATCH",
      body: { assignedTo: asha.id, priority: "urgent" },
    });
    expect(assigned.status).toBe(200);
    expect(assigned.json).toMatchObject({ assignedTo: asha.id, priority: "urgent" });

    const resolved = await call(adminPatch, `${admin}/${ticket}`, {
      ...as,
      method: "PATCH",
      body: { status: "resolved" },
    });
    expect(resolved.json).toMatchObject({ status: "resolved", resolvedAt: expect.any(String) });
  });

  it("lets the business rate the help and close the ticket", async () => {
    const as = { token: gita.token, tenantId: glow, params: { id: ticket } };
    const rated = await call(rate, `${tickets}/${ticket}/rating`, {
      ...as,
      method: "PUT",
      body: { rating: 5, comment: "Quick, thanks" },
    });
    expect(rated.status).toBe(204);

    const closed = await call(patchTicket, `${tickets}/${ticket}`, {
      ...as,
      method: "PATCH",
      body: { status: "closed" },
    });
    expect(closed.status).toBe(204);

    const late = await call(comment, `${tickets}/${ticket}/comments`, {
      ...as,
      method: "POST",
      body: { body: "One more thing" },
    });
    expect(late.status).toBe(409);
    expect(late.json.error?.code).toBe("CONFLICT");

    const ours = await call(adminTicket, `${admin}/${ticket}`, {
      token: asha.token,
      params: { id: ticket },
    });
    expect(ours.json).toMatchObject({
      status: "closed",
      rating: 5,
      ratingComment: "Quick, thanks",
    });
  });
});
