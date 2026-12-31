import { beforeEach, describe, expect, it, vi } from "vitest";

import { logger } from "@/lib/logger";
import { findSiteBySlug } from "@/modules/tenants/server";
import { sendEmail } from "@/services/email";
import { MessagingProviderError, sendSms, sendWhatsApp } from "@/services/messaging";

import { dispatchNotifications, siteUrl, unsubscribeLinks } from "./dispatcher";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));
vi.mock("@/services/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/modules/tenants/server", () => ({
  findSiteBySlug: vi.fn(),
  emailLogoUrl: (site: { slug: string; logoVersion: string | null }) =>
    site.logoVersion
      ? `https://app.test/api/branding/${site.slug}/logo?v=${site.logoVersion}`
      : null,
}));
vi.mock("@/services/messaging", async () => ({
  ...(await vi.importActual<typeof import("@/services/messaging/types")>(
    "@/services/messaging/types",
  )),
  sendSms: vi.fn(),
  sendWhatsApp: vi.fn(),
}));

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

function respond(
  claimed: unknown[],
  failStatus = "queued",
  charge: Record<string, unknown> = { charged: true, to: "allowance" },
) {
  rpc.mockImplementation(async (fn: string) => {
    if (fn === "claim_notifications") return { data: claimed, error: null };
    if (fn === "charge_message") return { data: charge, error: null };
    if (fn === "fail_notification") return { data: failStatus, error: null };
    return { data: null, error: null };
  });
}

