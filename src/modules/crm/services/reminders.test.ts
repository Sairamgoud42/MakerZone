import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { logger } from "@/lib/logger";
import type { Database } from "@/types/database";

import {
  customerReminderSettingsSchema,
  hourLabel,
  upcomingCustomerDatesQuerySchema,
} from "../reminders";
import {
  getCustomerReminderSettings,
  listUpcomingCustomerDates,
  runCustomerReminders,
  setCustomerReminderSettings,
} from "./reminders";

const adminRpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc: adminRpc }) }));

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
const SETTINGS = {
  birthday: true,
  anniversary: false,
  revisit: true,
  revisit_after_days: 45,
  send_hour: 10,
};

beforeEach(() => {
  adminRpc.mockReset();
});

describe("schemas", () => {
  it("takes any of the settings, within their ranges", () => {
    expect(customerReminderSettingsSchema.parse({ birthday: true, sendHour: 9 })).toEqual({
      birthday: true,
      sendHour: 9,
    });
    const issues = (value: unknown) =>
      customerReminderSettingsSchema.safeParse(value).error?.issues.map((i) => i.message);
    expect(issues({})).toEqual(["Send at least one change."]);
    expect(issues({ revisitAfterDays: 6 })).toEqual(["Choose 7 to 365 days."]);
    expect(issues({ revisitAfterDays: 30.5 })).toEqual(["Use whole days."]);
    expect(issues({ sendHour: 22 })).toEqual(["Choose an hour from 6 to 21."]);
    expect(issues({ birthday: "yes" })).toEqual(["Choose on or off."]);
    expect(customerReminderSettingsSchema.safeParse({ channel: "sms" }).success).toBe(false);
  });

  it("looks up to a month ahead, a week by default", () => {
    expect(upcomingCustomerDatesQuerySchema.parse({})).toEqual({ days: 7 });
    expect(upcomingCustomerDatesQuerySchema.parse({ days: "31" })).toEqual({ days: 31 });
    expect(upcomingCustomerDatesQuerySchema.safeParse({ days: "32" }).success).toBe(false);
  });

  it("names the send hour", () => {
    expect([6, 10, 12, 18, 21].map(hourLabel)).toEqual([
      "6:00 AM",
      "10:00 AM",
      "12:00 PM",
      "6:00 PM",
      "9:00 PM",
    ]);
  });
});

describe("settings", () => {
  it("reads them", async () => {
    const { rpc, client: c } = client({ data: SETTINGS });
    expect(await getCustomerReminderSettings(c, T)).toEqual({
      birthday: true,
      anniversary: false,
      revisit: true,
      revisitAfterDays: 45,
      sendHour: 10,
    });
    expect(rpc).toHaveBeenCalledWith("get_customer_reminder_settings", { p_tenant_id: T });
  });

  it("sends only what changes, in the database's names", async () => {
    const { rpc, client: c } = client({ data: { ...SETTINGS, revisit_after_days: 60 } });
    const saved = await setCustomerReminderSettings(c, T, { revisit: true, revisitAfterDays: 60 });
    expect(saved.revisitAfterDays).toBe(60);
    expect(rpc).toHaveBeenCalledWith("set_customer_reminder_settings", {
      p_tenant_id: T,
      p_settings: { revisit: true, revisit_after_days: 60 },
    });
  });

  it("explains what the database refused", async () => {
    const { client: c } = client({
      error: { code: "22023", message: "send_hour: choose an hour from 6 to 21" },
    });
    await expect(setCustomerReminderSettings(c, T, { sendHour: 5 })).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      message: "Send_hour: choose an hour from 6 to 21.",
    });
  });
});

describe("coming up", () => {
  it("lists birthdays and anniversaries", async () => {
    const { rpc, client: c } = client({
      data: [
        {
          customer_id: C,
          full_name: "Priya",
          kind: "birthday",
          on: "2027-01-02",
          years: 30,
          marketing_consent: true,
        },
      ],
    });
    expect(await listUpcomingCustomerDates(c, T, 7)).toEqual([
      {
        customerId: C,
        fullName: "Priya",
        kind: "birthday",
        on: "2027-01-02",
        years: 30,
        marketingConsent: true,
      },
    ]);
    expect(rpc).toHaveBeenCalledWith("upcoming_customer_dates", { p_tenant_id: T, p_days: 7 });
  });

  it("refuses an answer of the wrong shape", async () => {
    const { client: c } = client({ data: [{ customer_id: C, kind: "wedding" }] });
    await expect(listUpcomingCustomerDates(c, T, 7)).rejects.toMatchObject({ code: "INTERNAL" });
  });
});

describe("the job", () => {
  it("queues the day's messages with the service role, and logs what it did", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => undefined);
    const run = { businesses: 2, birthdays: 3, anniversaries: 1, revisits: 4 };
    adminRpc.mockResolvedValueOnce({ data: run, error: null });
    expect(await runCustomerReminders(new Date("2027-03-10T05:00:00Z"))).toEqual(run);
    expect(adminRpc).toHaveBeenCalledWith("queue_customer_reminders", {
      p_now: "2027-03-10T05:00:00.000Z",
    });
    expect(info).toHaveBeenCalledWith("customer reminders queued", run);

    info.mockClear();
    adminRpc.mockResolvedValueOnce({
      data: { businesses: 0, birthdays: 0, anniversaries: 0, revisits: 0 },
      error: null,
    });
    await runCustomerReminders();
    expect(adminRpc).toHaveBeenLastCalledWith("queue_customer_reminders", {});
    expect(info).not.toHaveBeenCalled();
    info.mockRestore();
  });

  it("fails loudly when the database does", async () => {
    adminRpc.mockResolvedValueOnce({ data: null, error: { code: "57014", message: "timeout" } });
    await expect(runCustomerReminders()).rejects.toBeTruthy();
  });
});
