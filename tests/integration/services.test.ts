/**
 * Task 6.3: the services catalogue through the real API and PostgREST.
 *
 *   Quinn owns "Moss" (two branches); Ria owns another business.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as postCategory } from "@/app/api/v1/service-categories/route";
import {
  DELETE as deleteService,
  GET as getService,
  PATCH as patchService,
} from "@/app/api/v1/services/[id]/route";
import { GET as listServices, POST as postService } from "@/app/api/v1/services/route";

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

describe.skipIf(!INTEGRATION)("services catalogue", () => {
  let quinn: TestUser, ria: TestUser;
  let moss: string;
  let main: string, north: string;
  let categoryId: string;
  let serviceId: string;

  beforeAll(async () => {
    [quinn, ria] = await Promise.all([createUser("quinn"), createUser("ria")]);
    const created = await userClient(quinn.token).rpc("provision_tenant", {
      p_slug: slug("moss"),
      p_legal_name: "Moss",
      p_display_name: "Moss",
      p_business_type: "salon",
      p_plan_key: "growth", // two branches
    });
    if (created.error) throw created.error;
    moss = created.data;
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", moss)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;
    const second = await userClient(quinn.token).rpc("create_branch", {
      p_tenant_id: moss,
      p_branch: { name: "North", code: "NORTH" },
    });
    if (second.error) throw second.error;
    north = second.data;
    await userClient(ria.token).rpc("provision_tenant", {
      p_slug: slug("ria"),
      p_legal_name: "Ria",
      p_display_name: "Ria",
      p_business_type: "clinic",
    });
  });

  const as = (user: TestUser) => ({ token: user.token, tenantId: moss });

  it("adds a category", async () => {
    const res = await call(postCategory, "/api/v1/service-categories", {
      ...as(quinn),
      method: "POST",
      body: { name: "Hair" },
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({ name: "Hair", sort: 0 });
    categoryId = res.json.id as string;
  });

  it("adds a service that North does not offer", async () => {
    const res = await call(postService, "/api/v1/services", {
      ...as(quinn),
      method: "POST",
      body: {
        name: "Haircut",
        categoryId,
        durationMin: "45",
        price: "450",
        branches: [{ branchId: north, isOffered: false, price: null }],
      },
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({
      name: "Haircut",
      durationMin: 45,
      price: 450,
      branches: [{ branchId: north, isOffered: false, price: null }],
    });
    serviceId = res.json.id as string;
  });

  it("lists services by branch", async () => {
    const atMain = await call(listServices, `/api/v1/services?branchId=${main}`, as(quinn));
    const atNorth = await call(listServices, `/api/v1/services?branchId=${north}`, as(quinn));
    expect(atMain.json.data).toEqual([expect.objectContaining({ id: serviceId })]);
    expect(atNorth.json.data).toEqual([]);
  });

  it("changes the price", async () => {
    const res = await call(patchService, `/api/v1/services/${serviceId}`, {
      ...as(quinn),
      method: "PATCH",
      params: { id: serviceId },
      body: { price: 499.5 },
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ price: 499.5 });
  });

  it("keeps the catalogue inside the business", async () => {
    const res = await call(getService, `/api/v1/services/${serviceId}`, {
      ...as(ria),
      params: { id: serviceId },
    });
    expect(res.status).toBe(403);
  });

  it("removes the service", async () => {
    const res = await call(deleteService, `/api/v1/services/${serviceId}`, {
      ...as(quinn),
      method: "DELETE",
      params: { id: serviceId },
    });
    expect(res.status).toBe(204);
    const after = await call(getService, `/api/v1/services/${serviceId}`, {
      ...as(quinn),
      params: { id: serviceId },
    });
    expect(after.status).toBe(404);
  });
});
