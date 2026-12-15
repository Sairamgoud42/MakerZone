import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/errors";
import { receiveRazorpayWebhook } from "@/modules/subscriptions/server";

import { POST } from "./route";

vi.mock("@/modules/subscriptions/server", () => ({ receiveRazorpayWebhook: vi.fn() }));

const BODY = '{"entity":"event","event":"subscription.charged","payload":{}}';
const post = (body: string = BODY, headers: Record<string, string> = {}) =>
  POST(
    new Request("http://app.localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: { "content-type": "application/json", "x-razorpay-signature": "sig", ...headers },
      body,
    }),
    undefined,
  );

beforeEach(() => {
  vi.mocked(receiveRazorpayWebhook).mockReset();
});

describe("POST /api/webhooks/razorpay", () => {
  it("passes the raw body and headers on, and acknowledges", async () => {
    vi.mocked(receiveRazorpayWebhook).mockReturnValue(
      Promise.resolve({
        eventId: "evt_1",
        type: "subscription.charged",
        status: "processed",
        duplicate: false,
      }),
    );
    const res = await post();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, duplicate: false });
    const [body, headers] = vi.mocked(receiveRazorpayWebhook).mock.calls[0]!;
    expect(body).toBe(BODY);
    expect(headers.get("x-razorpay-signature")).toBe("sig");
  });

  it("is 404 when no webhook secret is set", async () => {
    vi.mocked(receiveRazorpayWebhook).mockReturnValue(null);
    expect((await post()).status).toBe(404);
  });

  it("answers 401 for a bad signature and 500 when handling failed (Razorpay retries)", async () => {
    vi.mocked(receiveRazorpayWebhook).mockReturnValueOnce(
      Promise.reject(new AppError("UNAUTHENTICATED", { message: "bad signature" })),
    );
    expect((await post()).status).toBe(401);
    vi.mocked(receiveRazorpayWebhook).mockReturnValueOnce(
      Promise.reject(new AppError("INTERNAL", { message: "handler failed" })),
    );
    expect((await post()).status).toBe(500);
  });

  it("refuses a body far larger than any event, without reading on", async () => {
    const res = await post(`{"pad":"${"x".repeat(300 * 1024)}"}`);
    expect(res.status).toBe(422);
    expect(receiveRazorpayWebhook).not.toHaveBeenCalled();
  });

  it("isn't refused as cross-site: Razorpay sends no Origin", async () => {
    vi.mocked(receiveRazorpayWebhook).mockReturnValue(
      Promise.resolve({ eventId: "e", type: "t", status: "ignored", duplicate: true }),
    );
    const res = await post(BODY, {});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, duplicate: true });
  });
});