beforeEach(() => {
  rpc.mockReset();
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendSms).mockReset();
  vi.mocked(sendWhatsApp).mockReset();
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

  const message = {
    ...base,
    event_key: "appointment.reminder",
    recipient_email: null,
    recipient_phone: "+919876543210",
    payload: { customer_name: "Asha", time: "10:30 AM" },
  };
  const reminder = (providerTemplateId: string | null, locale = "en") => ({
    subject: "Appointment reminder",
    body: "Hi {{customer_name}}, {{business_name}} at {{time}}. Bye {{customer_name}}.",
    locale,
    provider_template_id: providerTemplateId,
  });

  it("sends SMS and WhatsApp with the templates registered with the providers", async () => {
    respond([
      { ...message, id: "n-1", channel: "sms", template: reminder("65f1c0ffee") },
      {
        ...message,
        id: "n-2",
        channel: "whatsapp",
        template: reminder("appointment_reminder", "en-IN"),
      },
    ]);
    vi.mocked(sendSms).mockResolvedValue({ id: "req_1" });
    vi.mocked(sendWhatsApp).mockResolvedValue({ id: "wamid.1" });

    await expect(dispatchNotifications()).resolves.toMatchObject({ sent: 2, dead: 0 });
    expect(sendSms).toHaveBeenCalledWith({
      to: "+919876543210",
      templateId: "65f1c0ffee",
      variables: { customer_name: "Asha", business_name: "Glow", time: "10:30 AM" },
      text: "Hi Asha, Glow at 10:30 AM. Bye Asha.",
    });
    expect(sendWhatsApp).toHaveBeenCalledWith({
      to: "+919876543210",
      template: "appointment_reminder",
      language: "en_IN",
      parameters: ["Asha", "Glow", "10:30 AM"],
      text: "Hi Asha, Glow at 10:30 AM. Bye Asha.",
    });
    expect(rpc).toHaveBeenCalledWith("complete_notification", {
      p_id: "n-1",
      p_provider_message_id: "req_1",
    });
    expect(rpc).toHaveBeenCalledWith("complete_notification", {
      p_id: "n-2",
      p_provider_message_id: "wamid.1",
    });
    // Each was paid for first (Task 10.5).
    expect(rpc).toHaveBeenCalledWith("charge_message", { p_notification_id: "n-1" });
    expect(rpc).toHaveBeenCalledWith("charge_message", { p_notification_id: "n-2" });
  });

  it("doesn't send what the business can't pay for", async () => {
    respond([{ ...message, id: "n-1", channel: "sms", template: reminder("65f1c0ffee") }], "dead", {
      charged: false,
      reason: "allowance",
    });
    await expect(dispatchNotifications()).resolves.toMatchObject({ sent: 0, dead: 1 });
    expect(sendSms).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("fail_notification", {
      p_id: "n-1",
      p_error: "SMS is paused: this month's SMS messages are used up and there are no credits left",
      p_permanent: true,
    });

    respond(
      [{ ...message, id: "n-2", channel: "whatsapp", template: reminder("appointment_reminder") }],
      "dead",
      { charged: false, reason: "subscription" },
    );
    await dispatchNotifications();
    expect(sendWhatsApp).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("fail_notification", {
      p_id: "n-2",
      p_error: "WhatsApp is paused: the business's subscription isn't active",
      p_permanent: true,
    });
  });

  it("gives up at once without a phone number or a registered template", async () => {
    respond(
      [
        { ...message, id: "n-1", channel: "sms", recipient_phone: null, template: reminder("t") },
        { ...message, id: "n-2", channel: "whatsapp", template: reminder(null) },
      ],
      "dead",
    );

    await expect(dispatchNotifications()).resolves.toMatchObject({ dead: 2 });
    expect(rpc).toHaveBeenCalledWith("fail_notification", {
      p_id: "n-1",
      p_error: "the recipient has no phone number",
      p_permanent: true,
    });
    expect(rpc).toHaveBeenCalledWith("fail_notification", {
      p_id: "n-2",
      p_error:
        "the WhatsApp template for appointment.reminder is not registered with the provider yet",
      p_permanent: true,
    });
    expect(sendSms).not.toHaveBeenCalled();
    expect(sendWhatsApp).not.toHaveBeenCalled();
    // Nothing is charged for a message that can't be sent anyway.
    expect(rpc).not.toHaveBeenCalledWith("charge_message", expect.anything());
  });

  it("gives up when a provider refuses the message for good, and retries otherwise", async () => {
    respond([
      { ...message, id: "n-1", channel: "sms", template: reminder("t") },
      { ...message, id: "n-2", channel: "whatsapp", template: reminder("appointment_reminder") },
    ]);
    vi.mocked(sendSms).mockRejectedValue(
      new MessagingProviderError("msg91", 400, { message: "Bad number", permanent: true }),
    );
    vi.mocked(sendWhatsApp).mockRejectedValue(
      new MessagingProviderError("meta", 400, { code: "130429", permanent: false }),
    );

    await dispatchNotifications();
    expect(rpc).toHaveBeenCalledWith("fail_notification", {
      p_id: "n-1",
      p_error: "Bad number",
      p_permanent: true,
    });
    expect(rpc).toHaveBeenCalledWith("fail_notification", {
      p_id: "n-2",
      p_error: "meta answered 400",
      p_permanent: false,
    });
  });

  it("links to the business's own site", async () => {
    expect(siteUrl("glow")).toMatch(/^https?:\/\/glow\.[a-z0-9.-]+(:\d+)?$/);
    respond([
      {
        ...base,
        id: "n-1",
        channel: "email",
        event_key: "appointment.feedback_request",
        payload: { token: "abc" },
        template: { subject: "How was it?", body: "Rate it: {{site_url}}/feedback/{{token}}" },
        branding: { ...base.branding, slug: "glow" },
      },
    ]);
    vi.mocked(sendEmail).mockResolvedValue({ id: "em_1" });
    await dispatchNotifications();
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ text: `Rate it: ${siteUrl("glow")}/feedback/abc` }),
    );
  });

  it("adds the unsubscribe link and one-click headers to marketing (Task 12.8)", async () => {
    vi.mocked(findSiteBySlug).mockResolvedValue(null);
    const token = "A".repeat(32);
    respond([
      {
        ...base,
        id: "n-1",
        channel: "email",
        event_key: "customer.birthday",
        payload: { unsubscribe_token: token },
        template: { subject: "Happy birthday", body: "From {{business_name}}" },
        branding: { ...base.branding, slug: "glow" },
      },
      {
        ...base,
        id: "n-2",
        channel: "sms",
        event_key: "customer.birthday",
        recipient_phone: "+919800000001",
        payload: { unsubscribe_token: token },
        template: { ...reminder("dlt-1"), body: "Stop: {{unsubscribe_url}}" },
        branding: { ...base.branding, slug: "glow" },
      },
    ]);
    vi.mocked(sendEmail).mockResolvedValue({ id: "em_1" });
    vi.mocked(sendSms).mockResolvedValue({ id: "sms_1" });
    await dispatchNotifications();

    const page = `${siteUrl("glow")}/unsubscribe/${token}`;
    expect(unsubscribeLinks("glow", token)).toEqual({
      page,
      oneClick: `${siteUrl("glow")}/api/public/unsubscribe/${token}`,
    });
    const email = vi.mocked(sendEmail).mock.calls[0][0];
    expect(email.text).toContain(`Unsubscribe or choose what you get: ${page}`);
    expect(email.headers).toEqual({
      "List-Unsubscribe": `<${siteUrl("glow")}/api/public/unsubscribe/${token}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    expect(vi.mocked(sendSms).mock.calls[0][0]).toMatchObject({
      variables: { unsubscribe_url: page },
      text: `Stop: ${page}`,
    });
  });

  it("adds nothing to other messages, nor for a malformed token", async () => {
    expect(unsubscribeLinks("glow", "short")).toBeNull();
    expect(unsubscribeLinks(null, "A".repeat(32))).toBeNull();
    respond([{ ...base, id: "n-1", channel: "email" }]);
    vi.mocked(sendEmail).mockResolvedValue({ id: "em_1" });
    await dispatchNotifications();
    const email = vi.mocked(sendEmail).mock.calls[0][0];
    expect(email.headers).toBeUndefined();
    expect(email.text).not.toContain("Unsubscribe");
  });

  it("shows the business's logo when it has one (Task 12.5)", async () => {
    vi.mocked(findSiteBySlug).mockResolvedValue({
      slug: "glow",
      logoVersion: "0123456789ab",
    } as Awaited<ReturnType<typeof findSiteBySlug>>);
    respond([
      { ...base, id: "n-1", channel: "email", branding: { ...base.branding, slug: "glow" } },
    ]);
    vi.mocked(sendEmail).mockResolvedValue({ id: "em_1" });
    await dispatchNotifications();
    expect(findSiteBySlug).toHaveBeenCalledWith("glow");
    expect(vi.mocked(sendEmail).mock.calls[0][0].html).toContain(
      '<img src="https://app.test/api/branding/glow/logo?v=0123456789ab"',
    );
  });

  it("still sends when the logo can't be looked up", async () => {
    vi.mocked(findSiteBySlug).mockRejectedValue(new Error("db down"));
    respond([
      { ...base, id: "n-1", channel: "email", branding: { ...base.branding, slug: "glow" } },
    ]);
    vi.mocked(sendEmail).mockResolvedValue({ id: "em_1" });
    await expect(dispatchNotifications()).resolves.toMatchObject({ sent: 1 });
    expect(vi.mocked(sendEmail).mock.calls[0][0].html).not.toContain("<img");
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
