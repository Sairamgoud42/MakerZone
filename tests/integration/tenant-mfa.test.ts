/**
 * Task 11.9: two-step sign-in for business members, against local Supabase
 * Auth with real TOTP codes, and the sign-in lockout.
 *
 *   Gita owns "Glow" and turns on two-step sign-in; a session from her
 *   password alone then reaches nothing, through the API or straight from
 *   PostgREST. Sam, her staff member, has no authenticator and carries on.
 *   (Every rule in detail: pgTAP 091.)
 */
import { createHmac } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as listCustomers, POST as postCustomer } from "@/app/api/v1/customers/route";
import { POST as acceptInvitation } from "@/app/api/v1/invitations/accept/route";
import { POST as invite } from "@/app/api/v1/invitations/route";
import { signIn } from "@/modules/auth/server";
import type { Database } from "@/types/database";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  slug,
  userClient,
  type TestUser,
} from "./support";

// Invitation emails are captured instead of sent; their links carry the token.
const sent = vi.hoisted(() => [] as { to: string; text: string }[]);
vi.mock("@/services/email", async (original) => ({
  ...(await original<typeof import("@/services/email")>()),
  sendEmail: vi.fn(async (message: { to: string; text: string }) => {
    sent.push(message);
    return { id: null };
  }),
}));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

function tokenFor(email: string): string {
  const message = sent.findLast((m) => m.to === email);
  const token = message && /#token=([A-Za-z0-9_-]{43})/.exec(message.text)?.[1];
  if (!token) throw new Error(`no invitation email for ${email}`);
  return token;
}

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

const browser = () =>
  createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

describe.skipIf(!INTEGRATION)("two-step sign-in for members", () => {
  let gita: TestUser, sam: TestUser;
  let glow: string, aal2: string, aal1: string;
  // Letters and digits always (config.jsonc: letters_digits, 10+).
  const password = (user: TestUser) => `pw-${user.email}-Aa1!`;

  beforeAll(async () => {
    [gita, sam] = await Promise.all([createUser("gita-mfa"), createUser("sam-mfa")]);
    const created = await userClient(gita.token).rpc("provision_tenant", {
      p_slug: slug("glow-mfa"),
      p_legal_name: "Glow",
      p_display_name: "Glow",
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    glow = created.data;
    const admin = adminClient();
    const staffRole = await admin
      .from("roles")
      .select("id")
      .eq("tenant_id", glow)
      .eq("key", "staff")
      .single();
    if (staffRole.error) throw staffRole.error;
    const sentInvite = await call(invite, "/api/v1/invitations", {
      token: gita.token,
      tenantId: glow,
      method: "POST",
      body: { email: sam.email, roleIds: [staffRole.data.id], branchIds: [], allBranches: true },
    });
    expect(sentInvite.status).toBe(201);
    const accepted = await call(acceptInvitation, "/api/v1/invitations/accept", {
      method: "POST",
      token: sam.token,
      body: { token: tokenFor(sam.email) },
    });
    expect(accepted.status).toBe(200);
    for (const user of [gita, sam]) {
      const updated = await admin.auth.admin.updateUserById(user.id, { password: password(user) });
      if (updated.error) throw updated.error;
    }
    const priya = await call(postCustomer, "/api/v1/customers", {
      token: gita.token,
      tenantId: glow,
      method: "POST",
      body: { fullName: "Priya" },
    });
    expect(priya.status).toBe(201);
  }, 60_000);

  it("turns on with a code from the authenticator", async () => {
    const client = browser();
    const signedIn = await client.auth.signInWithPassword({
      email: gita.email,
      password: password(gita),
    });
    expect(signedIn.error).toBeNull();
    const enrolled = await client.auth.mfa.enroll({ factorType: "totp" });
    expect(enrolled.error).toBeNull();
    const verified = await client.auth.mfa.challengeAndVerify({
      factorId: enrolled.data!.id,
      code: totp(enrolled.data!.totp.secret),
    });
    expect(verified.error).toBeNull();
    aal2 = verified.data!.access_token;

    const res = await call(listCustomers, "/api/v1/customers", { token: aal2, tenantId: glow });
    expect(res.status).toBe(200);
    const security = await userClient(aal2).rpc("member_security", { p_tenant_id: glow });
    expect(security.error).toBeNull();
    expect(security.data).toEqual(
      expect.arrayContaining([expect.objectContaining({ mfa_enabled: true })]),
    );
  });

  it("then a password alone reaches nothing", async () => {
    const client = browser();
    const signedIn = await client.auth.signInWithPassword({
      email: gita.email,
      password: password(gita),
    });
    expect(signedIn.error).toBeNull();
    aal1 = signedIn.data.session!.access_token;

    const res = await call(listCustomers, "/api/v1/customers", { token: aal1, tenantId: glow });
    expect(res.status).toBe(403);
    expect(res.json.error?.code).toBe("MFA_REQUIRED");
    const direct = await userClient(aal1).from("customers").select("id");
    expect(direct.error).toBeNull();
    expect(direct.data).toEqual([]);
    const rpc = await userClient(aal1).rpc("list_roles", { p_tenant_id: glow });
    expect(rpc.error?.code).toBe("MZ030");
  });

  it("while members without an authenticator carry on", async () => {
    const res = await call(listCustomers, "/api/v1/customers", {
      token: sam.token,
      tenantId: glow,
    });
    expect(res.status).toBe(200);
  });

  it("pauses signing in after 5 wrong passwords", async () => {
    const meta = { ip: "203.0.113.77" };
    for (let i = 0; i < 5; i++) {
      await expect(
        signIn(browser(), { email: sam.email, password: "not-the-password-1A" }, meta),
      ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    }
    await expect(
      signIn(browser(), { email: sam.email, password: password(sam) }, meta),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });

    const activity = await userClient(sam.token).rpc("my_sign_in_activity", { p_limit: 10 });
    expect(activity.error).toBeNull();
    const events = (activity.data as { event: string }[]).map((a) => a.event);
    expect(events[0]).toBe("login_locked");
    expect(events.filter((e) => e === "login_failed")).toHaveLength(5);
  });
});
