import { describe, expect, it } from "vitest";

import { EnvError, parseEnv, serverEnvSchema, validateEnv } from "./schema";

const valid = {
  NEXT_PUBLIC_SUPABASE_URL: "https://abcdefgh.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_abc",
  SUPABASE_SECRET_KEY: "sb_secret_abc",
};

describe("validateEnv", () => {
  it("accepts a complete environment", () => {
    expect(() => validateEnv(valid)).not.toThrow();
  });

  it("accepts the local Supabase stack over http", () => {
    expect(() =>
      validateEnv({ ...valid, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" }),
    ).not.toThrow();
  });

  it("lists every problem in one error", () => {
    const run = () =>
      validateEnv({
        NEXT_PUBLIC_SUPABASE_URL: "not-a-url",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "  ",
        SUPABASE_SECRET_KEY: "sb_publishable_wrong",
      });

    expect(run).toThrow(EnvError);
    expect(run).toThrow(/NEXT_PUBLIC_SUPABASE_URL must be an http\(s\) URL/);
    expect(run).toThrow(/NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is required/);
    expect(run).toThrow(/SUPABASE_SECRET_KEY must be a secret key/);
  });

  it("refuses NEXT_PUBLIC_ names that look like secrets", () => {
    expect(() => validateEnv({ ...valid, NEXT_PUBLIC_STRIPE_SECRET_KEY: "x" })).toThrow(
      /NEXT_PUBLIC_STRIPE_SECRET_KEY/,
    );
    expect(() => validateEnv({ ...valid, NEXT_PUBLIC_DB_PASSWORD: "x" })).toThrow(EnvError);
  });

  it("allows ordinary public names", () => {
    expect(() => validateEnv({ ...valid, NEXT_PUBLIC_MAPBOX_TOKEN: "pk.x" })).not.toThrow();
  });

  it("takes the Razorpay key id and secret together, or neither", () => {
    const keys = {
      RAZORPAY_KEY_ID: "rzp_test_1DP5mmOlF5G5ag",
      RAZORPAY_KEY_SECRET: "s".repeat(24),
    };
    expect(() => validateEnv({ ...valid, ...keys })).not.toThrow();
    expect(() => validateEnv({ ...valid, RAZORPAY_KEY_ID: keys.RAZORPAY_KEY_ID })).toThrow(
      /RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET together/,
    );
    expect(() => validateEnv({ ...valid, RAZORPAY_KEY_SECRET: keys.RAZORPAY_KEY_SECRET })).toThrow(
      EnvError,
    );
    expect(() => validateEnv({ ...valid, ...keys, RAZORPAY_KEY_ID: "key_123" })).toThrow(
      /rzp_test_… or rzp_live_…/,
    );
  });

  it("takes the WhatsApp token and number id together, or neither", () => {
    const keys = {
      WHATSAPP_ACCESS_TOKEN: "EAAG".padEnd(40, "x"),
      WHATSAPP_PHONE_NUMBER_ID: "106540352242922",
    };
    expect(() => validateEnv({ ...valid, ...keys })).not.toThrow();
    expect(() =>
      validateEnv({ ...valid, WHATSAPP_ACCESS_TOKEN: keys.WHATSAPP_ACCESS_TOKEN }),
    ).toThrow(/WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID together/);
    expect(() =>
      validateEnv({ ...valid, ...keys, WHATSAPP_PHONE_NUMBER_ID: "+91 98765 43210" }),
    ).toThrow(/the number's id \(digits\), not the phone number/);
  });

  it("takes the Vercel domains token and project together, or neither (Task 12.4)", () => {
    const keys = {
      DOMAINS_VERCEL_TOKEN: "x".repeat(24),
      DOMAINS_VERCEL_PROJECT_ID: "prj_abc123",
    };
    expect(() => validateEnv({ ...valid, ...keys })).not.toThrow();
    expect(() =>
      validateEnv({ ...valid, ...keys, DOMAINS_VERCEL_TEAM_ID: "team_xyz" }),
    ).not.toThrow();
    expect(() =>
      validateEnv({ ...valid, DOMAINS_VERCEL_TOKEN: keys.DOMAINS_VERCEL_TOKEN }),
    ).toThrow(/DOMAINS_VERCEL_TOKEN and DOMAINS_VERCEL_PROJECT_ID together/);
    expect(() =>
      validateEnv({ ...valid, ...keys, DOMAINS_VERCEL_PROJECT_ID: "makerzone" }),
    ).toThrow(/DOMAINS_VERCEL_PROJECT_ID/);
  });

  it("checks the Send Email Hook's secret (Task 12.5)", () => {
    const one = "v1,whsec_dGhlIHNlbmQgZW1haWwgaG9vayBrZXk=";
    expect(() => validateEnv({ ...valid, SUPABASE_AUTH_EMAIL_HOOK_SECRET: one })).not.toThrow();
    expect(() =>
      validateEnv({ ...valid, SUPABASE_AUTH_EMAIL_HOOK_SECRET: `${one}|v1,whsec_b2xkZXI=` }),
    ).not.toThrow();
    for (const bad of ["whsec_dGhl", "v1,whsec_", "secret"]) {
      expect(() => validateEnv({ ...valid, SUPABASE_AUTH_EMAIL_HOOK_SECRET: bad })).toThrow(
        /SUPABASE_AUTH_EMAIL_HOOK_SECRET/,
      );
    }
  });

  it("checks the delivery-report webhooks' secrets", () => {
    const meta = {
      WHATSAPP_APP_SECRET: "0123456789abcdef0123456789abcdef",
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: "verify-token-for-meta",
    };
    expect(() =>
      validateEnv({
        ...valid,
        ...meta,
        RESEND_WEBHOOK_SECRET: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
        MSG91_WEBHOOK_TOKEN: "a".repeat(32),
      }),
    ).not.toThrow();
    expect(() => validateEnv({ ...valid, RESEND_WEBHOOK_SECRET: "re_123" })).toThrow(/whsec_/);
    expect(() => validateEnv({ ...valid, MSG91_WEBHOOK_TOKEN: "short" })).toThrow(
      /MSG91_WEBHOOK_TOKEN/,
    );
    expect(() => validateEnv({ ...valid, WHATSAPP_APP_SECRET: meta.WHATSAPP_APP_SECRET })).toThrow(
      /WHATSAPP_APP_SECRET and WHATSAPP_WEBHOOK_VERIFY_TOKEN together/,
    );
  });
});

describe("serverEnvSchema", () => {
  it("defaults LOG_LEVEL and NODE_ENV when unset or blank", () => {
    const env = parseEnv(
      serverEnvSchema,
      { SUPABASE_SECRET_KEY: "sb_secret_x", LOG_LEVEL: "" },
      "server",
    );
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.NODE_ENV).toBe("development");
  });

  it("rejects an unknown LOG_LEVEL", () => {
    expect(() =>
      parseEnv(
        serverEnvSchema,
        { SUPABASE_SECRET_KEY: "sb_secret_x", LOG_LEVEL: "verbose" },
        "server",
      ),
    ).toThrow(/LOG_LEVEL must be one of: debug, info, warn, error/);
  });
});
