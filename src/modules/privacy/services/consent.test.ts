import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { isAppError } from "@/lib/errors";
import { takeRateLimits } from "@/services/rate-limit";
import type { Database } from "@/types/database";

import { consentChoicesSchema, consentTokenSchema } from "../consent";
import {
  consentError,
  getConsentPreferences,
  getCustomerConsentHistory,
  getSitePrivacyNotice,
  recordBookingMarketingConsent,
  setConsentPreferences,
} from "./consent";

const adminRpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc: adminRpc }) }));
vi.mock("@/services/rate-limit", () => ({ takeRateLimits: vi.fn() }));

const T = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a01";
const C = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";
const TOKEN = "Xy7Qp2Lm9Rt4Vb6Nc8Kd1Hf3Gj5Sw0Za";

const PREFERENCES = {
  business_name: "Glow",
  customer_name: "Meena",
  marketing: true,
  channels: [
    { channel: "email", accepted: true },
    { channel: "whatsapp", accepted: false },
  ],
};

beforeEach(() => {
  adminRpc.mockReset();
  vi.mocked(takeRateLimits).mockReset();
});

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected a rejection");
}

describe("consent schemas", () => {
  it("takes only a link's 32-character token", () => {
    expect(consentTokenSchema.safeParse(TOKEN).success).toBe(true);
    expect(consentTokenSchema.safeParse("short").success).toBe(false);
    expect(consentTokenSchema.safeParse(`${TOKEN.slice(0, 31)}!`).success).toBe(false);
  });

  it("takes at least one known choice, and nothing else", () => {
    expect(consentChoicesSchema.parse({ marketing: false })).toEqual({ marketing: false });
    expect(consentChoicesSchema.safeParse({}).success).toBe(false);
    expect(consentChoicesSchema.safeParse({ push: true }).success).toBe(false);
    expect(consentChoicesSchema.safeParse({ sms: "yes" }).success).toBe(false);
  });
});

describe("consent link services", () => {
  it("opens a link, limited per address", async () => {
    adminRpc.mockResolvedValue({ data: PREFERENCES, error: null });
    await expect(getConsentPreferences(T, TOKEN, { ip: "203.0.113.9" })).resolves.toEqual({
      businessName: "Glow",
      customerName: "Meena",
      marketing: true,
      channels: PREFERENCES.channels,
    });
    expect(adminRpc).toHaveBeenCalledWith("consent_preferences", {
      p_tenant_id: T,
      p_token: TOKEN,
    });
    expect(takeRateLimits).toHaveBeenCalledWith([
      expect.objectContaining({ bucket: "consent.open.ip", key: `${T}:203.0.113.9` }),
    ]);
  });

  it("changes the choices", async () => {
    adminRpc.mockResolvedValue({ data: { ...PREFERENCES, marketing: false }, error: null });
    const result = await setConsentPreferences(T, TOKEN, { marketing: false }, {});
    expect(result.marketing).toBe(false);
    expect(adminRpc).toHaveBeenCalledWith("set_consent_preferences", {
      p_tenant_id: T,
      p_token: TOKEN,
      p_choices: { marketing: false },
    });
    expect(takeRateLimits).toHaveBeenCalledWith([]);
  });

  it("answers NOT_FOUND for another business's or an expired link", async () => {
    adminRpc.mockResolvedValue({ data: null, error: { code: "P0002", message: "not found" } });
    const error = await rejection(getConsentPreferences(T, TOKEN));
    expect(isAppError(error) && error.code).toBe("NOT_FOUND");
    expect(isAppError(error) && error.message).toBe("This link isn't right, or it has expired.");
  });

  it("refuses a channel the business doesn't use", () => {
    const error = consentError({ code: "22023", message: "sms: not available" });
    expect(error.code).toBe("VALIDATION_FAILED");
  });

  it("refuses an unexpected reply", async () => {
    adminRpc.mockResolvedValue({ data: { marketing: "yes" }, error: null });
    const error = await rejection(setConsentPreferences(T, TOKEN, { sms: true }));
    expect(isAppError(error) && error.code).toBe("INTERNAL");
  });
});

describe("consent record and notice", () => {
  it("lists the customer's consent record in camelCase", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        marketing: { granted: true, source: "booking", since: "2027-01-19T09:00:00+00:00" },
        events: [
          {
            purpose: "marketing",
            granted: true,
            source: "booking",
            recorded_by: null,
            recorded_at: "2027-01-19T09:00:00+00:00",
          },
        ],
      },
      error: null,
    });
    const client = { rpc } as unknown as SupabaseClient<Database>;
    await expect(getCustomerConsentHistory(client, T, C)).resolves.toEqual({
      marketing: { granted: true, source: "booking", since: "2027-01-19T09:00:00+00:00" },
      events: [
        {
          purpose: "marketing",
          granted: true,
          source: "booking",
          recordedBy: null,
          recordedAt: "2027-01-19T09:00:00+00:00",
        },
      ],
    });
    expect(rpc).toHaveBeenCalledWith("customer_consent_history", {
      p_tenant_id: T,
      p_customer_id: C,
    });
  });

  it("records consent from an online booking", async () => {
    adminRpc.mockResolvedValue({ data: true, error: null });
    await expect(recordBookingMarketingConsent(T, C)).resolves.toBe(true);
    expect(adminRpc).toHaveBeenCalledWith("record_booking_marketing_consent", {
      p_tenant_id: T,
      p_appointment_id: C,
    });
  });

  it("writes the business's notice, its address on one line", async () => {
    adminRpc.mockResolvedValue({
      data: {
        legal_name: "Glow Salon LLP",
        display_name: "Glow",
        email: "hello@glow.in",
        phone: null,
        address: { line1: "12 MG Road", city: "Bengaluru", postal_code: "560001", extra: 5 },
        sends_offers: true,
        asks_feedback: false,
      },
      error: null,
    });
    const notice = await getSitePrivacyNotice(T);
    expect(notice).toMatchObject({
      legalName: "Glow Salon LLP",
      displayName: "Glow",
      email: "hello@glow.in",
      phone: null,
      sendsOffers: true,
      asksFeedback: false,
    });
    expect(notice?.address).toContain("12 MG Road");
    expect(notice?.address).toContain("Bengaluru");
  });

  it("has no notice for a business that isn't active", async () => {
    adminRpc.mockResolvedValue({ data: null, error: null });
    await expect(getSitePrivacyNotice(T)).resolves.toBeNull();
  });
});
