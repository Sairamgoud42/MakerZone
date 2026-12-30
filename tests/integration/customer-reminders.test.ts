/**
 * Task 11.10: birthday, anniversary and re-visit messages through the real
 * routes and the job. The business turns birthday greetings on; the job
 * queues one for the customer born today who agreed to marketing, once, and
 * it shows in their contact history. (Every rule in detail: pgTAP 092.)
 *
 *   Gita owns "Glow" (Professional: CRM) in India: Priya's birthday is today,
 *   and so is Ravi's, who didn't agree to marketing messages.
 *   Omar owns "Plain" on Starter, which has no CRM.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as getCommunications } from "@/app/api/v1/customers/[id]/communications/route";
import {
  GET as getSettings,
  PUT as putSettings,
} from "@/app/api/v1/customer-reminders/settings/route";
import { GET as getUpcoming } from "@/app/api/v1/customer-reminders/upcoming/route";
import { runCustomerReminders } from "@/modules/crm/server";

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

// Today in India, YYYY-MM-DD; a birthday 28 years back falls on the same day
// even on 29 February (both are leap years).
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const bornToday = `${Number(today.slice(0, 4)) - 28}${today.slice(4)}`;
// Noon there today, so the send hour has come whenever the tests run.
const noon = new Date(`${today}T12:00:00+05:30`);

describe.skipIf(!INTEGRATION)("birthday, anniversary and re-visit messages", () => {
  let gita: TestUser, omar: TestUser;
  let glow: string, plain: string, priya: string, ravi: string;

  const provision = async (user: TestUser, name: string, plan: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(`crmrem-${name.toLowerCase()}`),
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
  const settings = "/api/v1/customer-reminders/settings";

  beforeAll(async () => {
    [gita, omar] = await Promise.all([createUser("gita-crmrem"), createUser("omar-crmrem")]);
    [glow, plain] = await Promise.all([
      provision(gita, "Glow", "professional"),
      provision(omar, "Plain", "starter"),
    ]);
    const inserted = await adminClient()
      .from("customers")
      .insert([
        {
          tenant_id: glow,
          full_name: "Priya",
          email: "priya-crmrem@example.com",
          dob: bornToday,
          marketing_consent: true,
          consent_at: new Date().toISOString(),
        },
        {
          tenant_id: glow,
          full_name: "Ravi",
          email: "ravi-crmrem@example.com",
          dob: bornToday,
          marketing_consent: false,
        },
      ])
      .select("id, full_name");
    if (inserted.error) throw inserted.error;
    priya = inserted.data.find((c) => c.full_name === "Priya")!.id;
    ravi = inserted.data.find((c) => c.full_name === "Ravi")!.id;
  }, 60_000);

  it("are off until the business turns them on", async () => {
    const res = await call(getSettings, settings, as(gita, glow));
    expect(res.status).toBe(200);
    expect(res.json).toEqual({
      birthday: false,
      anniversary: false,
      revisit: false,
      revisitAfterDays: 45,
      sendHour: 10,
    });

    const bad = await call(putSettings, settings, {
      ...as(gita, glow),
      method: "PUT",
      body: { sendHour: 23 },
    });
    expect(bad.status).toBe(422);
    expect(bad.json.error).toMatchObject({ details: { issues: [{ path: "sendHour" }] } });

    const on = await call(putSettings, settings, {
      ...as(gita, glow),
      method: "PUT",
      body: { birthday: true, sendHour: 9 },
    });
    expect(on.status).toBe(200);
    expect(on.json).toMatchObject({ birthday: true, revisit: false, sendHour: 9 });
  });

  it("need the CRM module", async () => {
    const res = await call(putSettings, settings, {
      ...as(omar, plain),
      method: "PUT",
      body: { birthday: true },
    });
    expect(res.status).toBe(403);
    expect(res.json.error?.code).toBe("MODULE_NOT_ENTITLED");
  });

  it("show the birthdays coming up", async () => {
    const res = await call(getUpcoming, "/api/v1/customer-reminders/upcoming?days=3", {
      ...as(gita, glow),
    });
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual(
      expect.arrayContaining([
        {
          customerId: priya,
          fullName: "Priya",
          kind: "birthday",
          on: today,
          years: 28,
          marketingConsent: true,
        },
        expect.objectContaining({ customerId: ravi, marketingConsent: false }),
      ]),
    );
  });

  it("greet the customer who agreed, once a day", async () => {
    const run = await runCustomerReminders(noon);
    expect(run.businesses).toBeGreaterThanOrEqual(1);
    expect(run.birthdays).toBeGreaterThanOrEqual(1);

    const queued = await adminClient()
      .from("notifications")
      .select("event_key, channel, recipient_email, customer_id, payload")
      .eq("tenant_id", glow)
      .like("event_key", "customer.%");
    expect(queued.error).toBeNull();
    expect(queued.data).toEqual([
      expect.objectContaining({
        event_key: "customer.birthday",
        channel: "email",
        recipient_email: "priya-crmrem@example.com",
        customer_id: priya,
        payload: expect.objectContaining({ customer_name: "Priya" }),
      }),
    ]);

    const history = await call(getCommunications, `/api/v1/customers/${priya}/communications`, {
      ...as(gita, glow),
      params: { id: priya },
    });
    expect(history.status).toBe(200);
    expect(history.json.data).toEqual([
      expect.objectContaining({ kind: "message", eventKey: "customer.birthday" }),
    ]);

    await runCustomerReminders(noon);
    const again = await adminClient()
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", glow)
      .like("event_key", "customer.%");
    expect(again.count).toBe(1);
  });
});
