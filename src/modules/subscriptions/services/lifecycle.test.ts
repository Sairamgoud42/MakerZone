import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));

import type { ProviderEvent, ProviderSubscription } from "@/services/payments";

import {
  SUBSCRIPTION_EVENTS,
  applySubscriptionEvent,
  runSubscriptionLifecycle,
  subscriptionEventHandler,
} from "./lifecycle";
import { WEBHOOK_HANDLERS } from "./webhooks";

const SUBSCRIPTION = {
  id: "sub_1",
  status: "pending",
  planId: "plan_1",
  currentStart: new Date("2027-01-01T00:00:00Z"),
  currentEnd: new Date("2027-02-01T00:00:00Z"),
  chargeAt: null,
  shortUrl: null,
  paidCount: 1,
  totalCount: 120,
  notes: {},
} satisfies ProviderSubscription;
const SENT_AT = new Date("2027-02-01T06:00:00Z");
const event = (overrides: Partial<ProviderEvent> = {}): ProviderEvent => ({
  id: "evt_1",
  type: "subscription.pending",
  createdAt: SENT_AT,
  subscription: SUBSCRIPTION,
  payment: null,
  payload: {},
  ...overrides,
});
const handler = subscriptionEventHandler();

beforeEach(() => rpc.mockReset());

describe("applySubscriptionEvent", () => {
  it("sends the event with the time Razorpay sent it", async () => {
    rpc.mockResolvedValue({
      data: {
        status: "applied",
        tenant_id: "t-1",
        subscription_id: "s-1",
        from: "active",
        to: "past_due",
      },
      error: null,
    });
    await expect(applySubscriptionEvent("razorpay", "sub_1", "pending", SENT_AT)).resolves.toEqual({
      status: "applied",
      tenant_id: "t-1",
      subscription_id: "s-1",
      from: "active",
      to: "past_due",
    });
    expect(rpc).toHaveBeenCalledWith("apply_subscription_event", {
      p_provider: "razorpay",
      p_provider_subscription_id: "sub_1",
      p_event: "pending",
      p_event_at: "2027-02-01T06:00:00.000Z",
    });
  });

  it("passes database errors on", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "timeout" } });
    await expect(
      applySubscriptionEvent("razorpay", "sub_1", "pending", SENT_AT),
    ).rejects.toMatchObject({ code: "INTERNAL" });
  });
});

describe("subscriptionEventHandler", () => {
  it.each([
    ["subscription.pending", "pending"],
    ["subscription.halted", "halted"],
    ["subscription.cancelled", "cancelled"],
    ["subscription.completed", "completed"],
  ])("applies %s as %s", async (type, kind) => {
    rpc.mockResolvedValue({ data: { status: "applied" }, error: null });
    await expect(handler(event({ type }))).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledWith(
      "apply_subscription_event",
      expect.objectContaining({ p_event: kind, p_provider_subscription_id: "sub_1" }),
    );
  });

  it.each(["ignored", "stale", "unknown"])(
    "marks the webhook ignored when it is %s",
    async (status) => {
      rpc.mockResolvedValue({ data: { status }, error: null });
      await expect(handler(event())).resolves.toBe("ignored");
    },
  );

  it("ignores an event without a subscription, without asking the database", async () => {
    await expect(handler(event({ subscription: null }))).resolves.toBe("ignored");
    await expect(handler(event({ type: "subscription.paused" }))).resolves.toBe("ignored");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("fails when the database does, so Razorpay sends it again", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "timeout" } });
    await expect(handler(event())).rejects.toBeDefined();
  });

  it("is the handler of each of those events", () => {
    for (const type of Object.keys(SUBSCRIPTION_EVENTS)) {
      expect(WEBHOOK_HANDLERS[type], type).toBeTypeOf("function");
    }
    expect(WEBHOOK_HANDLERS["subscription.charged"]).toBeTypeOf("function");
  });
});

describe("runSubscriptionLifecycle", () => {
  it("runs the job now, or at a given time", async () => {
    rpc.mockResolvedValue({ data: { moved: 2, reminded: 4 }, error: null });
    await expect(runSubscriptionLifecycle()).resolves.toEqual({ moved: 2, reminded: 4 });
    expect(rpc).toHaveBeenLastCalledWith("run_subscription_lifecycle", {});

    await runSubscriptionLifecycle(new Date("2027-03-01T00:00:00Z"));
    expect(rpc).toHaveBeenLastCalledWith("run_subscription_lifecycle", {
      p_now: "2027-03-01T00:00:00.000Z",
    });
  });

  it("passes database errors on", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "timeout" } });
    await expect(runSubscriptionLifecycle()).rejects.toBeDefined();
  });
});
