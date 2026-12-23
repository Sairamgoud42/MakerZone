import { describe, expect, it } from "vitest";

import {
  customerChannelInputSchema,
  notificationChannelInputSchema,
  notificationPreferenceInputSchema,
  notificationTemplateInputSchema,
  platformTemplateInputSchema,
  templateKeySchema,
} from "./validations";

describe("template inputs", () => {
  it("default to English and trim the text", () => {
    expect(notificationTemplateInputSchema.parse({ subject: " Hi ", body: " Hello\n" })).toEqual({
      locale: "en",
      subject: "Hi",
      body: "Hello",
    });
  });

  it("keep a subject on one line and a message non-empty", () => {
    const result = notificationTemplateInputSchema.safeParse({ subject: "A\nB", body: "  " });
    expect(result.error?.issues.map((i) => [i.path.join("."), i.message])).toEqual([
      ["subject", "Keep the subject on one line."],
      ["body", "Write the message."],
    ]);
  });

  it("take an event key and a channel from the address", () => {
    expect(
      templateKeySchema.safeParse({ eventKey: "booking.received", channel: "email" }).success,
    ).toBe(true);
    expect(templateKeySchema.safeParse({ eventKey: "Booking", channel: "email" }).success).toBe(
      false,
    );
  });

  it("treat an empty registration as none, and need a reason", () => {
    const base = { subject: "Hi", body: "Hello", isActive: true, reason: "approved" };
    expect(
      platformTemplateInputSchema.parse({ ...base, providerTemplateId: " " }).providerTemplateId,
    ).toBe(null);
    expect(
      platformTemplateInputSchema.parse({ ...base, providerTemplateId: "appointment_reminder" })
        .providerTemplateId,
    ).toBe("appointment_reminder");
    expect(
      platformTemplateInputSchema.safeParse({ ...base, providerTemplateId: "a b" }).success,
    ).toBe(false);
    expect(
      platformTemplateInputSchema.safeParse({ ...base, providerTemplateId: null, reason: "" })
        .success,
    ).toBe(false);
  });
});

describe("notificationPreferenceInputSchema", () => {
  it("takes an optional event on a channel it is sent on", () => {
    expect(
      notificationPreferenceInputSchema.parse({
        eventKey: "usage.warning",
        channel: "email",
        enabled: false,
      }),
    ).toEqual({ eventKey: "usage.warning", channel: "email", enabled: false });
  });

  it("refuses events that can't be turned off", () => {
    const result = notificationPreferenceInputSchema.safeParse({
      eventKey: "subscription.suspended",
      channel: "email",
      enabled: false,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["eventKey"]);
  });

  it("refuses a channel the event isn't sent on", () => {
    const result = notificationPreferenceInputSchema.safeParse({
      eventKey: "booking.online",
      channel: "email",
      enabled: false,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        path: ["channel"],
        message: "These messages aren't sent that way.",
      }),
    ]);
  });
});

describe("channel inputs", () => {
  it("are email, SMS or WhatsApp for customers, never in-app", () => {
    expect(
      notificationChannelInputSchema.safeParse({ channel: "sms", enabled: true }).success,
    ).toBe(true);
    expect(
      notificationChannelInputSchema.safeParse({ channel: "in_app", enabled: true }).success,
    ).toBe(false);
    expect(
      customerChannelInputSchema.safeParse({ channel: "whatsapp", accepted: true }).success,
    ).toBe(true);
    expect(customerChannelInputSchema.safeParse({ channel: "whatsapp" }).success).toBe(false);
  });
});
