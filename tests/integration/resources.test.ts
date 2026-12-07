/**
 * Task 7.3: rooms, chairs and machines, through the real API and PostgREST.
 * (Branch-scoped admins and branch managers are covered by pgTAP 051.)
 *
 *   Tara owns "Fern" with Massage and Facial. Uma owns another business with
 *   Theirs.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  DELETE as deleteResource,
  GET as getResource,
  PATCH as patchResource,
} from "@/app/api/v1/resources/[id]/route";
import { GET as getResources, POST as postResource } from "@/app/api/v1/resources/route";
import { DELETE as deleteService } from "@/app/api/v1/services/[id]/route";
import { POST as postService } from "@/app/api/v1/services/route";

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

describe.skipIf(!INTEGRATION)("resources", () => {
  let tara: TestUser, uma: TestUser;
  let fern: string, umas: string, main: string;
  let massage: string, facial: string, theirs: string;

  const provision = async (user: TestUser, name: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(name.toLowerCase()),
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", created.data)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    return { tenantId: created.data, branchId: branch.data.id };
  };
  const addService = async (user: TestUser, tenantId: string, name: string) => {
    const res = await call(postService, "/api/v1/services", {
      token: user.token,
      tenantId,
      method: "POST",
      body: { name, durationMin: "60", price: "1000" },
    });
    expect(res.status).toBe(201);
    return res.json.id as string;
  };

  beforeAll(async () => {
    [tara, uma] = await Promise.all([createUser("tara"), createUser("uma")]);
    const [f, u] = await Promise.all([provision(tara, "Fern"), provision(uma, "Umas")]);
    fern = f.tenantId;
    umas = u.tenantId;
    main = f.branchId;
    [massage, facial, theirs] = await Promise.all([
      addService(tara, fern, "Massage"),
      addService(tara, fern, "Facial"),
      addService(uma, umas, "Theirs"),
    ]);
  });

  const as = (user: TestUser = tara, tenantId = fern) => ({ token: user.token, tenantId });
  const post = (body: unknown) =>
    call(postResource, "/api/v1/resources", { ...as(), method: "POST", body });
  const patch = (id: string, body: unknown, user?: TestUser) =>
    call(patchResource, `/api/v1/resources/${id}`, {
      ...as(user),
      method: "PATCH",
      params: { id },
      body,
    });
  const list = async (query = "") => {
    const res = await call(getResources, `/api/v1/resources${query}`, as());
    expect(res.status).toBe(200);
    return res.json.data as { name: string; isActive: boolean }[];
  };
  let room: string;

  it("adds a room for some services, once per name at a branch", async () => {
    const res = await post({
      branchId: main,
      name: "Room 1",
      type: "room",
      serviceIds: [massage, facial],
    });
    expect(res.status).toBe(201);
    room = res.json.id as string;
    expect(res.json).toEqual({
      id: room,
      branchId: main,
      name: "Room 1",
      type: "room",
      isActive: true,
      serviceIds: [massage, facial].sort(),
    });

    const twice = await post({ branchId: main, name: "room 1", type: "room" });
    expect(twice.status).toBe(409);
    expect(twice.json.error).toMatchObject({
      code: "CONFLICT",
      message: "There's already one with that name at this branch.",
    });

    const theirsToo = await post({
      branchId: main,
      name: "Room 2",
      type: "room",
      serviceIds: [theirs],
    });
    expect(theirsToo.status).toBe(422);
    expect(theirsToo.json.error).toMatchObject({
      message: "Service 1: choose a service of this business.",
    });
    expect((await post({ branchId: main, name: "Bed", type: "bed" })).status).toBe(422);
  });

  it("changes a room and lists those in use", async () => {
    expect((await post({ branchId: main, name: "Laser", type: "machine" })).status).toBe(201);
    const res = await patch(room, { isActive: false, serviceIds: [massage] });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ name: "Room 1", isActive: false, serviceIds: [massage] });

    expect((await list()).map((r) => r.name)).toEqual(["Laser"]);
    expect((await list(`?branchId=${main}&includeInactive=true`)).map((r) => r.name)).toEqual([
      "Laser",
      "Room 1",
    ]);
    expect((await patch(room, { branchId: main })).status).toBe(422);
  });

  it("lets a removed service go", async () => {
    const removed = await call(deleteService, `/api/v1/services/${massage}`, {
      ...as(),
      method: "DELETE",
      params: { id: massage },
    });
    expect(removed.status).toBe(204);
    const read = await call(getResource, `/api/v1/resources/${room}`, {
      ...as(),
      params: { id: room },
    });
    expect(read.json).toMatchObject({ serviceIds: [] });
  });

  it("keeps resources inside the business", async () => {
    const elsewhere = await call(getResource, `/api/v1/resources/${room}`, {
      ...as(uma, umas),
      params: { id: room },
    });
    expect(elsewhere.status).toBe(404);
    expect((await patch(room, { name: "Mine" }, uma)).status).toBe(403);
    const theirList = await call(getResources, "/api/v1/resources", as(uma, umas));
    expect(theirList.json.data).toEqual([]);
  });

  it("removes a room, freeing its name", async () => {
    const removed = await call(deleteResource, `/api/v1/resources/${room}`, {
      ...as(),
      method: "DELETE",
      params: { id: room },
    });
    expect(removed.status).toBe(204);
    expect(
      (await call(getResource, `/api/v1/resources/${room}`, { ...as(), params: { id: room } }))
        .status,
    ).toBe(404);
    expect((await post({ branchId: main, name: "Room 1", type: "room" })).status).toBe(201);
  });
});
