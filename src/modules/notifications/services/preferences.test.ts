import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { messagingAvailable } from "@/services/messaging";
import type { Database } from "@/types/database";

import {
  getCustomerChannels,
  getNotificationSettings,
  listMyNotificationPreferences,
  setCustomerChannel,
  setNotificationChannel,
} from "./preferences";

vi.mock("@/services/messaging", () => ({ messagingAvailable: vi.fn() }));

const SETTINGS = [
  { channel: "email", enabled: true, reminders_ready: true, updated_at: null },
  {
    channel: "sms",
    enabled: false,
    reminders_ready: true,
    updated_at: null,
    used: 120,
    allowance: 500,
    credits: 40,
  },
  {
    channel: "whatsapp",
    enabled: false,
    reminders_ready: false,
    updated_at: null,
    used: 0,
    allowance: null,
    credits: 0,
  },
];

/** rpc() answers per function; from() returns `rows` for any filter chain. */
function client(rpcs: Record<string, { data: unknown; error: unknown }>, rows: unknown[] = []) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    then: (resolve: (value: unknown) => void) => resolve({ data: rows, error: null }),
  };
  const rpc = vi.fn(async (fn: string) => rpcs[fn] ?? { data: null, error: null });
  return {
    rpc,
    query,
    client: { rpc, from: vi.fn().mockReturnValue(query) } as unknown as SupabaseClient<Database>,
  };
}

beforeEach(() => {
  vi.mocked(messagingAvailable).mockReset().mockReturnValue(false);
});

describe("business channels", () => {
  it("says which channels the platform can send on", async () => {
    vi.mocked(messagingAvailable).mockImplementation((channel) => channel === "sms");
    const c = client({ notification_settings: { data: SETTINGS, error: null } });
    expect(await getNotificationSettings(c.client, "t-1")).toEqual([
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
        remindersReady: true,
        available: true,
        updatedAt: null,
        // What it has left this month (Task 10.5).
        usage: { used: 120, allowance: 500, credits: 40 },
      },
      {
        channel: "whatsapp",
        enabled: false,
        remindersReady: false,
        available: false,
        updatedAt: null,
        usage: { used: 0, allowance: null, credits: 0 },
      },
    ]);
  });

  it("won't turn on a channel the platform can't send on, but turns one off", async () => {
    const c = client({ notification_settings: { data: SETTINGS, error: null } });
    await expect(
      setNotificationChannel(c.client, "t-1", { channel: "whatsapp", enabled: true }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "WhatsApp isn't set up on MakerZone yet, so it can't be turned on.",
    });
    expect(c.rpc).not.toHaveBeenCalled();

    await setNotificationChannel(c.client, "t-1", { channel: "whatsapp", enabled: false });
    expect(c.rpc).toHaveBeenCalledWith("set_notification_channel", {
      p_tenant_id: "t-1",
      p_channel: "whatsapp",
      p_enabled: false,
    });
  });

  it("turns database messages into sentences on the right error", async () => {
    const c = client({
      set_notification_channel: {
        data: null,
        error: { code: "22023", message: "channel: use email, sms or whatsapp" },
      },
    });
    await expect(
      setNotificationChannel(c.client, "t-1", { channel: "email", enabled: false }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED", message: "Use email, sms or whatsapp." });

    const inactive = client({
      set_notification_channel: { data: null, error: { code: "MZ005", message: "inactive" } },
    });
    await expect(
      setNotificationChannel(inactive.client, "t-1", { channel: "email", enabled: true }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("your own notifications", () => {
  it("lists every optional event, on with nothing recorded, off where turned off", async () => {
    const c = client({}, [
      { event_key: "usage.warning", channel: "email", enabled: false },
      { event_key: "booking.online", channel: "in_app", enabled: true },
    ]);
    const prefs = await listMyNotificationPreferences(c.client, "t-1", "u-1");
    expect(c.query.eq).toHaveBeenCalledWith("user_id", "u-1");
    expect(prefs.map((p) => p.eventKey)).toEqual([
      "booking.online",
      "crm.follow_up_due",
      "invitation.accepted",
      "subscription.payment_received",
      "support.ticket_replied",
      "support.ticket_resolved",
      "usage.warning",
    ]);
    expect(prefs.find((p) => p.eventKey === "usage.warning")?.channels).toEqual([
      { channel: "email", enabled: false },
      { channel: "in_app", enabled: true },
    ]);
    expect(prefs.find((p) => p.eventKey === "booking.online")?.channels).toEqual([
      { channel: "in_app", enabled: true },
    ]);
  });
});

describe("a customer's channels", () => {
  it("applies the defaults until something is recorded", async () => {
    const c = client({}, [
      { channel: "whatsapp", enabled: true, source: "staff", updated_at: "2026-12-23T10:00:00Z" },
    ]);
    expect(await getCustomerChannels(c.client, "t-1", "c-1")).toEqual([
      { channel: "email", accepted: true, recordedAt: null, source: null },
      { channel: "sms", accepted: true, recordedAt: null, source: null },
      { channel: "whatsapp", accepted: true, recordedAt: "2026-12-23T10:00:00Z", source: "staff" },
    ]);
    expect(c.query.is).toHaveBeenCalledWith("event_key", null);
  });

  it("reports a customer that isn't there", async () => {
    const c = client({
      set_customer_notification_channel: {
        data: null,
        error: { code: "P0002", message: "customer not found" },
      },
    });
    await expect(
      setCustomerChannel(c.client, "t-1", "c-1", { channel: "sms", accepted: false }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", message: "Customer not found." });
  });
});
