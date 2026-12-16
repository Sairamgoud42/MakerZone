import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));

import type { PaymentProvider } from "@/services/payments";

import { cancelQuietly, stopRenewal } from "./provider-subscriptions";

const cancelSubscription = vi.fn<PaymentProvider["cancelSubscription"]>();
const provider = { name: "razorpay", cancelSubscription } as unknown as PaymentProvider;
const TARGET = { subscriptionId: "s-1", providerSubscriptionId: "sub_1", tenantId: "t-1" };

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: null, error: null });
  cancelSubscription.mockReset().mockResolvedValue({} as never);
});

describe("cancelQuietly", () => {
  it("cancels each subscription now", async () => {
    await cancelQuietly(provider, ["sub_A", "sub_B"]);
    expect(cancelSubscription).toHaveBeenCalledWith("sub_A", { atCycleEnd: false });
    expect(cancelSubscription).toHaveBeenCalledWith("sub_B", { atCycleEnd: false });
  });

  it("carries on past one that fails", async () => {
    cancelSubscription.mockRejectedValueOnce(new Error("already cancelled"));
    await expect(cancelQuietly(provider, ["sub_A", "sub_B"])).resolves.toBeUndefined();
    expect(cancelSubscription).toHaveBeenCalledTimes(2);
  });
});

describe("stopRenewal", () => {
  it("tells the provider to stop at the cycle end, then records it", async () => {
    await expect(stopRenewal(provider, TARGET)).resolves.toBe(true);
    expect(cancelSubscription).toHaveBeenCalledWith("sub_1", { atCycleEnd: true });
    expect(rpc).toHaveBeenCalledWith("mark_provider_cancel_requested", {
      p_subscription_id: "s-1",
      p_provider_subscription_id: "sub_1",
    });
  });

  it("records nothing when the provider refuses (the hourly job asks again)", async () => {
    cancelSubscription.mockRejectedValue(new Error("Razorpay is down"));
    await expect(stopRenewal(provider, TARGET)).resolves.toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("says so when it can't be recorded", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "40001", message: "serialization" } });
    await expect(stopRenewal(provider, TARGET)).resolves.toBe(false);
  });
});
