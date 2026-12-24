import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const verifyKeys = vi.hoisted(() => vi.fn());
const getCollectionAccount = vi.hoisted(() => vi.fn(() => ({ verifyKeys })));
vi.mock("@/services/payments", async (original) => ({
  ...(await original<typeof import("@/services/payments")>()),
  getCollectionAccount,
}));
vi.mock("@/services/rate-limit", () => ({ takeRateLimits: vi.fn() }));

import { PaymentProviderError } from "@/services/payments";
import { takeRateLimits } from "@/services/rate-limit";
import type { Database } from "@/types/database";

import {
  connectPaymentAccount,
  disconnectPaymentAccount,
  getPaymentAccount,
} from "./payment-account";

const T = "t-1";
const KEYS = { keyId: "rzp_test_glow01", keySecret: "secret-1" };
const ROW = {
  provider: "razorpay",
  key_id: "rzp_test_glow01",
  connected_at: "2030-01-07T10:00:00Z",
};

const rpc = vi.fn();
const maybeSingle = vi.fn();
const query = { select: vi.fn(() => query), eq: vi.fn(() => query), maybeSingle };
const client = { rpc, from: vi.fn(() => query) } as unknown as SupabaseClient<Database>;

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: null, error: null });
  maybeSingle.mockReset().mockResolvedValue({ data: ROW, error: null });
  verifyKeys.mockReset().mockResolvedValue(true);
  vi.mocked(takeRateLimits).mockReset().mockResolvedValue(undefined);
});

describe("getPaymentAccount", () => {
  it("gives the key id and its mode, never the secret", async () => {
    await expect(getPaymentAccount(client, T)).resolves.toEqual({
      provider: "razorpay",
      keyId: "rzp_test_glow01",
      mode: "test",
      connectedAt: "2030-01-07T10:00:00Z",
    });
    expect(query.select).toHaveBeenCalledWith("provider, key_id, connected_at");
    maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(getPaymentAccount(client, T)).resolves.toBeNull();
  });
});

describe("connectPaymentAccount", () => {
  it("tries the keys with Razorpay, then saves them", async () => {
    await expect(connectPaymentAccount(client, T, KEYS)).resolves.toMatchObject({
      keyId: "rzp_test_glow01",
    });
    expect(getCollectionAccount).toHaveBeenCalledWith(KEYS);
    expect(rpc).toHaveBeenCalledWith("connect_payment_account", {
      p_tenant_id: T,
      p_key_id: "rzp_test_glow01",
      p_key_secret: "secret-1",
    });
    expect(takeRateLimits).toHaveBeenCalledWith([
      { bucket: "payment_account.verify", key: T, windowSeconds: 3600, max: 10 },
    ]);
  });

  it("saves nothing Razorpay refuses, or when it can't be reached", async () => {
    verifyKeys.mockResolvedValue(false);
    await expect(connectPaymentAccount(client, T, KEYS)).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      details: { issues: [{ path: "keySecret" }] },
    });
    verifyKeys.mockRejectedValue(
      new PaymentProviderError("razorpay", 0, { code: "NETWORK_ERROR" }),
    );
    await expect(connectPaymentAccount(client, T, KEYS)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("shows the database's field problems on their fields", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: {
        code: "22023",
        message: "key_id: enter the key id from Razorpay (rzp_live_… or rzp_test_…)",
      },
    });
    await expect(connectPaymentAccount(client, T, KEYS)).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      details: {
        issues: [
          { path: "keyId", message: "Enter the key id from Razorpay (rzp_live_… or rzp_test_…)." },
        ],
      },
    });
  });
});

describe("disconnectPaymentAccount", () => {
  it("says why it can't, and when there is none", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "MZ008", message: "the booking rules ask for deposits: turn them off first" },
    });
    await expect(disconnectPaymentAccount(client, T)).rejects.toMatchObject({
      code: "CONFLICT",
      message: "The booking rules ask for deposits: turn them off first.",
    });
    rpc.mockResolvedValue({
      data: null,
      error: { code: "P0002", message: "no Razorpay account is connected" },
    });
    await expect(disconnectPaymentAccount(client, T)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(rpc).toHaveBeenCalledWith("disconnect_payment_account", { p_tenant_id: T });
  });
});
