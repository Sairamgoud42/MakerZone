/**
 * Task 10.2: the business's channels, your own notifications and a
 * customer's consent, through the real API and PostgREST. (Roles, reminders
 * following every change and the enqueue rules are covered by pgTAP 076.)
 *
 *   Tara owns "Fern", with a customer Asha. Uma owns another business.
 *   No SMS or WhatsApp provider here (as in CI): they can't be turned on.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as postCustomer } from "@/app/api/v1/customers/route";
import {
  GET as getCustomerChannels,
  PATCH as patchCustomerChannel,
} from "@/app/api/v1/customers/[id]/notification-channels/route";
import {
  GET as getMyPreferences,
  PATCH as patchMyPreference,
} from "@/app/api/v1/me/notification-preferences/route";
import {
  GET as getSettings,
  PATCH as patchSettings,
} from "@/app/api/v1/notification-settings/route";

import { INTEGRATION, call, createUser, slug, userClient, type TestUser } from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

describe.skipIf(!INTEGRATION)("messaging channels and preferences", () => {
  let tara: TestUser, uma: TestUser;
  let fern: string, umas: string, asha: string;

  const provision = async (user: TestUser, name: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(name.toLowerCase()),
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    return created.data;
  };

  beforeAll(async () => {
    [tara, uma] = await Promise.all([createUser("tara"), createUser("uma")]);
    [fern, umas] = await Promise.all([provision(tara, "Fern"), provision(uma, "Umas")]);
    const res = await call(postCustomer, "/api/v1/customers", {
      token: tara.token,
      tenantId: fern,
      method: "POST",
      body: { fullName: "Asha Rao", phone: "98765 43210", email: "asha@example.com" },
    });
    if (res.status !== 201) throw new Error(`customer: ${res.status}`);
    asha = res.json.id as string;
  });

  it("starts a business on email only, and won't turn on what the platform can't send", async () => {
    const as = { token: tara.token, tenantId: fern };
    const settings = await call(getSettings, "/api/v1/notification-settings", as);
    expect(settings.status).toBe(200);
    // Starter includes no SMS or WhatsApp messages (Task 10.5).
    const none = { used: 0, allowance: 0, credits: 0 };
    expect(settings.json.data).toEqual([
      {
        channel: "email",
        enabled: true,
        remindersReady: true,
        available: true,
        updatedAt: null,
        usage: null,
      },
      {
        channel: "sms",
        enabled: false,
        remindersReady: false,
        available: false,
        updatedAt: null,
        usage: none,
      },
      {
        channel: "whatsapp",
        enabled: false,
        remindersReady: false,
        available: false,
        updatedAt: null,
        usage: none,
      },
    ]);

    const sms = await call(patchSettings, "/api/v1/notification-settings", {
      ...as,
      method: "PATCH",
      body: { channel: "sms", enabled: true },
    });
    expect(sms.status).toBe(409);
    expect(sms.json.error).toMatchObject({ code: "CONFLICT" });

    const off = await call(patchSettings, "/api/v1/notification-settings", {
      ...as,
      method: "PATCH",
      body: { channel: "email", enabled: false },
    });
    expect(off.status).toBe(200);
    expect((off.json.data as { channel: string; enabled: boolean }[])[0]).toMatchObject({
      channel: "email",
      enabled: false,
      updatedAt: expect.any(String),
    });
    // Reminders by email stop with it (followed through in pgTAP 076).

    const on = await call(patchSettings, "/api/v1/notification-settings", {
      ...as,
      method: "PATCH",
      body: { channel: "email", enabled: true },
    });
    expect((on.json.data as { enabled: boolean }[])[0].enabled).toBe(true);
  });

  it("keeps each member's own notifications, for the events they may turn off", async () => {
    const as = { token: tara.token, tenantId: fern };
    const before = await call(getMyPreferences, "/api/v1/me/notification-preferences", as);
    expect(before.status).toBe(200);
    const keys = (before.json.data as { eventKey: string }[]).map((e) => e.eventKey);
    expect(keys).toEqual([
      "booking.online",
      "crm.follow_up_due",
      "invitation.accepted",
      "subscription.payment_received",
      "support.ticket_replied",
      "support.ticket_resolved",
      "usage.warning",
    ]);

    const off = await call(patchMyPreference, "/api/v1/me/notification-preferences", {
      ...as,
      method: "PATCH",
      body: { eventKey: "usage.warning", channel: "email", enabled: false },
    });
    expect(off.status).toBe(200);
    expect(
      (off.json.data as { eventKey: string; channels: unknown[] }[]).find(
        (e) => e.eventKey === "usage.warning",
      )?.channels,
    ).toEqual([
      { channel: "email", enabled: false },
      { channel: "in_app", enabled: true },
    ]);

    for (const body of [
      { eventKey: "subscription.suspended", channel: "email", enabled: false },
      { eventKey: "booking.online", channel: "email", enabled: false },
    ]) {
      const refused = await call(patchMyPreference, "/api/v1/me/notification-preferences", {
        ...as,
        method: "PATCH",
        body,
      });
      expect(refused.status).toBe(422);
    }

    // Uma's, in her business, are her own.
    const hers = await call(getMyPreferences, "/api/v1/me/notification-preferences", {
      token: uma.token,
      tenantId: umas,
    });
    expect(
      (hers.json.data as { channels: { enabled: boolean }[] }[]).every((e) =>
        e.channels.every((c) => c.enabled),
      ),
    ).toBe(true);
  });

  it("records what a customer accepts, and keeps it within the business", async () => {
    const path = `/api/v1/customers/${asha}/notification-channels`;
    const as = { token: tara.token, tenantId: fern, params: { id: asha } };
    const before = await call(getCustomerChannels, path, as);
    expect(before.status).toBe(200);
    expect(before.json.data).toEqual([
      { channel: "email", accepted: true, recordedAt: null, source: null },
      { channel: "sms", accepted: true, recordedAt: null, source: null },
      { channel: "whatsapp", accepted: false, recordedAt: null, source: null },
    ]);

    const agreed = await call(patchCustomerChannel, path, {
      ...as,
      method: "PATCH",
      body: { channel: "whatsapp", accepted: true },
    });
    expect(agreed.status).toBe(200);
    expect((agreed.json.data as unknown[])[2]).toEqual({
      channel: "whatsapp",
      accepted: true,
      recordedAt: expect.any(String),
      source: "staff",
    });

    // Uma can't read or change it, from her business or by naming Tara's.
    const fromHers = await call(getCustomerChannels, path, {
      token: uma.token,
      tenantId: umas,
      params: { id: asha },
    });
    expect(fromHers.status).toBe(404);
    const writeFromHers = await call(patchCustomerChannel, path, {
      token: uma.token,
      tenantId: umas,
      params: { id: asha },
      method: "PATCH",
      body: { channel: "whatsapp", accepted: false },
    });
    expect(writeFromHers.status).toBe(404);
    const intoTaras = await call(patchCustomerChannel, path, {
      token: uma.token,
      tenantId: fern,
      params: { id: asha },
      method: "PATCH",
      body: { channel: "whatsapp", accepted: false },
    });
    expect(intoTaras.status).toBe(403);
  });
});
