/**
 * Task 6.2: staff profiles through the real API and PostgREST.
 *
 *   Omar owns "Sage"; Pia owns another business.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as getStaff, PATCH as patchStaff } from "@/app/api/v1/staff/[id]/route";
import { GET as listStaff, POST as postStaff } from "@/app/api/v1/staff/route";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  slug,
  userClient,
  type TestUser,
} from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

describe.skipIf(!INTEGRATION)("staff", () => {
  let omar: TestUser, pia: TestUser;
  let sage: string;
  let main: string;
  let staffId: string;

  beforeAll(async () => {
    [omar, pia] = await Promise.all([createUser("omar"), createUser("pia")]);
    const created = await userClient(omar.token).rpc("provision_tenant", {
      p_slug: slug("sage"),
      p_legal_name: "Sage",
      p_display_name: "Sage",
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    sage = created.data;
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", sage)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;
    await userClient(pia.token).rpc("provision_tenant", {
      p_slug: slug("pia"),
      p_legal_name: "Pia",
      p_display_name: "Pia",
      p_business_type: "clinic",
    });
  });

  const as = (user: TestUser) => ({ token: user.token, tenantId: sage });

  it("adds a staff member at a branch", async () => {
    const res = await call(postStaff, "/api/v1/staff", {
      ...as(omar),
      method: "POST",
      body: { displayName: "Asha", designation: "Stylist", branchIds: [main], colour: "#0891B2" },
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({
      displayName: "Asha",
      colour: "#0891b2",
      branchIds: [main],
      isBookable: true,
      isActive: true,
    });
    staffId = res.json.id as string;
  });

  it("refuses a profile without a branch", async () => {
    const res = await call(postStaff, "/api/v1/staff", {
      ...as(omar),
      method: "POST",
      body: { displayName: "Nobody", branchIds: [] },
    });
    expect(res.status).toBe(422);
  });

  it("lists staff by branch", async () => {
    const res = await call(listStaff, `/api/v1/staff?branchId=${main}`, as(omar));
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual([expect.objectContaining({ id: staffId })]);
  });

  it("deactivates, which hides them from the default list", async () => {
    const res = await call(patchStaff, `/api/v1/staff/${staffId}`, {
      ...as(omar),
      method: "PATCH",
      params: { id: staffId },
      body: { isActive: false },
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ isActive: false });
    const list = await call(listStaff, "/api/v1/staff", as(omar));
    expect(list.json.data).toEqual([]);
  });

  it("keeps staff inside their business", async () => {
    const res = await call(getStaff, `/api/v1/staff/${staffId}`, {
      ...as(pia),
      params: { id: staffId },
    });
    expect(res.status).toBe(403);
    expect(res.json.error?.code).toBe("NOT_A_MEMBER");
  });
});
