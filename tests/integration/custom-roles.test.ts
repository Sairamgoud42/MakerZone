/**
 * Task 11.8: custom roles through the real routes and PostgREST. The owner
 * adds a role from the catalogue, invites someone with it, changes it (which
 * applies at once), and can delete it only once nobody holds it. (Every rule
 * in detail: pgTAP 090.)
 *
 *   Tara owns "Fern"; Sam joins Fern as "Front desk". Uma owns "Umas".
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as listCustomers, POST as postCustomer } from "@/app/api/v1/customers/route";
import { POST as acceptInvitation } from "@/app/api/v1/invitations/accept/route";
import { POST as invite } from "@/app/api/v1/invitations/route";
import { GET as getPermissions } from "@/app/api/v1/permissions/route";
import { DELETE as deleteRole, PATCH as patchRole } from "@/app/api/v1/roles/[id]/route";
import { GET as getRoles, POST as postRole } from "@/app/api/v1/roles/route";
import type { Role } from "@/modules/tenants/server";

import { INTEGRATION, call, createUser, slug, userClient, type TestUser } from "./support";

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

describe.skipIf(!INTEGRATION)("custom roles", () => {
  let tara: TestUser, sam: TestUser, uma: TestUser;
  let fern: string, umas: string, desk: string;

  const as = (user: TestUser = tara, tenantId = fern) => ({ token: user.token, tenantId });
  const roles = async () => {
    const res = await call(getRoles, "/api/v1/roles", as());
    expect(res.status).toBe(200);
    return res.json.data as Role[];
  };
  const change = (id: string, body: unknown, user: TestUser = tara, tenantId = fern) =>
    call(patchRole, `/api/v1/roles/${id}`, {
      ...as(user, tenantId),
      method: "PATCH",
      params: { id },
      body,
    });
  const remove = (id: string) =>
    call(deleteRole, `/api/v1/roles/${id}`, { ...as(), method: "DELETE", params: { id } });

  beforeAll(async () => {
    [tara, sam, uma] = await Promise.all([
      createUser("tara-roles"),
      createUser("sam-roles"),
      createUser("uma-roles"),
    ]);
    const [f, u] = await Promise.all([
      userClient(tara.token).rpc("provision_tenant", {
        p_slug: slug("fern-roles"),
        p_legal_name: "Fern",
        p_display_name: "Fern",
        p_business_type: "salon",
      }),
      userClient(uma.token).rpc("provision_tenant", {
        p_slug: slug("umas-roles"),
        p_legal_name: "Umas",
        p_display_name: "Umas",
        p_business_type: "salon",
      }),
    ]);
    if (f.error || u.error) throw f.error ?? u.error;
    fern = f.data;
    umas = u.data;
  });

  it("offers the catalogue, marking what the owner may give", async () => {
    const res = await call(getPermissions, "/api/v1/permissions", as());
    expect(res.status).toBe(200);
    const catalogue = res.json.data as { key: string; held: boolean; ownScope: boolean }[];
    expect(catalogue.find((p) => p.key === "core.customer.create")).toMatchObject({
      held: true,
      ownScope: false,
    });
    expect(catalogue.find((p) => p.key === "core.staff.view")).toMatchObject({ ownScope: true });
  });

  it("adds a role, and someone joins with it", async () => {
    const bad = await call(postRole, "/api/v1/roles", {
      ...as(),
      method: "POST",
      body: { name: " ", permissions: [] },
    });
    expect(bad.status).toBe(422);
    const owner = await call(postRole, "/api/v1/roles", {
      ...as(),
      method: "POST",
      body: { name: "owner", permissions: [{ key: "core.customer.view" }] },
    });
    expect(owner.status).toBe(422);
    expect(owner.json.error).toMatchObject({
      details: { issues: [{ path: "name", message: "Another role is already called that." }] },
    });

    const added = await call(postRole, "/api/v1/roles", {
      ...as(),
      method: "POST",
      body: {
        name: "Front desk",
        description: "Books and greets",
        permissions: [{ key: "core.customer.view" }, { key: "core.customer.create" }],
      },
    });
    expect(added.status).toBe(201);
    desk = added.json.id as string;
    expect((await roles()).find((r) => r.id === desk)).toMatchObject({
      name: "Front desk",
      isSystem: false,
      memberCount: 0,
      permissions: [
        { key: "core.customer.create", scope: "all" },
        { key: "core.customer.view", scope: "all" },
      ],
    });

    const invited = await call(invite, "/api/v1/invitations", {
      ...as(),
      method: "POST",
      body: { email: sam.email, roleIds: [desk], branchIds: [], allBranches: true },
    });
    expect(invited.status).toBe(201);
    const accepted = await call(acceptInvitation, "/api/v1/invitations/accept", {
      method: "POST",
      token: sam.token,
      body: { token: tokenFor(sam.email) },
    });
    expect(accepted.status).toBe(200);
    expect((await call(listCustomers, "/api/v1/customers", as(sam))).status).toBe(200);
    const priya = await call(postCustomer, "/api/v1/customers", {
      ...as(sam),
      method: "POST",
      body: { fullName: "Priya" },
    });
    expect(priya.status).toBe(201);
  });

  it("changes the role, which applies at once", async () => {
    const changed = await change(desk, {
      name: "Reception",
      permissions: [{ key: "core.customer.view" }],
    });
    expect(changed.status).toBe(204);
    const ravi = await call(postCustomer, "/api/v1/customers", {
      ...as(sam),
      method: "POST",
      body: { fullName: "Ravi" },
    });
    expect(ravi.status).toBe(403);
  });

  it("keeps system roles, and other businesses, out of reach", async () => {
    const staff = (await roles()).find((r) => r.key === "staff")!;
    const system = await change(staff.id, { name: "Team" });
    expect(system.status).toBe(409);
    expect(system.json.error).toMatchObject({
      message: "System roles can't be changed; copy one into a new role instead.",
    });
    expect((await change(desk, { name: "Mine" }, uma, umas)).status).toBe(404);
    expect((await change(desk, { name: "Mine" }, sam)).status).toBe(403);
  });

  it("deletes a role once nobody holds it", async () => {
    const held = await remove(desk);
    expect(held.status).toBe(409);
    expect(held.json.error).toMatchObject({
      message: "1 person holds this role; give them another role first.",
    });

    const spare = await call(postRole, "/api/v1/roles", {
      ...as(),
      method: "POST",
      body: { name: "Spare", permissions: [{ key: "core.customer.view" }] },
    });
    expect(spare.status).toBe(201);
    const id = spare.json.id as string;
    expect((await remove(id)).status).toBe(204);
    expect((await roles()).some((r) => r.id === id)).toBe(false);
  });
});
