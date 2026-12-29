/**
 * Task 11.7: customer feedback through the real routes and PostgREST. The
 * business turns it on, a visit is completed, the request is queued with a
 * link, the customer answers on the business's site, the team reads it. The
 * proxy's host resolution is stood in for by the header it sets
 * (x-mz-site-tenant-id). (Every rule in detail: pgTAP 089.)
 *
 *   Gita owns "Glow" (Professional: CRM): Asha cuts Priya's hair.
 *   Omar owns "Plain" on Starter, which has no CRM.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as openLink, POST as answer } from "@/app/api/public/feedback/[token]/route";
import { POST as complete } from "@/app/api/v1/appointments/[id]/complete/route";
import { POST as postCustomer } from "@/app/api/v1/customers/route";
import { GET as getFeedback } from "@/app/api/v1/feedback/route";
import { GET as getSettings, PUT as putSettings } from "@/app/api/v1/feedback/settings/route";
import { POST as postService } from "@/app/api/v1/services/route";
import { POST as postStaff } from "@/app/api/v1/staff/route";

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

describe.skipIf(!INTEGRATION)("customer feedback", () => {
  let gita: TestUser, omar: TestUser;
  let glow: string, plain: string, priya: string, visit: string, token: string;

  const provision = async (user: TestUser, name: string, plan: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(`crmfb-${name.toLowerCase()}`),
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "salon",
      p_plan_key: plan,
      p_timezone: "Asia/Kolkata",
    });
    if (created.error) throw created.error;
    return created.data;
  };
  const as = (user: TestUser, tenantId: string) => ({ token: user.token, tenantId });
  const site = (tenantId: string) => ({ headers: { "x-mz-site-tenant-id": tenantId } });
  const must = async <T>(query: PromiseLike<{ data: T; error: unknown }>) => {
    const { data, error } = await query;
    if (error) throw error;
    if (data === null) throw new Error("no row");
    return data as NonNullable<T>;
  };

  beforeAll(async () => {
    [gita, omar] = await Promise.all([createUser("gita-crmfb"), createUser("omar-crmfb")]);
    [glow, plain] = await Promise.all([
      provision(gita, "Glow", "professional"),
      provision(omar, "Plain", "starter"),
    ]);
    const admin = adminClient();
    const branch = await must(
      admin
        .from("tenant_branches")
        .select("id")
        .eq("tenant_id", glow)
        .eq("is_default", true)
        .single(),
    );
    const created = async (res: Awaited<ReturnType<typeof call>>) => {
      expect(res.status).toBe(201);
      return res.json.id as string;
    };
    const [asha, cut] = await Promise.all([
      created(
        await call(postStaff, "/api/v1/staff", {
          ...as(gita, glow),
          method: "POST",
          body: { displayName: "Asha", branchIds: [branch.id] },
        }),
      ),
      created(
        await call(postService, "/api/v1/services", {
          ...as(gita, glow),
          method: "POST",
          body: { name: "Cut", durationMin: "30", price: "400" },
        }),
      ),
    ]);
    priya = await created(
      await call(postCustomer, "/api/v1/customers", {
        ...as(gita, glow),
        method: "POST",
        body: { fullName: "Priya", email: "priya-crmfb@example.com" },
      }),
    );
    // Priya's cut earlier today, written directly (bookings can't be made in the past).
    const start = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const end = new Date(Date.now() - 1.5 * 3_600_000).toISOString();
    visit = (
      await must(
        admin
          .from("appointments")
          .insert({
            tenant_id: glow,
            branch_id: branch.id,
            customer_id: priya,
            primary_staff_id: asha,
            start_at: start,
            end_at: end,
            created_by: gita.id,
          })
          .select("id")
          .single(),
      )
    ).id;
    const line = await admin.from("appointment_services").insert({
      tenant_id: glow,
      appointment_id: visit,
      position: 1,
      service_id: cut,
      staff_id: asha,
      start_at: start,
      end_at: end,
      blocked_start: start,
      blocked_end: end,
      price: 400,
    });
    if (line.error) throw line.error;
  });

  it("asks once turned on, when a visit is completed", async () => {
    const off = await call(getSettings, "/api/v1/feedback/settings", as(gita, glow));
    expect(off.json).toEqual({ enabled: false, delayHours: 2 });
    const on = await call(putSettings, "/api/v1/feedback/settings", {
      ...as(gita, glow),
      method: "PUT",
      body: { enabled: true, delayHours: 0 },
    });
    expect(on.status).toBe(200);
    expect(on.json).toEqual({ enabled: true, delayHours: 0 });
    const tooLate = await call(putSettings, "/api/v1/feedback/settings", {
      ...as(gita, glow),
      method: "PUT",
      body: { delayHours: 100 },
    });
    expect(tooLate.status).toBe(422);

    const { version } = await must(
      adminClient().from("appointments").select("version").eq("id", visit).single(),
    );
    const done = await call(complete, `/api/v1/appointments/${visit}/complete`, {
      ...as(gita, glow),
      method: "POST",
      params: { id: visit },
      body: { version },
    });
    expect(done.status).toBe(200);

    const queued = await must(
      adminClient()
        .from("notifications")
        .select("channel, status, recipient_email, customer_id, payload")
        .eq("tenant_id", glow)
        .eq("event_key", "appointment.feedback_request"),
    );
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      channel: "email",
      status: "queued",
      recipient_email: "priya-crmfb@example.com",
      customer_id: priya,
      payload: { customer_name: "Priya", services: "Cut" },
    });
    token = (queued[0].payload as { token: string }).token;
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it("takes the customer's answer on the business's site", async () => {
    const path = `/api/public/feedback/${token}`;
    const opened = await call(openLink, path, { ...site(glow), params: { token } });
    expect(opened.status).toBe(200);
    expect(opened.json).toMatchObject({
      data: { businessName: "Glow", services: "Cut", rating: null, open: true },
    });
    const elsewhere = await call(openLink, path, { ...site(plain), params: { token } });
    expect(elsewhere.status).toBe(404);
    const noSite = await call(openLink, path, { params: { token } });
    expect(noSite.status).toBe(404);

    const tooMany = await call(answer, path, {
      ...site(glow),
      method: "POST",
      params: { token },
      body: { rating: 6 },
    });
    expect(tooMany.status).toBe(422);
    const given = await call(answer, path, {
      ...site(glow),
      method: "POST",
      params: { token },
      body: { rating: 4, comment: "Great cut" },
    });
    expect(given.status).toBe(204);
    const again = await call(openLink, path, { ...site(glow), params: { token } });
    expect(again.json).toMatchObject({ data: { rating: 4, comment: "Great cut", open: true } });
  });

  it("shows the team what customers said", async () => {
    const list = await call(getFeedback, "/api/v1/feedback", as(gita, glow));
    expect(list.status).toBe(200);
    expect(list.json).toMatchObject({
      total: 1,
      page: 1,
      items: [
        {
          customerId: priya,
          customerName: "Priya",
          rating: 4,
          comment: "Great cut",
          services: "Cut",
        },
      ],
      summary: { asked: 1, answered: 1, average: 4, ratings: [0, 0, 0, 1, 0] },
    });
    const fives = await call(getFeedback, "/api/v1/feedback?rating=5", as(gita, glow));
    expect(fives.json).toMatchObject({ total: 0, items: [], summary: { answered: 1 } });
    const hers = await call(getFeedback, `/api/v1/feedback?customerId=${priya}`, as(gita, glow));
    expect(hers.json).toMatchObject({ total: 1 });
  });

  it("is out of reach for another business, and without the module", async () => {
    expect((await call(getFeedback, "/api/v1/feedback", as(omar, plain))).status).toBe(403);
    expect((await call(getSettings, "/api/v1/feedback/settings", as(omar, plain))).status).toBe(
      403,
    );
    const direct = await userClient(gita.token).from("appointment_feedback").select("id");
    expect(direct.error).not.toBeNull();
  });
});
