import { describe, expect, it } from "vitest";

import { resetPasswordSchema, signInSchema, signUpSchema } from "./validations";

const valid = {
  fullName: "Asha Rao",
  email: "  Asha@Example.COM ",
  password: "salon2026ok",
  acceptLegal: true,
};

describe("signUpSchema", () => {
  it("trims and lowercases the email", () => {
    expect(signUpSchema.parse(valid)).toEqual({ ...valid, email: "asha@example.com" });
  });

  it.each([
    ["too short", "abc12345"],
    ["no digit", "onlylettershere"],
    ["no letter", "12345678901"],
  ])("rejects a password that is %s", (_, password) => {
    expect(signUpSchema.safeParse({ ...valid, password }).success).toBe(false);
  });

  it("rejects passwords over 72 bytes (multibyte characters count as several)", () => {
    expect(signUpSchema.safeParse({ ...valid, password: "a1".padEnd(72, "x") }).success).toBe(true);
    expect(signUpSchema.safeParse({ ...valid, password: "a1".padEnd(73, "x") }).success).toBe(
      false,
    );
    expect(signUpSchema.safeParse({ ...valid, password: "a1" + "é".repeat(36) }).success).toBe(
      false,
    );
  });

  it("requires the Terms and the Privacy Policy accepted", () => {
    expect(signUpSchema.safeParse({ ...valid, acceptLegal: undefined }).success).toBe(false);
    expect(signUpSchema.safeParse({ ...valid, acceptLegal: false }).success).toBe(false);
  });

  it("requires a name and a valid email", () => {
    const result = signUpSchema.safeParse({
      fullName: "  ",
      email: "nope",
      password: "salon2026ok",
      acceptLegal: true,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path.join("."))).toEqual(["fullName", "email"]);
  });
});

describe("signInSchema", () => {
  it("accepts any non-empty password (old passwords keep working)", () => {
    expect(signInSchema.safeParse({ email: "a@b.co", password: "short" }).success).toBe(true);
    expect(signInSchema.safeParse({ email: "a@b.co", password: "" }).success).toBe(false);
  });
});

describe("resetPasswordSchema", () => {
  it("requires matching passwords and reports it on confirmPassword", () => {
    const result = resetPasswordSchema.safeParse({
      password: "salon2026ok",
      confirmPassword: "salon2026no",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(["confirmPassword"]);
  });
});
