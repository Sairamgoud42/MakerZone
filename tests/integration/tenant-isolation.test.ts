/**
 * Task 3.10: two demo businesses, fully isolated (Phase 3 exit criterion).
 *
 *   A "Glow" (Growth): Asha owner · Sam staff (Main) · Mona branch manager (North)
 *   B "Care" (Starter): Bala owner
 *
 * Through the real API and PostgREST with real tokens: cross-business access,
 * header tampering, role escalation, suspended members and businesses,
 * read-only subscriptions. Members join through the real invitation flow.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as getBranch, PATCH as patchBranch } from "@/app/api/v1/branches/[id]/route";
import { GET as listBranches, POST as createBranch } from "@/app/api/v1/branches/route";
import { POST as acceptInvitation } from "@/app/api/v1/invitations/accept/route";
import { GET as listInvitations, POST as invite } from "@/app/api/v1/invitations/route";
import { PUT as switchContext } from "@/app/api/v1/me/active-context/route";
import { GET as meContext } from "@/app/api/v1/me/context/route";
import { GET as me } from "@/app/api/v1/me/route";
import { GET as listNotifications } from "@/app/api/v1/notifications/route";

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
// Outside a Next.js request there is no after(); dispatching is tested elsewhere.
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

let asha: TestUser, bala: TestUser, sam: TestUser, mona: TestUser, outsider: TestUser;
const A = { id: "", main: "", north: "", roles: {} as Record<string, string> };
const B = { id: "", main: "" };

describe.skipIf(!INTEGRATION)("tenant isolation (API + RLS, local Supabase)", () => {
  beforeAll(async () => {
    [asha, bala, sam, mona, outsider] = await Promise.all(
      ["asha", "bala", "sam", "mona", "outsider"].map(createUser),
    );

    // Businesses through the real provisioning function.
    const a = await userClient(asha.token).rpc("provision_tenant", {
      p_slug: slug("glow"),
      p_legal_name: "Glow Pvt Ltd",
      p_display_name: "Glow",
      p_business_type: "salon",
      p_plan_key: "growth",
    });
    const b = await userClient(bala.token).rpc("provision_tenant", {
      p_slug: slug("care"),
      p_legal_name: "Care Pvt Ltd",
      p_display_name: "Care",
      p_business_type: "clinic",
    });
    if (a.error || b.error) throw a.error ?? b.error;
    A.id = a.data;
    B.id = b.data;

    const admin = adminClient();
    const branches = await admin
      .from("tenant_branches")
      .select("id, tenant_id")
      .eq("is_default", true)
      .in("tenant_id", [A.id, B.id]);
    A.main = branches.data!.find((r) => r.tenant_id === A.id)!.id;
    B.main = branches.data!.find((r) => r.tenant_id === B.id)!.id;
    const roles = await admin.from("roles").select("id, key").eq("tenant_id", A.id);
    A.roles = Object.fromEntries(roles.data!.map((r) => [r.key, r.id]));

    // A second branch for A (Growth allows two).
    const north = await call(createBranch, "/api/v1/branches", {
      method: "POST",
      token: asha.token,
      tenantId: A.id,
      body: { name: "North", code: "NORTH" },
    });
    expect(north.status).toBe(201);
    A.north = north.json.id as string;

    // Sam (staff, Main) and Mona (branch manager, North) join by invitation.
    for (const [user, role, branch] of [
      [sam, "staff", A.main],
      [mona, "branch_manager", A.north],
    ] as const) {
      const sentInvite = await call(invite, "/api/v1/invitations", {
        method: "POST",
        token: asha.token,
        tenantId: A.id,
        body: {
          email: user.email,
          roleIds: [A.roles[role]],
          branchIds: [branch],
          allBranches: false,
        },
      });
      expect(sentInvite.status).toBe(201);
      const accepted = await call(acceptInvitation, "/api/v1/invitations/accept", {
        method: "POST",
        token: user.token,
        body: { token: tokenFor(user.email) },
      });
      expect(accepted.status).toBe(200);
    }
  }, 60_000);

  describe("cross-business access", () => {
    it("lists only the caller's own businesses", async () => {
      const res = await call(me, "/api/v1/me", { token: asha.token });
      expect(res.status).toBe(200);
      expect((res.json.workspaces as { tenantId: string }[]).map((w) => w.tenantId)).toEqual([
        A.id,
      ]);
    });

    it("refuses another business named in X-Tenant-Id", async () => {
      for (const handler of [listBranches, listInvitations, meContext]) {
        const res = await call(handler, "/api", { token: asha.token, tenantId: B.id });
        expect(res.status).toBe(403);
        expect(res.json.error?.code).toBe("NOT_A_MEMBER");
      }
    });

    it("does not reveal another business's branch, even by id", async () => {
      const read = await call(getBranch, `/api/v1/branches/${B.main}`, {
        token: asha.token,
        tenantId: A.id,
        params: { id: B.main },
      });
      expect(read.status).toBe(404);
      const write = await call(patchBranch, `/api/v1/branches/${B.main}`, {
        method: "PATCH",
        token: asha.token,
        tenantId: A.id,
        params: { id: B.main },
        body: { name: "Hijacked" },
      });
      expect(write.status).toBe(404);
    });

    it("refuses to switch to another business", async () => {
      const res = await call(switchContext, "/api/v1/me/active-context", {
        method: "PUT",
        token: asha.token,
        body: { tenantId: B.id },
      });
      expect(res.status).toBe(403);
    });

    it("keeps the data API (PostgREST) isolated too", async () => {
      const db = userClient(asha.token);
      const tenants = await db.from("tenants").select("id");
      expect(tenants.data!.map((t) => t.id)).toEqual([A.id]);
      const branches = await db.from("tenant_branches").select("id").eq("tenant_id", B.id);
      expect(branches.data).toEqual([]);
      const members = await db.from("tenant_users").select("id").eq("tenant_id", B.id);
      expect(members.data).toEqual([]);
      const context = await db.rpc("access_context", { p_tenant_id: B.id });
      expect(context.data).toBeNull();
      const update = await db.rpc("update_branch", {
        p_branch_id: B.main,
        p_changes: { name: "x" },
      });
      expect(update.error?.code).toBe("P0002");
      const audit = await db.rpc("write_audit_log", {
        p_tenant_id: B.id,
        p_action: "customer.exported",
        p_entity_type: "customer",
      });
      expect(audit.error?.code).toBe("42501");
    });

    it("gives someone without a business nothing", async () => {
      const res = await call(meContext, "/api/v1/me/context", { token: outsider.token });
      expect(res.status).toBe(403);
      const db = userClient(outsider.token);
      expect((await db.from("tenant_branches").select("id")).data).toEqual([]);
      expect((await db.from("in_app_notifications").select("id")).data).toEqual([]);
    });

    it("shows each user only their own in-app notifications", async () => {
      const seeded = await adminClient()
        .from("in_app_notifications")
        .insert([
          { tenant_id: A.id, user_id: asha.id, title: "For Asha", body: "A" },
          { tenant_id: B.id, user_id: bala.id, title: "For Bala", body: "B" },
        ]);
      expect(seeded.error).toBeNull();
      const ashaList = await call(listNotifications, "/api/v1/notifications", {
        token: asha.token,
      });
      const balaList = await call(listNotifications, "/api/v1/notifications", {
        token: bala.token,
      });
      const ids = (r: typeof ashaList) => (r.json.data as { id: string }[]).map((n) => n.id);
      const titles = (r: typeof ashaList) =>
        (r.json.data as { title: string }[]).map((n) => n.title);
      expect(titles(ashaList)).toContain("For Asha");
      expect(titles(ashaList)).not.toContain("For Bala");
      expect(titles(balaList)).toEqual(["For Bala"]);
      expect(ids(ashaList).some((id) => ids(balaList).includes(id))).toBe(false);
    });
  });

  describe("header tampering", () => {
    it("rejects malformed and incomplete headers", async () => {
      const bad = await call(listBranches, "/api", { token: asha.token, tenantId: "not-a-uuid" });
      expect(bad.status).toBe(422);
      const branchOnly = await call(listBranches, "/api", { token: asha.token, branchId: A.main });
      expect(branchOnly.status).toBe(422);
    });

    it("rejects a branch of another business in X-Branch-Id", async () => {
      const res = await call(meContext, "/api", {
        token: asha.token,
        tenantId: A.id,
        branchId: B.main,
      });
      expect(res.status).toBe(403);
    });

    it("rejects a branch outside the member's scope", async () => {
      const res = await call(meContext, "/api", {
        token: sam.token,
        tenantId: A.id,
        branchId: A.north,
      });
      expect(res.status).toBe(403);
    });

    it("ignores a forged cookie and falls back to the caller's own business", async () => {
      const res = await call(meContext, "/api", {
        token: asha.token,
        headers: { cookie: `mz_tenant=${B.id}; mz_branch=${B.main}` },
      });
      expect(res.status).toBe(200);
      expect((res.json.tenant as { id: string }).id).toBe(A.id);
    });

    it("does not accept a token that is not a real session", async () => {
      const res = await call(listBranches, "/api", { token: "not.a.jwt", tenantId: A.id });
      expect(res.status).toBe(401);
    });
  });

  describe("role escalation", () => {
    it("staff cannot create branches or invite", async () => {
      const branch = await call(createBranch, "/api", {
        method: "POST",
        token: sam.token,
        tenantId: A.id,
        body: { name: "Mine", code: "MINE" },
      });
      expect(branch.status).toBe(403);
      const invitation = await call(invite, "/api", {
        method: "POST",
        token: sam.token,
        tenantId: A.id,
        body: { email: "x@example.com", roleIds: [A.roles.staff], allBranches: true },
      });
      expect(invitation.status).toBe(403);
    });

    it("a branch manager cannot grant permissions they do not hold", async () => {
      const res = await call(invite, "/api", {
        method: "POST",
        token: mona.token,
        tenantId: A.id,
        body: {
          email: "y@example.com",
          roleIds: [A.roles.business_admin],
          branchIds: [A.north],
          allBranches: false,
        },
      });
      expect(res.status).toBe(403);
    });

    it("a branch manager edits their own branch only", async () => {
      const own = await call(patchBranch, "/api", {
        method: "PATCH",
        token: mona.token,
        tenantId: A.id,
        params: { id: A.north },
        body: { phone: "+919876543210" },
      });
      expect(own.status).toBe(200);
      const other = await call(patchBranch, "/api", {
        method: "PATCH",
        token: mona.token,
        tenantId: A.id,
        params: { id: A.main },
        body: { name: "Taken over" },
      });
      expect(other.status).toBe(403);
    });

    it("nobody can give themselves a role or ownership through the data API", async () => {
      const db = userClient(sam.token);
      const membership = await adminClient()
        .from("tenant_users")
        .select("id")
        .eq("tenant_id", A.id)
        .eq("user_id", sam.id)
        .single();

      const role = await db.from("user_roles").insert({
        tenant_id: A.id,
        tenant_user_id: membership.data!.id,
        role_id: A.roles.owner,
      });
      expect(role.error?.code).toBe("42501");
      const owner = await db.from("tenant_users").update({ is_owner: true }).eq("user_id", sam.id);
      expect(owner.error?.code).toBe("42501");
      const permission = await db.from("role_permissions").insert({
        tenant_id: A.id,
        role_id: A.roles.staff,
        permission_key: "business_admin.branch.create",
      });
      expect(permission.error?.code).toBe("42501");
      const branch = await db
        .from("tenant_branches")
        .insert({ tenant_id: A.id, name: "X", code: "X" });
      expect(branch.error?.code).toBe("42501");
    });
  });

  describe("subscriptions", () => {
    it("a read-only subscription allows reading but not writing", async () => {
      const admin = adminClient();
      await admin
        .from("subscriptions")
        .update({
          status: "read_only",
          read_only_ends_at: new Date(Date.now() + 86_400_000).toISOString(),
        })
        .eq("tenant_id", B.id);

      const read = await call(listBranches, "/api", { token: bala.token, tenantId: B.id });
      expect(read.status).toBe(200);
      const write = await call(createBranch, "/api", {
        method: "POST",
        token: bala.token,
        tenantId: B.id,
        body: { name: "Second", code: "TWO" },
      });
      expect(write.status).toBe(402);
      expect(write.json.error?.code).toBe("SUBSCRIPTION_READ_ONLY");
    });
  });

  // Last: these change memberships and the business itself.
  describe("suspension", () => {
    it("a suspended member loses access at once", async () => {
      await adminClient()
        .from("tenant_users")
        .update({ status: "suspended" })
        .eq("tenant_id", A.id)
        .eq("user_id", sam.id);

      const context = await call(meContext, "/api", { token: sam.token, tenantId: A.id });
      expect(context.status).toBe(403);
      const mine = await call(me, "/api/v1/me", { token: sam.token });
      expect(mine.json.workspaces).toEqual([]);
      const db = userClient(sam.token);
      expect((await db.from("tenant_branches").select("id")).data).toEqual([]);
      expect((await db.from("tenants").select("id")).data).toEqual([]);
    });

    it("a suspended business blocks its own owner", async () => {
      await adminClient().from("tenants").update({ status: "suspended" }).eq("id", A.id);

      const write = await call(createBranch, "/api", {
        method: "POST",
        token: asha.token,
        tenantId: A.id,
        body: { name: "Third", code: "THREE" },
      });
      expect(write.status).toBe(403);
      const db = await userClient(asha.token).rpc("update_branch", {
        p_branch_id: A.main,
        p_changes: { name: "Still mine?" },
      });
      expect(db.error?.code).toBe("MZ005");
    });
  });
});
