/**
 * Task 4.1: the Super Admin API needs a platform admin who passed MFA.
 *
 * Real TOTP against local Supabase Auth: grant (service role, as
 * `pnpm admin:grant` does) → aal1 session is refused → enroll an authenticator
 * → verify a code computed from its secret → the aal2 session is accepted.
 */
import { createHmac } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";

import { GET as adminDashboard } from "@/app/api/v1/admin/dashboard/route";
import { GET as adminMe } from "@/app/api/v1/admin/me/route";
import type { Database } from "@/types/database";

import { INTEGRATION, adminClient, call, createUser, userClient, type TestUser } from "./support";

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits) from a base32 secret, as authenticator apps compute it. */
function totp(secret: string, at = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret.replace(/=+$/, "").toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, "0");
  }
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const hmac = createHmac("sha1", key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, "0");
}

describe("totp helper", () => {
  it("matches the RFC 6238 test vector", () => {
    // Secret "12345678901234567890" (base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ) at T=59 s → 94287082.
    expect(totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59_000)).toBe("287082");
  });
});

let admin: TestUser;
let user: TestUser;
let aal2Token = "";

describe.skipIf(!INTEGRATION)("Super Admin API access (local Supabase)", () => {
  beforeAll(async () => {
    [admin, user] = await Promise.all([createUser("platform"), createUser("ordinary")]);
    const { error } = await adminClient().rpc("grant_platform_admin", { p_email: admin.email });
    if (error) throw error;
  }, 60_000);

  it("is hidden from users who are not platform admins", async () => {
    const res = await call(adminMe, "/api/v1/admin/me", { token: user.token });
    expect(res.status).toBe(404);
  });

  it("refuses a platform admin until MFA is passed", async () => {
    const res = await call(adminMe, "/api/v1/admin/me", { token: admin.token });
    expect(res.status).toBe(403);
    expect(res.json.error?.code).toBe("MFA_REQUIRED");
  });

  it("lets the admin in after verifying an authenticator code", async () => {
    // A client holding the admin's session, as the browser does.
    const browser = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const password = `pw-${admin.email}`;
    await adminClient().auth.admin.updateUserById(admin.id, { password });
    const signedIn = await browser.auth.signInWithPassword({ email: admin.email, password });
    expect(signedIn.error).toBeNull();

    const enrolled = await browser.auth.mfa.enroll({ factorType: "totp" });
    expect(enrolled.error).toBeNull();
    const wrong = await browser.auth.mfa.challengeAndVerify({
      factorId: enrolled.data!.id,
      code: totp(enrolled.data!.totp.secret) === "000000" ? "111111" : "000000",
    });
    expect(wrong.error).not.toBeNull();

    const verified = await browser.auth.mfa.challengeAndVerify({
      factorId: enrolled.data!.id,
      code: totp(enrolled.data!.totp.secret),
    });
    expect(verified.error).toBeNull();

    const res = await call(adminMe, "/api/v1/admin/me", { token: verified.data!.access_token });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ email: admin.email, role: "super_admin" });
    aal2Token = verified.data!.access_token;
  });

  // Task 4.2
  it("serves the dashboard to the verified admin only", async () => {
    const dashboard = await call(adminDashboard, "/api/v1/admin/dashboard", { token: aal2Token });
    expect(dashboard.status).toBe(200);
    expect(dashboard.json).toMatchObject({
      businesses: { total: expect.any(Number) },
      revenue: { currency: "INR" },
      billing: { failedPayments30d: null },
    });
    expect((dashboard.json.growth as { signupsDaily: unknown[] }).signupsDaily).toHaveLength(30);

    const beforeMfa = await call(adminDashboard, "/api/v1/admin/dashboard", { token: admin.token });
    expect(beforeMfa.status).toBe(403);
    const ordinary = await call(adminDashboard, "/api/v1/admin/dashboard", { token: user.token });
    expect(ordinary.status).toBe(404);
    // Straight to the database function, skipping the app's check: still refused.
    const direct = await userClient(admin.token).rpc("admin_dashboard");
    expect(direct.error?.code).toBe("42501");
  });
});
