/**
 * Tasks 5.5–5.6: members, roles and access through the real API and PostgREST.
 *
 *   Kiran owns "Mint" (Starter: 3 users). Lata (staff) and Ravi (branch
 *   manager) join by invitation. Kiran deactivates and reactivates Lata and
 *   changes her roles; Ravi may see the team but not change anyone.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as acceptInvitation } from "@/app/api/v1/invitations/accept/route";
import { POST as invite } from "@/app/api/v1/invitations/route";
import { PUT as putAccess } from "@/app/api/v1/members/[id]/access/route";
import { PATCH as patchMember } from "@/app/api/v1/members/[id]/route";
import { GET as listMembers } from "@/app/api/v1/members/route";
import { GET as listRoles } from "@/app/api/v1/roles/route";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  slug,
  userClient,
  type TestUser,
} from "./support";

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

interface MemberJson {
  id: string;
  email: string;
  status: string;
  isOwner: boolean;
  isSelf: boolean;
  roles: { key: string }[];
}

describe.skipIf(!INTEGRATION)("members", () => {
  let kiran: TestUser, lata: TestUser, ravi: TestUser;
  let mint: string;
  let role: Record<string, string> = {};

  const members = async (user: TestUser) => {
    const res = await call(listMembers, "/api/v1/members", { token: user.token, tenantId: mint });
    return {
      status: res.status,
      code: res.json.error?.code,
      data: (res.json.data ?? []) as MemberJson[],
    };
  };

  beforeAll(async () => {
    [kiran, lata, ravi] = await Promise.all(["kiran", "lata", "ravi"].map(createUser));
    const created = await userClient(kiran.token).rpc("provision_tenant", {
      p_slug: slug("mint"),
      p_legal_name: "Mint",
      p_display_name: "Mint",
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    mint = created.data;

    const roles = await adminClient().from("roles").select("id, key").eq("tenant_id", mint);
    role = Object.fromEntries(roles.data!.map((r) => [r.key, r.id]));

    for (const [user, key] of [
      [lata, "staff"],
      [ravi, "branch_manager"],
    ] as const) {
      const invited = await call(invite, "/api/v1/invitations", {
        method: "POST",
        token: kiran.token,
        tenantId: mint,
        body: { email: user.email, roleIds: [role[key]], allBranches: true, branchIds: [] },
      });
      expect(invited.status).toBe(201);
      const accepted = await call(acceptInvitation, "/api/v1/invitations/accept", {
        method: "POST",
        token: user.token,
        body: { token: tokenFor(user.email) },
      });
      expect(accepted.status).toBe(200);
    }
  }, 60_000);

  it("lists the team with emails and roles, owner first", async () => {
    const { status, data } = await members(kiran);
    expect(status).toBe(200);
    expect(data).toHaveLength(3);
    expect(data[0]).toMatchObject({ email: kiran.email, isOwner: true, isSelf: true });
    expect(data.find((m) => m.email === lata.email)?.roles.map((r) => r.key)).toEqual(["staff"]);
  });

  it("lets a branch manager see the team but not deactivate anyone", async () => {
    const { status, data } = await members(ravi);
    expect(status).toBe(200);
    const target = data.find((m) => m.email === lata.email)!;
    const res = await call(patchMember, `/api/v1/members/${target.id}`, {
      method: "PATCH",
      token: ravi.token,
      tenantId: mint,
      params: { id: target.id },
      body: { status: "suspended" },
    });
    expect(res.status).toBe(403);
  });

  it("deactivates and reactivates a member; a deactivated member loses access", async () => {
    const target = (await members(kiran)).data.find((m) => m.email === lata.email)!;
    const patch = (status: string) =>
      call(patchMember, `/api/v1/members/${target.id}`, {
        method: "PATCH",
        token: kiran.token,
        tenantId: mint,
        params: { id: target.id },
        body: { status },
      });

    // Staff cannot list users either way: the error code shows whether Lata is still a member.
    expect((await members(lata)).code).toBe("FORBIDDEN");

    expect((await patch("suspended")).status).toBe(200);
    expect((await members(kiran)).data.find((m) => m.id === target.id)?.status).toBe("suspended");
    expect((await members(lata)).code).toBe("NOT_A_MEMBER");

    expect((await patch("active")).status).toBe(200);
    expect((await members(kiran)).data.find((m) => m.id === target.id)?.status).toBe("active");
    expect((await members(lata)).code).toBe("FORBIDDEN");
  });

  it("protects the owner", async () => {
    const owner = (await members(kiran)).data.find((m) => m.isOwner)!;
    const res = await call(patchMember, `/api/v1/members/${owner.id}`, {
      method: "PATCH",
      token: kiran.token,
      tenantId: mint,
      params: { id: owner.id },
      body: { status: "suspended" },
    });
    expect(res.status).toBe(409);
  });

  it("lists roles for those who may see them", async () => {
    const owner = await call(listRoles, "/api/v1/roles", { token: kiran.token, tenantId: mint });
    expect(owner.status).toBe(200);
    const roles = owner.json.data as { key: string; isLocked: boolean; memberCount: number }[];
    expect(roles[0]).toMatchObject({ key: "owner", isLocked: true, memberCount: 1 });

    const staff = await call(listRoles, "/api/v1/roles", { token: lata.token, tenantId: mint });
    expect(staff.status).toBe(403);
  });

  it("changes a member's roles; only someone with user.update may", async () => {
    const target = (await members(kiran)).data.find((m) => m.email === lata.email)!;
    const put = (user: TestUser, body: unknown) =>
      call(putAccess, `/api/v1/members/${target.id}/access`, {
        method: "PUT",
        token: user.token,
        tenantId: mint,
        params: { id: target.id },
        body,
      });

    const byRavi = await put(ravi, { roleIds: [role.accountant], allBranches: true });
    expect(byRavi.status).toBe(403);

    const asOwner = await put(kiran, { roleIds: [role.owner], allBranches: true });
    expect(asOwner.status).toBe(422);

    const ok = await put(kiran, {
      roleIds: [role.staff, role.accountant],
      allBranches: true,
    });
    expect(ok.status).toBe(200);
    const after = (await members(kiran)).data.find((m) => m.id === target.id)!;
    expect(after.roles.map((r) => r.key).sort()).toEqual(["accountant", "staff"]);
  });
});
