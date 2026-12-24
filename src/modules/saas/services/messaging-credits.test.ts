import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { messagingCreditsGrantSchema } from "../validations";
import { getMessagingCredits, grantMessagingCredits } from "./messaging-credits";

const client = (result: { data: unknown; error: unknown }) => {
  const rpc = vi.fn().mockResolvedValue(result);
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

describe("getMessagingCredits", () => {
  it("maps the balances and the grants", async () => {
    const c = client({
      data: {
        balances: [
          { channel: "sms", balance: 120, used_this_month: 30, updated_at: "2026-12-20T10:00:00Z" },
          { channel: "whatsapp", balance: 0, used_this_month: 0, updated_at: null },
        ],
        grants: [
          {
            id: "g-1",
            channel: "sms",
            amount: 150,
            balance_after: 150,
            reason: "Paid by bank transfer",
            by: "p@example.com",
            created_at: "2026-12-01T10:00:00Z",
          },
        ],
      },
      error: null,
    });
    await expect(getMessagingCredits(c.client, "t-1")).resolves.toEqual({
      balances: [
        { channel: "sms", balance: 120, usedThisMonth: 30, updatedAt: "2026-12-20T10:00:00Z" },
        { channel: "whatsapp", balance: 0, usedThisMonth: 0, updatedAt: null },
      ],
      grants: [
        {
          id: "g-1",
          channel: "sms",
          amount: 150,
          balanceAfter: 150,
          reason: "Paid by bank transfer",
          by: "p@example.com",
          createdAt: "2026-12-01T10:00:00Z",
        },
      ],
    });
    expect(c.rpc).toHaveBeenCalledWith("admin_messaging_credits", { p_tenant_id: "t-1" });
  });

  it("refuses an unexpected shape", async () => {
    const c = client({ data: { balances: "none" }, error: null });
    await expect(getMessagingCredits(c.client, "t-1")).rejects.toMatchObject({ code: "INTERNAL" });
  });

  it("maps a missing business to NOT_FOUND", async () => {
    const c = client({ data: null, error: { code: "P0002", message: "business not found" } });
    await expect(getMessagingCredits(c.client, "t-1")).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Business not found.",
    });
  });
});

describe("grantMessagingCredits", () => {
  it("sends the grant and returns the new balance", async () => {
    const c = client({ data: 250, error: null });
    await expect(
      grantMessagingCredits(c.client, "t-1", { channel: "sms", amount: 100, reason: "Top-up" }),
    ).resolves.toBe(250);
    expect(c.rpc).toHaveBeenCalledWith("admin_grant_messaging_credits", {
      p_tenant_id: "t-1",
      p_channel: "sms",
      p_amount: 100,
      p_reason: "Top-up",
    });
  });

  it.each([
    [
      "MZ011",
      "that would take the SMS credits below 0",
      "That would take the SMS credits below 0.",
    ],
    ["MZ011", "give a reason (3–500 characters)", "Give a reason (3–500 characters)."],
    [
      "22023",
      "amount: add or take away 1 to 1,000,000 credits",
      "Add or take away 1 to 1,000,000 credits.",
    ],
  ])("maps %s (%s) to a readable VALIDATION_FAILED", async (code, raw, message) => {
    const c = client({ data: null, error: { code, message: raw } });
    await expect(
      grantMessagingCredits(c.client, "t-1", { channel: "sms", amount: -5, reason: "Fix" }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED", message });
  });
});

describe("messagingCreditsGrantSchema", () => {
  it("takes a whole number of credits to add or take away, with a reason", () => {
    expect(
      messagingCreditsGrantSchema.parse({ channel: "whatsapp", amount: "-50", reason: " Fix " }),
    ).toEqual({ channel: "whatsapp", amount: -50, reason: "Fix" });
  });

  it.each([
    [{ channel: "sms", amount: "0", reason: "Top-up" }, "amount", "Enter a number other than 0."],
    [
      { channel: "sms", amount: "1.5", reason: "Top-up" },
      "amount",
      "Enter a whole number of credits.",
    ],
    [
      { channel: "sms", amount: "2000000", reason: "Top-up" },
      "amount",
      "At most 1,000,000 at a time.",
    ],
    [{ channel: "push", amount: "5", reason: "Top-up" }, "channel", "Choose SMS or WhatsApp."],
  ])("refuses %j", (input, path, message) => {
    const result = messagingCreditsGrantSchema.safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({ path: [path], message });
  });
});
