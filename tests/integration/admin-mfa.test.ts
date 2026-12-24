/**
 * Task 4.1: the Super Admin API needs a platform admin who passed MFA.
 *
 * Real TOTP against local Supabase Auth: grant (service role, as
 * `pnpm admin:grant` does) → aal1 session is refused → enroll an authenticator
 * → verify a code computed from its secret → the aal2 session is accepted.
 */
import { createHmac } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as auditRoute } from "@/app/api/v1/admin/audit-logs/route";
import { GET as adminDashboard } from "@/app/api/v1/admin/dashboard/route";
import { GET as explainFlagRoute } from "@/app/api/v1/admin/flags/[key]/explain/route";
import { PUT as putFlag } from "@/app/api/v1/admin/flags/[key]/route";
import { PUT as putFlagRule } from "@/app/api/v1/admin/flags/[key]/rules/route";
import { GET as adminFlags } from "@/app/api/v1/admin/flags/route";
import { GET as adminMe } from "@/app/api/v1/admin/me/route";
import { PUT as putModulePrice } from "@/app/api/v1/admin/module-prices/[module]/[cycle]/route";
import { PUT as putPlanLimit } from "@/app/api/v1/admin/plans/[key]/limits/[metric]/route";
import { PUT as putPlanPrice } from "@/app/api/v1/admin/plans/[key]/prices/[cycle]/route";
import { PUT as putPlan } from "@/app/api/v1/admin/plans/[key]/route";
import { GET as adminPlans } from "@/app/api/v1/admin/plans/route";
import { PUT as putSetting } from "@/app/api/v1/admin/settings/[key]/route";
import { GET as adminSettings } from "@/app/api/v1/admin/settings/route";
import { POST as resetMfaRoute } from "@/app/api/v1/admin/platform-users/[userId]/reset-mfa/route";
import { PATCH as patchPlatformUser } from "@/app/api/v1/admin/platform-users/[userId]/route";
import {
  POST as addPlatformUserRoute,
  GET as adminPlatformUsers,
} from "@/app/api/v1/admin/platform-users/route";
import { GET as usageAlertsRoute } from "@/app/api/v1/admin/usage-alerts/route";
import { PUT as putDependency } from "@/app/api/v1/admin/modules/[key]/dependencies/[requires]/route";
import { PATCH as patchModule } from "@/app/api/v1/admin/modules/[key]/route";
import { GET as adminModules } from "@/app/api/v1/admin/modules/route";
import { GET as adminPayments } from "@/app/api/v1/admin/payments/route";
import { GET as adminRevenue } from "@/app/api/v1/admin/revenue/route";
import { POST as tenantAction } from "@/app/api/v1/admin/tenants/[id]/[action]/route";
import { GET as entitlementsRoute } from "@/app/api/v1/admin/tenants/[id]/entitlements/route";
import {
  DELETE as overrideRouteDelete,
  PUT as overrideRoutePut,
} from "@/app/api/v1/admin/tenants/[id]/limit-overrides/[metric]/route";
import {
  GET as creditsRoute,
  POST as grantCreditsRoute,
} from "@/app/api/v1/admin/tenants/[id]/messaging-credits/route";
import { GET as adminTenant } from "@/app/api/v1/admin/tenants/[id]/route";
import { PUT as addonRoute } from "@/app/api/v1/admin/tenants/[id]/subscription/addons/[module]/route";
import { POST as assignRoute } from "@/app/api/v1/admin/tenants/[id]/subscription/assign/route";
import { POST as compRoute } from "@/app/api/v1/admin/tenants/[id]/subscription/comp/route";
import { POST as extendTrialRoute } from "@/app/api/v1/admin/tenants/[id]/subscription/extend-trial/route";
import { GET as subscriptionRoute } from "@/app/api/v1/admin/tenants/[id]/subscription/route";
import { GET as adminTenants } from "@/app/api/v1/admin/tenants/route";
import { GET as listBranches, POST as createBranch } from "@/app/api/v1/branches/route";
import { GET as meContext } from "@/app/api/v1/me/context/route";
import { GET as notificationSettings } from "@/app/api/v1/notification-settings/route";
import type { Database } from "@/types/database";

import {
  INTEGRATION,
  adminClient,
  anonClient,
  call,
  createUser,
  slug,
  userClient,
  type TestUser,
} from "./support";

