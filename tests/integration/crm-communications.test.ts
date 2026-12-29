/**
 * Task 11.6: a customer's contact / communication history through the real
 * API and PostgREST. (The rules are covered by pgTAP 088.)
 *
 *   Gita owns "Glow" (Professional: CRM). Omar owns "Plain" on Starter, which
 *   has no CRM.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { DELETE as deleteContact } from "@/app/api/v1/customers/[id]/communications/[contactId]/route";
import {
  GET as getCommunications,
  POST as postContact,
} from "@/app/api/v1/customers/[id]/communications/route";
import { POST as postCustomer } from "@/app/api/v1/customers/route";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  slug,
  userClient,
  type TestUser,
} from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

describe.skipIf(!INTEGRATION)("customer communication history", () => {
  let gita: TestUser, omar: TestUser;
  let glow: string, plain: string, priya: string, reminder: string;

  const provision = async (user: TestUser, name: string, plan: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(`crmc-${name.toLowerCase()}`),
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "salon",
      p_plan_key: plan,
    });
    if (created.error) throw created.error;
    return created.data;
  };
  const as = (user: TestUser, tenantId: string) => ({ token: user.token, tenantId });
  const path = (more = "") => `/api/v1/customers/${priya}/communications${more}`;
  const history = async (query = "") =>
    call(getCommunications, path(query), { ...as(gita, glow), params: { id: priya } });

  beforeAll(async () => {
    [gita, omar] = await Promise.all([createUser("gita-crmc"), createUser("omar-crmc")]);
    [glow, plain] = await Promise.all([
      provision(gita, "Glow", "professional"),
      provision(omar, "Plain", "starter"),
    ]);
    const created = await call(postCustomer, "/api/v1/customers", {
      ...as(gita, glow),
      method: "POST",
      body: { fullName: "Priya", phone: "+91 98000 00001" },
    });
    expect(created.status).toBe(201);
    priya = created.json.id as string;
    // A reminder the queue sent to her number: linked to her when queued.
    const sent = await adminClient()
      .from("notifications")
      .insert({
        tenant_id: glow,
        event_key: "appointment.reminder",
        channel: "sms",
        recipient_phone: "+919800000001",
        payload: { code: "never shown" },
        status: "delivered",
        send_at: new Date(Date.now() - 3_600_000).toISOString(),
        sent_at: new Date(Date.now() - 3_600_000).toISOString(),
      })
      .select("id, customer_id")
      .single();
    if (sent.error) throw sent.error;
    expect(sent.data.customer_id).toBe(priya);
    reminder = sent.data.id;
  });

  it("shows what was sent, never its text", async () => {
    const page = await history();
    expect(page.status).toBe(200);
    expect(page.json).toEqual({
      data: [
        {
          kind: "message",
          id: reminder,
          at: expect.any(String),
          channel: "sms",
          eventKey: "appointment.reminder",
          status: "delivered",
          to: "+919800000001",
        },
      ],
      next: null,
    });
    expect(JSON.stringify(page.json)).not.toContain("never shown");
  });

  it("logs a call, pages through, and removes it", async () => {
    const logged = await call(postContact, path(), {
      ...as(gita, glow),
      method: "POST",
      params: { id: priya },
      body: { channel: "call", outcome: "no_answer", note: "Try after 6" },
    });
    expect(logged.status).toBe(201);
    const contact = logged.json.id as string;
    const bad = await call(postContact, path(), {
      ...as(gita, glow),
      method: "POST",
      params: { id: priya },
      body: { channel: "sms", outcome: "reached" },
    });
    expect(bad.status).toBe(422);
    expect(bad.json).toMatchObject({ error: { details: { issues: [{ path: "outcome" }] } } });

    const first = await history("?limit=1");
    expect(first.json).toMatchObject({
      data: [
        { kind: "contact", id: contact, outcome: "no_answer", note: "Try after 6", mine: true },
      ],
      next: { beforeId: contact },
    });
    const { before, beforeId } = first.json.next as { before: string; beforeId: string };
    const second = await history(`?limit=1&${new URLSearchParams({ before, beforeId })}`);
    expect(second.json).toMatchObject({ data: [{ id: reminder }], next: null });

    const removed = await call(deleteContact, path(`/${contact}`), {
      ...as(gita, glow),
      method: "DELETE",
      params: { id: priya, contactId: contact },
    });
    expect(removed.status).toBe(204);
    expect((await history()).json).toMatchObject({ data: [{ id: reminder }] });
  });

  it("is out of reach for another business, and without the module", async () => {
    const other = await call(getCommunications, path(), {
      ...as(omar, plain),
      params: { id: priya },
    });
    expect(other.status).toBe(403);
    const rows = await userClient(omar.token)
      .from("notifications")
      .select("id, customer_id")
      .eq("tenant_id", glow);
    expect(rows.data).toEqual([]);
    const direct = await userClient(gita.token).from("customer_contacts").select("id");
    expect(direct.error).not.toBeNull();
  });
});
