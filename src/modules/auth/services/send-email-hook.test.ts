import { createHmac } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { logger } from "@/lib/logger";
import { getAuthEmailBranding } from "@/modules/tenants/server";
import { sendEmail } from "@/services/email";

import { handleSendEmailHook } from "./send-email-hook";

const KEY = Buffer.from("the send email hook key");
const env = vi.hoisted(() => ({ secret: undefined as string | undefined }));

vi.mock("@/lib/env/server", () => ({
  serverEnv: {
    get SUPABASE_AUTH_EMAIL_HOOK_SECRET() {
      return env.secret;
    },
  },
}));
vi.mock("@/lib/env/public", () => ({
  publicEnv: {
    NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
    NEXT_PUBLIC_APP_URL: "https://app.makerzone.in",
  },
}));
vi.mock("@/modules/tenants/server", () => ({
  getAuthEmailBranding: vi.fn(),
  emailLogoUrl: (b: { slug: string; logoVersion: string | null }) =>
    b.logoVersion
      ? `https://app.makerzone.in/api/branding/${b.slug}/logo?v=${b.logoVersion}`
      : null,
}));
vi.mock("@/services/email", async (original) => ({
  ...(await original<typeof import("@/services/email")>()),
  sendEmail: vi.fn(),
}));

function call(body: string, { key = KEY, at = Date.now() } = {}) {
  const id = "msg_1";
  const timestamp = String(Math.floor(at / 1000));
  const signature = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return handleSendEmailHook(
    body,
    new Headers({
      "webhook-id": id,
      "webhook-timestamp": timestamp,
      "webhook-signature": `v1,${signature}`,
    }),
  );
}

const recovery = (redirectTo: string) =>
  JSON.stringify({
    user: { id: "u-1", email: "asha@example.com" },
    email_data: {
      email_action_type: "recovery",
      token: "123456",
      token_hash: "pkce_hash",
      redirect_to: redirectTo,
      site_url: "https://app.makerzone.in",
      token_new: "",
      token_hash_new: "",
    },
  });
const BRANDED = recovery(
  "https://app.makerzone.in/auth/confirm?next=/reset-password&business=glow",
);

beforeEach(() => {
  env.secret = `v1,whsec_${KEY.toString("base64")}`;
  vi.mocked(sendEmail).mockReset().mockResolvedValue({ id: "em_1" });
  vi.mocked(getAuthEmailBranding).mockReset().mockResolvedValue(null);
  vi.spyOn(logger, "info").mockImplementation(() => {});
});

describe("handleSendEmailHook", () => {
  it("is off without the secret", async () => {
    env.secret = undefined;
    await expect(call(BRANDED)).resolves.toBeNull();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("refuses a call that isn't signed with the secret, or is old", async () => {
    await expect(call(BRANDED, { key: Buffer.from("someone else") })).resolves.toMatchObject({
      ok: false,
      status: 401,
    });
    await expect(call(BRANDED, { at: Date.now() - 10 * 60_000 })).resolves.toMatchObject({
      status: 401,
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("refuses a body that isn't a hook payload", async () => {
    await expect(call("not json")).resolves.toMatchObject({ ok: false, status: 400 });
    await expect(call('{"user":{}}')).resolves.toMatchObject({ ok: false, status: 400 });
  });

  it("sends MakerZone's email when no business is named", async () => {
    await expect(
      call(recovery("https://app.makerzone.in/auth/confirm?next=/reset-password")),
    ).resolves.toEqual({ ok: true, sent: 1, branded: false });
    expect(getAuthEmailBranding).not.toHaveBeenCalled();
    const sent = vi.mocked(sendEmail).mock.calls[0][0];
    expect(sent).toMatchObject({ to: "asha@example.com", subject: "Reset your password" });
    expect(sent.fromName).toBeUndefined();
    expect(sent.text).toContain(
      "https://abc.supabase.co/auth/v1/verify?token=pkce_hash&type=recovery",
    );
  });

  it("brands it for the business's own team", async () => {
    vi.mocked(getAuthEmailBranding).mockResolvedValue({
      tenantId: "t-1",
      slug: "glow",
      name: "Glow Spa",
      emailFromName: "Glow Spa Team",
      primaryColour: "#0f766e",
      logoVersion: "0123456789ab",
    });
    await expect(call(BRANDED)).resolves.toEqual({ ok: true, sent: 1, branded: true });
    expect(getAuthEmailBranding).toHaveBeenCalledWith("glow", "u-1");
    const sent = vi.mocked(sendEmail).mock.calls[0][0];
    expect(sent.fromName).toBe("Glow Spa Team");
    expect(sent.html).toContain("Glow Spa");
    expect(sent.html).toContain("https://app.makerzone.in/api/branding/glow/logo?v=0123456789ab");
  });

  it("doesn't brand it for anyone else (the business says no), nor for a malformed name", async () => {
    await expect(call(BRANDED)).resolves.toMatchObject({ branded: false });
    await call(recovery("https://app.makerzone.in/auth/confirm?business=Not%20A%20Slug"));
    expect(getAuthEmailBranding).toHaveBeenCalledTimes(1);
  });

  it("still sends, as MakerZone's, when the branding can't be read", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => {});
    vi.mocked(getAuthEmailBranding).mockRejectedValue(new Error("db down"));
    await expect(call(BRANDED)).resolves.toEqual({ ok: true, sent: 1, branded: false });
  });

  it("answers 500 when the email can't be sent", async () => {
    vi.spyOn(logger, "error").mockImplementation(() => {});
    vi.mocked(sendEmail).mockRejectedValue(new Error("resend down"));
    await expect(call(BRANDED)).resolves.toMatchObject({ ok: false, status: 500 });
  });
});
