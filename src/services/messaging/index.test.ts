import { beforeEach, describe, expect, it, vi } from "vitest";

import { logger } from "@/lib/logger";

const env = vi.hoisted(() => ({
  NODE_ENV: "development",
  MSG91_AUTH_KEY: undefined as string | undefined,
  WHATSAPP_ACCESS_TOKEN: undefined as string | undefined,
  WHATSAPP_PHONE_NUMBER_ID: undefined as string | undefined,
}));
vi.mock("@/lib/env/server", () => ({ serverEnv: env }));

import { getSmsProvider, getWhatsAppProvider, sendSms, sendWhatsApp } from ".";

const sms = { to: "+919876543210", templateId: "tpl_1", variables: {}, text: "Hi Asha" };
const whatsapp = {
  to: "+919876543210",
  template: "appointment_reminder",
  language: "en",
  parameters: ["Asha"],
  text: "Hi Asha",
};

beforeEach(() => {
  Object.assign(env, {
    NODE_ENV: "development",
    MSG91_AUTH_KEY: undefined,
    WHATSAPP_ACCESS_TOKEN: undefined,
    WHATSAPP_PHONE_NUMBER_ID: undefined,
  });
});

describe("messaging providers", () => {
  it("are configured by their keys", () => {
    expect(getSmsProvider()).toBeNull();
    expect(getWhatsAppProvider()).toBeNull();

    env.MSG91_AUTH_KEY = "msg91-auth-key";
    env.WHATSAPP_ACCESS_TOKEN = "EAAG-access-token";
    expect(getSmsProvider()?.name).toBe("msg91");
    expect(getWhatsAppProvider()).toBeNull();
    env.WHATSAPP_PHONE_NUMBER_ID = "106540352242922";
    expect(getWhatsAppProvider()?.name).toBe("meta");
  });

  it("write the message to the log in development when not configured", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    await expect(sendSms(sms)).resolves.toEqual({ id: null });
    await expect(sendWhatsApp(whatsapp)).resolves.toEqual({ id: null });
    expect(info).toHaveBeenCalledWith(
      expect.stringContaining("SMS not sent"),
      expect.objectContaining({ to: "+919876543210", text: "Hi Asha" }),
    );
    expect(info).toHaveBeenCalledWith(
      expect.stringContaining("WhatsApp not sent"),
      expect.objectContaining({ text: "Hi Asha" }),
    );
  });

  it("fail elsewhere when not configured", async () => {
    env.NODE_ENV = "production";
    await expect(sendSms(sms)).rejects.toMatchObject({ code: "INTERNAL" });
    await expect(sendWhatsApp(whatsapp)).rejects.toMatchObject({ code: "INTERNAL" });
  });

  it("send through the provider when configured", async () => {
    env.MSG91_AUTH_KEY = "msg91-auth-key";
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ type: "success", message: "req_1" }));
    await expect(sendSms(sms)).resolves.toEqual({ id: "req_1" });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
