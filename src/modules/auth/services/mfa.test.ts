import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { recordAuthEvent } from "./auth-events";
import { getMfaStatus, startTotpEnrollment, verifyTotp } from "./mfa";

vi.mock("./auth-events", () => ({ recordAuthEvent: vi.fn() }));

const mfa = {
  getAuthenticatorAssuranceLevel: vi.fn(),
  listFactors: vi.fn(),
  unenroll: vi.fn(),
  enroll: vi.fn(),
  challengeAndVerify: vi.fn(),
};
const client = { auth: { mfa } } as unknown as SupabaseClient<Database>;

beforeEach(() => {
  for (const fn of Object.values(mfa)) fn.mockReset();
  vi.mocked(recordAuthEvent).mockReset();
});

describe("getMfaStatus", () => {
  it("reports the session level and the verified authenticator", async () => {
    mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: "aal1", nextLevel: "aal2" },
      error: null,
    });
    mfa.listFactors.mockResolvedValue({ data: { totp: [{ id: "f-1" }], all: [] }, error: null });
    await expect(getMfaStatus(client)).resolves.toEqual({
      currentLevel: "aal1",
      verifiedFactorId: "f-1",
    });
  });
});

describe("startTotpEnrollment", () => {
  it("removes unfinished attempts, then enrolls a new authenticator", async () => {
    mfa.listFactors.mockResolvedValue({
      data: {
        totp: [],
        all: [
          { id: "old", factor_type: "totp", status: "unverified" },
          { id: "kept", factor_type: "totp", status: "verified" },
        ],
      },
      error: null,
    });
    mfa.enroll.mockResolvedValue({
      data: {
        id: "f-2",
        totp: { qr_code: "data:image/svg+xml;utf-8,<svg/>", secret: "ABC", uri: "otpauth://x" },
      },
      error: null,
    });

    await expect(startTotpEnrollment(client)).resolves.toEqual({
      factorId: "f-2",
      qrCode: "data:image/svg+xml;utf-8,<svg/>",
      secret: "ABC",
    });
    expect(mfa.unenroll).toHaveBeenCalledTimes(1);
    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: "old" });
    expect(mfa.enroll).toHaveBeenCalledWith(expect.objectContaining({ factorType: "totp" }));
  });
});

describe("verifyTotp", () => {
  const subject = { userId: "u-1", email: "a@example.com" };

  it("verifies the code and records it", async () => {
    mfa.challengeAndVerify.mockResolvedValue({ data: {}, error: null });
    await verifyTotp(client, { factorId: "f-1", code: "123456" }, subject);
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: "f-1", code: "123456" });
    expect(recordAuthEvent).toHaveBeenCalledWith("mfa_verified", subject, {});
  });

  it("reports a wrong code on the code field and records the failure", async () => {
    mfa.challengeAndVerify.mockResolvedValue({ data: null, error: new Error("invalid") });
    await expect(
      verifyTotp(client, { factorId: "f-1", code: "000000" }, subject),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      details: { issues: [expect.objectContaining({ path: "code" })] },
    });
    expect(recordAuthEvent).toHaveBeenCalledWith("mfa_failed", subject, {});
  });
});
