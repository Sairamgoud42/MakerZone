import { beforeEach, describe, expect, it, vi } from "vitest";

import { logger } from "@/lib/logger";
import { sendEmail } from "@/services/email";

import { dispatchNotifications } from "./dispatcher";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));
vi.mock("@/services/email", () => ({ sendEmail: vi.fn() }));

const base = {
  tenant_id: "t-1",
  event_key: "tenant.welcome",
  payload: { business_name: "Glow" },
  attempts: 1,
  max_attempts: 5,
  recipient_email: "a@example.com",
  template: { subject: "Welcome, {{business_name}}", body: "Open {{app_url}}" },
  branding: { business_name: "Glow", primary_colour: null, email_from_name: null },
};

function respond(claimed: unknown[], failStatus = "queued") {
  rpc.mockImplementation(async (fn: string) => {
    if (fn === "claim_notifications") return { data: claimed, error: null };
    if (fn === "fail_notification") return { data: failStatus, error: null };
    return { data: null, error: null };
  });
}

beforeEach(() => {
  rpc.mockReset();
  vi.mocked(sendEmail).mockReset();
  vi.spyOn(logger, "warn").mockImplementation(() => {});
  vi.spyOn(logger, "error").mockImplementation(() => {});
});

describe("dispatchNotifications", () => {
  it("sends emails and delivers in-app notifications", async () => {
    respond([
      { ...base, id: "n-1", channel: "email" },
      { ...base, id: "n-2", channel: "in_app", payload: { link: "/settings" } },
    ]);
    vi.mocked(sendEmail).mockResolvedValue({ id: "em_1" });

    await expect(dispatchNotifications()).resolves.toEqual({
      claimed: 2,
      sent: 2,
      retrying: 0,
      dead: 0,
    });
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "a@example.com",
        subject: "Welcome, Glow",
        tag: "tenant_welcome",
        fromName: "Glow",
      }),
    );
    expect(rpc).toHaveBeenCalledWith("complete_notification", {
      p_id: "n-1",
      p_provider_message_id: "em_1",
    });
    expect(rpc).toHaveBeenCalledWith("complete_notification", {
      p_id: "n-2",
      p_in_app: { title: "Welcome, Glow", body: expect.any(String), link: "/settings" },
    });
  });

  it("retries a failed send, and keeps going with the batch", async () => {
    respond([
      { ...base, id: "n-1", channel: "email" },
      { ...base, id: "n-2", channel: "email" },
    ]);
    vi.mocked(sendEmail)
      .mockRejectedValueOnce(new Error("resend down"))
      .mockResolvedValue({ id: "em_2" });

    await expect(dispatchNotifications()).resolves.toMatchObject({ sent: 1, retrying: 1 });
    expect(rpc).toHaveBeenCalledWith("fail_notification", {
      p_id: "n-1",
      p_error: "resend down",
      p_permanent: false,
    });
  });

  it("gives up at once when there is no template", async () => {
    respond([{ ...base, id: "n-1", channel: "email", template: null }], "dead");
    await expect(dispatchNotifications()).resolves.toMatchObject({ dead: 1 });
    expect(rpc).toHaveBeenCalledWith(
      "fail_notification",
      expect.objectContaining({ p_permanent: true }),
    );
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("does nothing when nothing is due", async () => {
    respond([]);
    await expect(dispatchNotifications()).resolves.toEqual({
      claimed: 0,
      sent: 0,
      retrying: 0,
      dead: 0,
    });
  });
});
