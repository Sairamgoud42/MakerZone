import { beforeEach, describe, expect, it, vi } from "vitest";

import { logger } from "@/lib/logger";

const env = vi.hoisted(() => ({
  NODE_ENV: "development",
  RESEND_API_KEY: undefined as string | undefined,
  EMAIL_FROM: undefined as string | undefined,
}));
vi.mock("@/lib/env/server", () => ({ serverEnv: env }));

import { escapeHtml, sendEmail, withFromName } from ".";

const message = { to: "n@example.com", subject: "Hi", html: "<p>Hi</p>", text: "Hi" };

beforeEach(() => {
  Object.assign(env, { NODE_ENV: "development", RESEND_API_KEY: undefined, EMAIL_FROM: undefined });
});

describe("sendEmail", () => {
  it("logs the email in development when Resend is not configured", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    await expect(sendEmail(message)).resolves.toEqual({ id: null });
    expect(info).toHaveBeenCalledWith(
      expect.stringContaining("not sent"),
      expect.objectContaining({ to: "n@example.com" }),
    );
  });

  it("fails outside development when Resend is not configured", async () => {
    env.NODE_ENV = "production";
    await expect(sendEmail(message)).rejects.toMatchObject({ code: "INTERNAL" });
  });

  it("sends through Resend with the key and sender", async () => {
    Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "MakerZone <hi@example.com>" });
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ id: "em_1" }));

    await expect(sendEmail({ ...message, tag: "invitation" })).resolves.toEqual({ id: "em_1" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer re_test");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      from: "MakerZone <hi@example.com>",
      to: ["n@example.com"],
      tags: [{ name: "category", value: "invitation" }],
    });
  });

  it("reports a Resend error", async () => {
    Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "x@example.com" });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("bad", { status: 422 }));
    await expect(sendEmail(message)).rejects.toMatchObject({ code: "INTERNAL" });
  });
});

describe("escapeHtml", () => {
  it("escapes markup", () => {
    expect(escapeHtml(`<b>"Tom & Jerry's"</b>`)).toBe(
      "&lt;b&gt;&quot;Tom &amp; Jerry&#39;s&quot;&lt;/b&gt;",
    );
  });
});

describe("withFromName", () => {
  it("swaps the display name and keeps the address", () => {
    expect(withFromName("MakerZone <hi@makerzone.in>", "Glow Salon")).toBe(
      "Glow Salon <hi@makerzone.in>",
    );
    expect(withFromName("hi@makerzone.in", "Glow")).toBe("Glow <hi@makerzone.in>");
    expect(withFromName("MakerZone <hi@makerzone.in>", undefined)).toBe(
      "MakerZone <hi@makerzone.in>",
    );
  });

  it("strips characters that could change the header", () => {
    expect(withFromName("hi@makerzone.in", 'Evil" <x@y.com>,\r\nBcc: z')).toBe(
      "Evil x@y.comBcc: z <hi@makerzone.in>",
    );
  });
});
