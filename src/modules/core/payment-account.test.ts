import { describe, expect, it } from "vitest";

import { paymentAccountMode, paymentAccountSchema } from "./payment-account";

describe("paymentAccountSchema", () => {
  it("takes Razorpay's key id and secret, trimmed", () => {
    expect(
      paymentAccountSchema.parse({ keyId: " rzp_live_AbC123xyz ", keySecret: " s3cret-key " }),
    ).toEqual({ keyId: "rzp_live_AbC123xyz", keySecret: "s3cret-key" });
  });

  it("refuses other keys, short or spaced secrets and extra fields", () => {
    const messages = (input: unknown) =>
      paymentAccountSchema.safeParse(input).error?.issues.map((i) => i.message) ?? [];
    expect(messages({ keyId: "pk_live_abcdef", keySecret: "s3cret-key" })).toEqual([
      "Enter the key id from Razorpay: it starts with rzp_live_ or rzp_test_.",
    ]);
    expect(messages({ keyId: "rzp_test_abcdef", keySecret: "short" })).toEqual([
      "Enter the key secret from Razorpay.",
    ]);
    expect(messages({ keyId: "rzp_test_abcdef", keySecret: "has a space" })).toEqual([
      "The key secret has no spaces.",
    ]);
    expect(
      paymentAccountSchema.safeParse({ keyId: "rzp_test_abcdef", keySecret: "s3cret-key", x: 1 })
        .success,
    ).toBe(false);
  });
});

describe("paymentAccountMode", () => {
  it("is live for live keys, else test", () => {
    expect(paymentAccountMode("rzp_live_abcdef")).toBe("live");
    expect(paymentAccountMode("rzp_test_abcdef")).toBe("test");
  });
});