// Outside a Next.js request there is no after(); the owner email is tested in pgTAP.
// Outside a Next.js request there is no cache to expire.
vi.mock("next/cache", async (original) => ({
  ...(await original<typeof import("next/cache")>()),
  revalidateTag: vi.fn(),
}));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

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
    // Letters and digits always (config.jsonc: letters_digits, 10+): the email alone
    // has no digit when the run id (a base-36 timestamp) happens to be all letters.
    const password = `pw-${admin.email}-Aa1!`;
    const updated = await adminClient().auth.admin.updateUserById(admin.id, { password });
    expect(updated.error).toBeNull();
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
      billing: { failedPayments30d: expect.any(Number) },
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
  // Task 9.9
  it("serves payments and revenue to the verified admin only", async () => {
    const as = { token: aal2Token };
    const payments = await call(adminPayments, "/api/v1/admin/payments?limit=5", as);
    expect(payments.status).toBe(200);
    expect(payments.json).toMatchObject({
      data: expect.any(Array),
      summary: { payments: expect.any(Number), collected: expect.any(Number) },
    });
    const backwards = await call(
      adminPayments,
      "/api/v1/admin/payments?from=2026-12-10&to=2026-12-01",
      as,
    );
    expect(backwards.status).toBe(422);

    const revenue = await call(adminRevenue, "/api/v1/admin/revenue?months=3", as);
    expect(revenue.status).toBe(200);
    expect(revenue.json).toMatchObject({ currency: "INR", mrr: expect.any(Number) });
    expect(revenue.json.months as unknown[]).toHaveLength(3);
    const tooLong = await call(adminRevenue, "/api/v1/admin/revenue?months=40", as);
    expect(tooLong.status).toBe(422);

    const beforeMfa = await call(adminRevenue, "/api/v1/admin/revenue", { token: admin.token });
    expect(beforeMfa.status).toBe(403);
    const ordinary = await call(adminPayments, "/api/v1/admin/payments", { token: user.token });
    expect(ordinary.status).toBe(404);
    const direct = await userClient(admin.token).rpc("admin_list_payments", {});
    expect(direct.error?.code).toBe("42501");
  });
  // Task 4.3
  it("manages a business: list, detail (audited), suspend and reactivate", async () => {
    const owner = await createUser("managed");
    const provisioned = await userClient(owner.token).rpc("provision_tenant", {
      p_slug: slug("managed"),
      p_legal_name: "Managed Pvt Ltd",
      p_display_name: "Managed",
      p_business_type: "salon",
    });
    expect(provisioned.error).toBeNull();
    const tenantId = provisioned.data!;
    const as = { token: aal2Token };

    const search = new URLSearchParams({ search: owner.email });
    const list = await call(adminTenants, `/api/v1/admin/tenants?${search}`, as);
    expect(list.status).toBe(200);
    expect((list.json.data as { id: string }[]).map((t) => t.id)).toEqual([tenantId]);

    // Viewing is audited by the database (checked in pgTAP 022: audit is not in the Data API).
    const detail = await call(adminTenant, "/api", { ...as, params: { id: tenantId } });
    expect(detail.status).toBe(200);
    expect(detail.json).toMatchObject({
      owner: { email: owner.email },
      tenant: { status: "active" },
    });

    const noReason = await call(tenantAction, "/api", {
      ...as,
      method: "POST",
      params: { id: tenantId, action: "suspend" },
      body: { reason: "" },
    });
    expect(noReason.status).toBe(422);

    const suspended = await call(tenantAction, "/api", {
      ...as,
      method: "POST",
      params: { id: tenantId, action: "suspend" },
      body: { reason: "Chargeback investigation" },
    });
    expect(suspended.status).toBe(204);
    // The guard refuses a suspended business; /me/context reports the status.
    const locked = await call(listBranches, "/api", { token: owner.token, tenantId });
    expect(locked.status).toBe(403);
    const context = await call(meContext, "/api", { token: owner.token, tenantId });
    expect(context.json).toMatchObject({ tenant: { status: "suspended" } });

    const again = await call(tenantAction, "/api", {
      ...as,
      method: "POST",
      params: { id: tenantId, action: "suspend" },
      body: { reason: "Twice" },
    });
    expect(again.status).toBe(409);

    const reactivated = await call(tenantAction, "/api", {
      ...as,
      method: "POST",
      params: { id: tenantId, action: "activate" },
      body: { reason: "Resolved" },
    });
    expect(reactivated.status).toBe(204);
    expect((await call(listBranches, "/api", { token: owner.token, tenantId })).status).toBe(200);
  });

  // Task 4.4
  it("manages the module catalogue", async () => {
    const as = { token: aal2Token };
    const list = await call(adminModules, "/api/v1/admin/modules", as);
    expect(list.status).toBe(200);
    const appointments = (list.json.data as { key: string; requiredBy: { key: string }[] }[]).find(
      (m) => m.key === "appointments",
    );
    expect(appointments?.requiredBy.map((r) => r.key)).toContain("salon");

    const described = await call(patchModule, "/api", {
      ...as,
      method: "PATCH",
      params: { key: "reporting" },
      body: { description: "Reports and dashboards" },
    });
    expect(described.status).toBe(200);

    const needed = await call(patchModule, "/api", {
      ...as,
      method: "PATCH",
      params: { key: "appointments" },
      body: { isActive: false },
    });
    expect(needed.status).toBe(409);

    const loop = await call(putDependency, "/api", {
      ...as,
      method: "PUT",
      params: { key: "core", requires: "appointments" },
      body: { type: "hard" },
    });
    expect(loop.status).toBe(422);

    expect((await call(adminModules, "/api", { token: admin.token })).status).toBe(403);
    expect((await call(adminModules, "/api", { token: user.token })).status).toBe(404);
  });

  // Task 4.5
  it("edits a plan: create, price, limit, module price", async () => {
    const as = { token: aal2Token };
    const key = `it_${Date.now().toString(36)}`;

    const created = await call(putPlan, "/api", {
      ...as,
      method: "PUT",
      params: { key },
      body: { name: "Integration", trialDays: 10 },
    });
    expect(created.status).toBe(204);
    const nameless = await call(putPlan, "/api", {
      ...as,
      method: "PUT",
      params: { key: `${key}_x` },
      body: { trialDays: 3 },
    });
    expect(nameless.status).toBe(422);

    const priced = await call(putPlanPrice, "/api", {
      ...as,
      method: "PUT",
      params: { key, cycle: "monthly" },
      body: { amount: 1499 },
    });
    expect(priced.status).toBe(204);
    const limited = await call(putPlanLimit, "/api", {
      ...as,
      method: "PUT",
      params: { key, metric: "branches" },
      body: { soft: 2, hard: 3 },
    });
    expect(limited.status).toBe(200);
    const badLimit = await call(putPlanLimit, "/api", {
      ...as,
      method: "PUT",
      params: { key, metric: "branches" },
      body: { soft: 5, hard: 3 },
    });
    expect(badLimit.status).toBe(422);

    const list = await call(adminPlans, "/api/v1/admin/plans", as);
    expect(list.status).toBe(200);
    expect((list.json.data as { key: string }[]).find((p) => p.key === key)).toMatchObject({
      name: "Integration",
      trialDays: 10,
      isPublic: false,
      prices: [{ billingCycle: "monthly", amount: 1499 }],
      limits: [{ metric: "branches", soft: 2, hard: 3 }],
    });

    const modulePrice = await call(putModulePrice, "/api", {
      ...as,
      method: "PUT",
      params: { module: "core", cycle: "monthly" },
      body: { amount: 99 },
    });
    expect(modulePrice.status).toBe(422);

    expect((await call(adminPlans, "/api", { token: admin.token })).status).toBe(403);
    expect((await call(adminPlans, "/api", { token: user.token })).status).toBe(404);
  });

  // Task 4.6
  it("manages a subscription: extend the trial, assign a plan, add-ons, comp", async () => {
    const owner = await createUser("subscriber");
    const provisioned = await userClient(owner.token).rpc("provision_tenant", {
      p_slug: slug("subscriber"),
      p_legal_name: "Subscriber Pvt Ltd",
      p_display_name: "Subscriber",
      p_business_type: "salon",
    });
    expect(provisioned.error).toBeNull();
    const id = provisioned.data!;
    const as = { token: aal2Token, method: "POST", params: { id } };

    const extended = await call(extendTrialRoute, "/api", {
      ...as,
      body: { days: 7, reason: "Setup call" },
    });
    expect(extended.status).toBe(200);
    const compTrial = await call(compRoute, "/api", {
      ...as,
      body: { days: 7, reason: "Goodwill" },
    });
    expect(compTrial.status).toBe(409);

    const assigned = await call(assignRoute, "/api", {
      ...as,
      body: { planKey: "growth", billingCycle: "monthly", reason: "Paid by bank transfer" },
    });
    expect(assigned.status).toBe(200);
    // Growth includes CRM: the owner can use it straight away.
    const ctx = await call(meContext, "/api", { token: owner.token, tenantId: id });
    expect(Object.keys(ctx.json.entitlements as object)).toContain("crm");

    const addon = await call(addonRoute, "/api", {
      ...as,
      method: "PUT",
      params: { id, module: "inventory" },
      body: { reason: "Stock pilot" },
    });
    expect(addon.status).toBe(204);
    const comp = await call(compRoute, "/api", {
      ...as,
      body: { days: 30, reason: "Outage credit" },
    });
    expect(comp.status).toBe(200);

    const detail = await call(subscriptionRoute, "/api", { token: aal2Token, params: { id } });
    expect(detail.status).toBe(200);
    expect(detail.json).toMatchObject({
      subscription: { planKey: "growth", status: "active" },
      items: expect.arrayContaining([
        expect.objectContaining({ type: "module", key: "inventory" }),
      ]),
    });
    const reasons = (detail.json.events as { reason: string | null }[]).map((e) => e.reason);
    expect(reasons).toEqual(
      expect.arrayContaining([
        "Setup call",
        "Paid by bank transfer",
        "Stock pilot",
        "Outage credit",
      ]),
    );

    const noReason = await call(compRoute, "/api", { ...as, body: { days: 3, reason: "" } });
    expect(noReason.status).toBe(422);
    expect(
      (await call(subscriptionRoute, "/api", { token: admin.token, params: { id } })).status,
    ).toBe(403);
  });

  // Task 4.7
  it("shows usage and lets a Super Admin raise a business's limit", async () => {
    const owner = await createUser("limited");
    const provisioned = await userClient(owner.token).rpc("provision_tenant", {
      p_slug: slug("limited"),
      p_legal_name: "Limited Pvt Ltd",
      p_display_name: "Limited",
      p_business_type: "salon",
    });
    expect(provisioned.error).toBeNull();
    const id = provisioned.data!;
    const newBranch = () =>
      call(createBranch, "/api", {
        method: "POST",
        token: owner.token,
        tenantId: id,
        body: { name: "Second", code: "TWO" },
      });

    // Starter allows one branch, and the business already has it.
    const entitlements = await call(entitlementsRoute, "/api", {
      token: aal2Token,
      params: { id },
    });
    expect(entitlements.status).toBe(200);
    const branches = (
      entitlements.json.limits as { metric: string; used: number; effective: { hard: number } }[]
    ).find((l) => l.metric === "branches");
    expect(branches).toMatchObject({ used: 1, effective: { hard: 1 } });
    const alerts = await call(usageAlertsRoute, "/api", { token: aal2Token });
    expect(
      (alerts.json.data as { tenantId: string; metric: string }[]).some(
        (a) => a.tenantId === id && a.metric === "branches",
      ),
    ).toBe(true);
    expect((await newBranch()).status).toBe(402);

    const override = await call(overrideRoutePut, "/api", {
      token: aal2Token,
      method: "PUT",
      params: { id, metric: "branches" },
      body: { soft: 2, hard: 3, reason: "Second location pilot" },
    });
    expect(override.status).toBe(204);
    expect((await newBranch()).status).toBe(201);

    const removed = await call(overrideRouteDelete, "/api", {
      token: aal2Token,
      method: "DELETE",
      params: { id, metric: "branches" },
      body: { reason: "Pilot over" },
    });
    expect(removed.status).toBe(204);
    expect(
      (await call(entitlementsRoute, "/api", { token: admin.token, params: { id } })).status,
    ).toBe(403);
  });

  // Task 10.5
  it("adds SMS credits the business sees, and never takes it below 0", async () => {
    const owner = await createUser("credited");
    const provisioned = await userClient(owner.token).rpc("provision_tenant", {
      p_slug: slug("credited"),
      p_legal_name: "Credited Pvt Ltd",
      p_display_name: "Credited",
      p_business_type: "salon",
    });
    expect(provisioned.error).toBeNull();
    const id = provisioned.data!;
    const grant = (body: Record<string, unknown>, token = aal2Token) =>
      call(grantCreditsRoute, "/api", { token, method: "POST", params: { id }, body });

    const added = await grant({ channel: "sms", amount: 100, reason: "Paid by bank transfer" });
    expect(added.status).toBe(200);
    expect(added.json).toEqual({ data: { balance: 100 } });
    const tooMany = await grant({ channel: "sms", amount: -101, reason: "Correction" });
    expect(tooMany.status).toBe(422);
    expect(tooMany.json.error).toMatchObject({ code: "VALIDATION_FAILED" });
    expect((await grant({ channel: "sms", amount: 0, reason: "Nothing" })).status).toBe(422);
    expect((await grant({ channel: "sms", amount: 5, reason: "No MFA" }, admin.token)).status).toBe(
      403,
    );

    const credits = await call(creditsRoute, "/api", { token: aal2Token, params: { id } });
    expect(credits.status).toBe(200);
    expect(credits.json.data).toMatchObject({
      balances: [
        { channel: "sms", balance: 100, usedThisMonth: 0 },
        { channel: "whatsapp", balance: 0, usedThisMonth: 0, updatedAt: null },
      ],
      grants: [
        {
          channel: "sms",
          amount: 100,
          balanceAfter: 100,
          reason: "Paid by bank transfer",
          by: admin.email,
        },
      ],
    });

    // Starter includes no SMS: the credits are all the business can send.
    const settings = await call(notificationSettings, "/api/v1/notification-settings", {
      token: owner.token,
      tenantId: id,
    });
    expect((settings.json.data as { usage: unknown }[]).map((s) => s.usage)).toEqual([
      null,
      { used: 0, allowance: 0, credits: 100 },
      { used: 0, allowance: 0, credits: 0 },
    ]);
  });

  // Task 4.8
  it("manages a feature flag and the business sees it at once", async () => {
    const owner = await createUser("flagged");
    const provisioned = await userClient(owner.token).rpc("provision_tenant", {
      p_slug: slug("flagged"),
      p_legal_name: "Flagged Pvt Ltd",
      p_display_name: "Flagged",
      p_business_type: "salon",
    });
    expect(provisioned.error).toBeNull();
    const id = provisioned.data!;
    const key = `it.flag_${Date.now().toString(36)}`;
    const flagFor = async () => {
      const ctx = await call(meContext, "/api", { token: owner.token, tenantId: id });
      return (ctx.json.flags as Record<string, boolean>)[key];
    };

    const created = await call(putFlag, "/api", {
      token: aal2Token,
      method: "PUT",
      params: { key },
      body: { description: "Integration flag", type: "beta" },
    });
    expect(created.status).toBe(204);
    expect(await flagFor()).toBe(false);

    const rule = await call(putFlagRule, "/api", {
      token: aal2Token,
      method: "PUT",
      params: { key },
      body: { scope: "tenant", target: slug("flagged"), enabled: true, reason: "Beta tester" },
    });
    expect(rule.status).toBe(204);
    expect(await flagFor()).toBe(true);

    const explained = await call(explainFlagRoute, `/api?business=${slug("flagged")}`, {
      token: aal2Token,
      params: { key },
    });
    expect(explained.json).toMatchObject({ enabled: true, decidedBy: "tenant" });

    const badRule = await call(putFlagRule, "/api", {
      token: aal2Token,
      method: "PUT",
      params: { key },
      body: { scope: "plan", target: "starter", enabled: true, rolloutPercent: 50 },
    });
    expect(badRule.status).toBe(422);
    expect((await call(adminFlags, "/api", { token: admin.token })).status).toBe(403);
  });

  // Task 4.9
  it("manages platform users: add, MFA reset, deactivate", async () => {
    const as = { token: aal2Token };
    const added = await call(addPlatformUserRoute, "/api", {
      ...as,
      method: "POST",
      body: { email: user.email, role: "support_admin", reason: "Joins support" },
    });
    expect(added.status).toBe(201);
    const newAdminId = added.json.userId as string;
    // Now a platform admin: the portal asks for MFA instead of pretending not to exist.
    expect((await call(adminMe, "/api", { token: user.token })).json.error?.code).toBe(
      "MFA_REQUIRED",
    );

    const list = await call(adminPlatformUsers, "/api", as);
    expect(
      (list.json.data as { email: string; role: string; isMe: boolean }[]).find(
        (u) => u.email === user.email,
      ),
    ).toMatchObject({ role: "support_admin", isMe: false });

    const reset = await call(resetMfaRoute, "/api", {
      ...as,
      method: "POST",
      params: { userId: newAdminId },
      body: { reason: "Lost phone" },
    });
    expect(reset.status).toBe(200);
    expect(reset.json).toEqual({ factorsRemoved: 0 });

    const self = await call(patchPlatformUser, "/api", {
      ...as,
      method: "PATCH",
      params: { userId: admin.id },
      body: { role: "support_admin", reason: "Step down" },
    });
    expect(self.status).toBe(422);

    const deactivated = await call(patchPlatformUser, "/api", {
      ...as,
      method: "PATCH",
      params: { userId: newAdminId },
      body: { isActive: false, reason: "Trial over" },
    });
    expect(deactivated.status).toBe(204);
    expect((await call(adminMe, "/api", { token: user.token })).status).toBe(404);
  });

  // Task 4.10
  it("changes a platform setting and shows the banner to everyone", async () => {
    const as = { token: aal2Token, method: "PUT" };
    const list = await call(adminSettings, "/api/v1/admin/settings", { token: aal2Token });
    expect((list.json.data as { key: string }[]).map((s) => s.key)).toEqual(
      expect.arrayContaining(["billing.gst_rate_percent", "ops.maintenance_banner"]),
    );

    const bad = await call(putSetting, "/api", {
      ...as,
      params: { key: "billing.gst_rate_percent" },
      body: { value: 150, reason: "Typo" },
    });
    expect(bad.status).toBe(422);
    const unknown = await call(putSetting, "/api", {
      ...as,
      params: { key: "nope.nope" },
      body: { value: 1, reason: "New" },
    });
    expect(unknown.status).toBe(404);

    const banner = { enabled: true, message: "Maintenance tonight", level: "warning" };
    const on = await call(putSetting, "/api", {
      ...as,
      params: { key: "ops.maintenance_banner" },
      body: { value: banner, reason: "Planned upgrade" },
    });
    expect(on.status).toBe(204);
    const anon = await anonClient().rpc("platform_notice");
    expect(anon.data).toEqual({ message: "Maintenance tonight", level: "warning" });

    await call(putSetting, "/api", {
      ...as,
      params: { key: "ops.maintenance_banner" },
      body: { value: { ...banner, enabled: false }, reason: "Done" },
    });
    expect((await anonClient().rpc("platform_notice")).data).toBeNull();
    expect((await call(adminSettings, "/api", { token: admin.token })).status).toBe(403);
  });

  // Task 4.11
  it("shows the audit trail across businesses, and records the search", async () => {
    // The suspension in the business-management test above, with its reason.
    const suspended = await call(auditRoute, "/api?action=tenant.suspended", { token: aal2Token });
    expect(suspended.status).toBe(200);
    const entry = (
      suspended.json.data as { action: string; changes: { reason?: string }; actorEmail: string }[]
    )[0];
    expect(entry).toMatchObject({
      action: "tenant.suspended",
      actorEmail: admin.email,
      changes: { reason: "Chargeback investigation" },
    });

    const views = await call(auditRoute, "/api?action=audit_log.&views=true&limit=5", {
      token: aal2Token,
    });
    expect((views.json.data as { action: string }[]).map((e) => e.action)).toContain(
      "audit_log.viewed",
    );

    const bad = await call(auditRoute, "/api?business=nobody-here", { token: aal2Token });
    expect(bad.status).toBe(404);
    expect((await call(auditRoute, "/api", { token: admin.token })).status).toBe(403);
    expect((await call(auditRoute, "/api", { token: user.token })).status).toBe(404);
  });

  it("keeps business management from anyone but a verified admin", async () => {
    expect((await call(adminTenants, "/api", { token: admin.token })).status).toBe(403);
    expect((await call(adminTenants, "/api", { token: user.token })).status).toBe(404);
  });
});
