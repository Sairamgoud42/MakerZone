import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ TURNSTILE_SECRET_KEY: undefined as string | undefined }));
vi.mock("@/lib/env/server", () => ({ serverEnv: env }));

import { captchaEnabled, verifyCaptcha } from ".";

const SECRET = "1x0000000000000000000000000000000AA";

beforeEach(() => {
  env.TURNSTILE_SECRET_KEY = undefined;
});
afterEach(() => vi.restoreAllMocks());

describe("verifyCaptcha", () => {
  it("checks nothing without a secret", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    expect(captchaEnabled()).toBe(false);
    await expect(verifyCaptcha(undefined)).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a missing token without asking Turnstile", async () => {
    env.TURNSTILE_SECRET_KEY = SECRET;
    const fetchMock = vi.spyOn(globalThis, "fetch");
    await expect(verifyCaptcha(undefined)).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      details: { issues: [{ path: "captchaToken" }] },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("passes the token, secret and IP to siteverify", async () => {
    env.TURNSTILE_SECRET_KEY = SECRET;
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ success: true }));
    await expect(verifyCaptcha("tok", "203.0.113.7")).resolves.toBeUndefined();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    const body = init?.body as URLSearchParams;
    expect(Object.fromEntries(body)).toEqual({
      secret: SECRET,
      response: "tok",
      remoteip: "203.0.113.7",
    });
  });

  it("refuses a token Turnstile rejects", async () => {
    env.TURNSTILE_SECRET_KEY = SECRET;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ success: false, "error-codes": ["timeout-or-duplicate"] }),
    );
    await expect(verifyCaptcha("old")).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("fails as INTERNAL when Turnstile can't be reached", async () => {
    env.TURNSTILE_SECRET_KEY = SECRET;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("down", { status: 502 }));
    await expect(verifyCaptcha("tok")).rejects.toMatchObject({ code: "INTERNAL" });
  });
});
