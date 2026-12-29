/**
 * Task 11.5: customer groups and follow-ups through the real API and
 * PostgREST. (The rules are covered by pgTAP 087.)
 *
 *   Gita owns "Glow" (Professional: CRM). Omar owns "Plain" on Starter, which
 *   has no CRM.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as postMembers } from "@/app/api/v1/customer-groups/[id]/members/route";
import {
  DELETE as deleteGroup,
  PATCH as patchGroup,
} from "@/app/api/v1/customer-groups/[id]/route";
import { GET as getGroups, POST as postGroup } from "@/app/api/v1/customer-groups/route";
import { GET as getCustomers, POST as postCustomer } from "@/app/api/v1/customers/route";
import { PATCH as patchFollowUp } from "@/app/api/v1/follow-ups/[id]/route";
import { GET as getAssignees } from "@/app/api/v1/follow-ups/assignees/route";
import { GET as getFollowUps, POST as postFollowUp } from "@/app/api/v1/follow-ups/route";

import { INTEGRATION, call, createUser, slug, userClient, type TestUser } from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

describe.skipIf(!INTEGRATION)("customer groups and follow-ups", () => {
  let gita: TestUser, omar: TestUser;
  let glow: string, plain: string, priya: string, group: string, followUp: string;

  const provision = async (user: TestUser, name: string, plan: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(`crmf-${name.toLowerCase()}`),
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "salon",
      p_plan_key: plan,
    });
    if (created.error) throw created.error;
    return created.data;
  };
  const as = (user: TestUser, tenantId: string) => ({ token: user.token, tenantId });
  const send = (method: string, body?: unknown, params?: { id: string }) => ({
    ...as(gita, glow),
    method,
    body,
    params,
  });
  const customer = async (fullName: string) => {
    const created = await call(postCustomer, "/api/v1/customers", send("POST", { fullName }));
    expect(created.status).toBe(201);
    return created.json.id as string;
  };

  beforeAll(async () => {
    [gita, omar] = await Promise.all([createUser("gita-crmf"), createUser("omar-crmf")]);
    [glow, plain] = await Promise.all([
      provision(gita, "Glow", "professional"),
      provision(omar, "Plain", "starter"),
    ]);
    priya = await customer("Priya");
    await customer("Ravi");
  });

  it("keeps a group of customers", async () => {
    const created = await call(
      postGroup,
      "/api/v1/customer-groups",
      send("POST", { name: " Brides  2027 " }),
    );
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ name: "Brides 2027" });
    group = created.json.id as string;
    const again = await call(
      postGroup,
      "/api/v1/customer-groups",
      send("POST", { name: "brides 2027" }),
    );
    expect(again.status).toBe(409);

    const members = await call(
      postMembers,
      `/api/v1/customer-groups/${group}/members`,
      send("POST", { add: [priya] }, { id: group }),
    );
    expect(members.json).toEqual({ customerCount: 1 });
    const groups = await call(getGroups, "/api/v1/customer-groups", as(gita, glow));
    expect(groups.json).toEqual({ data: [{ id: group, name: "Brides 2027", customerCount: 1 }] });
    const inIt = await call(getCustomers, `/api/v1/customers?groupId=${group}`, as(gita, glow));
    expect(inIt.json).toMatchObject({ total: 1, items: [{ id: priya }] });
  });

  it("adds, lists, moves and finishes a follow-up", async () => {
    const assignees = await call(getAssignees, "/api/v1/follow-ups/assignees", as(gita, glow));
    const [me] = assignees.json.data as { id: string }[];
    const dueAt = new Date(Date.now() + 86_400_000).toISOString();
    const created = await call(
      postFollowUp,
      "/api/v1/follow-ups",
      send("POST", { customerId: priya, note: "Call about the package", dueAt }),
    );
    expect(created.status).toBe(201);
    followUp = created.json.id as string;
    const list = async (query: string) =>
      (await call(getFollowUps, `/api/v1/follow-ups?${query}`, as(gita, glow))).json;
    expect(await list(`customerId=${priya}&assignedTo=${me.id}`)).toMatchObject({
      total: 1,
      overdue: 0,
      items: [{ id: followUp, customerName: "Priya", assignedTo: me.id, mayChange: true }],
    });

    const change = (body: unknown) =>
      call(patchFollowUp, `/api/v1/follow-ups/${followUp}`, send("PATCH", body, { id: followUp }));
    const far = await change({ dueAt: "2099-01-01T00:00:00Z" });
    expect(far.status).toBe(422);
    expect(far.json).toMatchObject({ error: { details: { issues: [{ path: "dueAt" }] } } });
    expect((await change({ status: "done" })).status).toBe(204);
    expect(await list("state=open")).toMatchObject({ total: 0 });
    expect(await list("state=closed")).toMatchObject({ total: 1, items: [{ status: "done" }] });
  });

  it("is out of reach for another business, and without the module", async () => {
    const other = await call(getGroups, "/api/v1/customer-groups", as(omar, plain));
    expect(other.status).toBe(403);
    expect((await call(getFollowUps, "/api/v1/follow-ups", as(omar, plain))).status).toBe(403);
    const rows = await Promise.all([
      userClient(omar.token).from("customer_groups").select("id"),
      userClient(omar.token).from("follow_ups").select("id"),
      userClient(omar.token).from("customer_group_members").select("customer_id"),
    ]);
    expect(rows.map((r) => r.data)).toEqual([[], [], []]);
  });

  it("renames and deletes the group, keeping its customers", async () => {
    const renamed = await call(
      patchGroup,
      `/api/v1/customer-groups/${group}`,
      send("PATCH", { name: "Brides" }, { id: group }),
    );
    expect(renamed.json).toEqual({ id: group, name: "Brides" });
    const gone = await call(
      deleteGroup,
      `/api/v1/customer-groups/${group}`,
      send("DELETE", undefined, { id: group }),
    );
    expect(gone.status).toBe(204);
    const everyone = await call(getCustomers, "/api/v1/customers", as(gita, glow));
    expect(everyone.json).toMatchObject({ total: 2 });
  });
});
