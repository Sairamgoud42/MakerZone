/**
 * Task 12.8: customers' consent through the real routes and PostgREST. A
 * birthday greeting is queued with an unsubscribe link; the customer opens it
 * on the business's site, then the mail app's one-click unsubscribe withdraws
 * marketing consent, which cancels what was queued and shows in the team's
 * consent record. Signing up records the Terms and Privacy Policy accepted.
 * The proxy's host resolution is stood in for by the header it sets
 * (x-mz-site-tenant-id). (Every rule in detail: pgTAP 100.)
 *
 *   Gita owns "Glow" (Professional: CRM) in India: Priya's birthday is today,
 *   and she agreed to offers.
 *   Omar owns "Plain".
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as openLink, PUT as choose } from "@/app/api/public/consent/[token]/route";
import { GET as visit, POST as oneClick } from "@/app/api/public/unsubscribe/[token]/route";
import { GET as getConsent } from "@/app/api/v1/customers/[id]/consent/route";
import { PUT as putReminders } from "@/app/api/v1/customer-reminders/settings/route";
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

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const bornToday = `${Number(today.slice(0, 4)) - 28}${today.slice(4)}`;
const noon = new Date(`${today}T12:00:00+05:30`);

describe.skipIf(!INTEGRATION)("customers' consent", () => {
  let gita: TestUser, omar: TestUser;
  let glow: string, plain: string, priya: string, token: string;

  const provision = async (user: TestUser, name: string, plan: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(`consent-${name.toLowerCase()}`),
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

  beforeAll(async () => {
    [gita, omar] = await Promise.all([createUser("gita-consent"), createUser("omar-consent")]);
    [glow, plain] = await Promise.all([
      provision(gita, "Glow", "professional"),
      provision(omar, "Plain", "starter"),
    ]);
    const inserted = await adminClient()
      .from("customers")
      .insert({
        tenant_id: glow,
        full_name: "Priya Shah",
        email: "priya-consent@example.com",
        dob: bornToday,
        marketing_consent: true,
        consent_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (inserted.error) throw inserted.error;
    priya = inserted.data.id;

    const on = await call(putReminders, "/api/v1/customer-reminders/settings", {
      ...as(gita, glow),
      method: "PUT",
      body: { birthday: true, sendHour: 9 },
    });
    expect(on.status).toBe(200);
  }, 60_000);

  it("puts an unsubscribe link in a birthday greeting", async () => {
    await runCustomerReminders(noon);
    const queued = await adminClient()
      .from("notifications")
      .select("status, payload")
      .eq("tenant_id", glow)
      .eq("customer_id", priya)
      .eq("event_key", "customer.birthday");
    expect(queued.error).toBeNull();
    expect(queued.data).toHaveLength(1);
    expect(queued.data?.[0].status).toBe("queued");
    token = (queued.data?.[0].payload as { unsubscribe_token: string }).unsubscribe_token;
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it("shows the customer their choices, on the business's site only", async () => {
    const path = `/api/public/consent/${token}`;
    const opened = await call(openLink, path, { ...site(glow), params: { token } });
    expect(opened.status).toBe(200);
    expect(opened.json.data).toMatchObject({
      businessName: "Glow",
      customerName: "Priya",
      marketing: true,
      channels: expect.arrayContaining([{ channel: "email", accepted: true }]),
    });
    expect((await call(openLink, path, { ...site(plain), params: { token } })).status).toBe(404);
    expect((await call(openLink, path, { params: { token } })).status).toBe(404);

    // Priya has no phone: SMS isn't a choice.
    const sms = await call(choose, path, {
      ...site(glow),
      method: "PUT",
      params: { token },
      body: { sms: true },
    });
    expect(sms.status).toBe(422);
    const nothing = await call(choose, path, {
      ...site(glow),
      method: "PUT",
      params: { token },
      body: {},
    });
    expect(nothing.status).toBe(422);
  });

  it("unsubscribes in one click, and cancels what was queued", async () => {
    const path = `/api/public/unsubscribe/${token}`;
    const opened = await call(visit, path, { ...site(glow), params: { token } });
    expect(opened.status).toBe(303);
    expect(opened.headers.get("location")).toBe(`/unsubscribe/${token}`);

    const res = await call(oneClick, path, { ...site(glow), method: "POST", params: { token } });
    expect(res.status).toBe(200);
    expect(
      (await call(oneClick, path, { ...site(plain), method: "POST", params: { token } })).status,
    ).toBe(404);

    const customer = await adminClient()
      .from("customers")
      .select("marketing_consent, marketing_consent_source")
      .eq("id", priya)
      .single();
    expect(customer.data).toEqual({ marketing_consent: false, marketing_consent_source: "link" });
    const queued = await adminClient()
      .from("notifications")
      .select("status")
      .eq("tenant_id", glow)
      .eq("customer_id", priya)
      .eq("event_key", "customer.birthday");
    expect(queued.data).toEqual([{ status: "cancelled" }]);
  });

  it("keeps the consent record the team sees", async () => {
    const res = await call(getConsent, `/api/v1/customers/${priya}/consent`, {
      ...as(gita, glow),
      params: { id: priya },
    });
    expect(res.status).toBe(200);
    expect(res.json.marketing).toMatchObject({ granted: false });
    expect(res.json.events).toEqual([
      expect.objectContaining({ purpose: "marketing", granted: false, source: "link" }),
      expect.objectContaining({ purpose: "marketing", granted: true, source: "staff" }),
    ]);
    const outsider = await call(getConsent, `/api/v1/customers/${priya}/consent`, {
      ...as(omar, plain),
      params: { id: priya },
    });
    expect(outsider.status).toBe(404);
  });

  it("records the Terms and Privacy Policy accepted at sign-up", async () => {
    const legal = await userClient(gita.token).rpc("legal_status");
    expect(legal.error).toBeNull();
    // createUser signs up without the box; the workspace asks once.
    expect(legal.data).toMatchObject({ needs_acceptance: true });
    const accepted = await userClient(gita.token).rpc("accept_legal_documents", {
      p_versions: { terms: "2026-12-31", privacy: "2026-12-31" },
    });
    expect(accepted.error).toBeNull();
    expect(accepted.data).toMatchObject({ needs_acceptance: false });
  });
});
