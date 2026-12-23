import { describe, expect, it } from "vitest";

import {
  customerChannelInputSchema,
  notificationChannelInputSchema,
  notificationPreferenceInputSchema,
} from "./validations";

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
