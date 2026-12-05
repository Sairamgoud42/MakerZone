/**
 * Task 7.1: which staff perform which services, through the real API and
 * PostgREST. (Branch-scoped editors are covered by pgTAP 048.)
 *
 *   Tara owns "Fern": Asha and Ravi at Main; Cut (30 min, ₹400) and Colour
 *   (90 min, ₹1500). Uma owns another business with Ben and Theirs.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  GET as getServiceStaff,
  PUT as putServiceStaff,
} from "@/app/api/v1/services/[id]/staff/route";
import { DELETE as deleteService } from "@/app/api/v1/services/[id]/route";
import { POST as postService } from "@/app/api/v1/services/route";
import { PATCH as patchStaff } from "@/app/api/v1/staff/[id]/route";
import {
  GET as getStaffServices,
  PUT as putStaffServices,
} from "@/app/api/v1/staff/[id]/services/route";
import { POST as postStaff } from "@/app/api/v1/staff/route";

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

describe.skipIf(!INTEGRATION)("staff and services", () => {
  let tara: TestUser, uma: TestUser;
  let fern: string, umas: string;
  let asha: string, ravi: string, ben: string;
  let cut: string, colour: string, theirs: string;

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
  const addStaff = async (user: TestUser, tenantId: string, branchId: string, name: string) => {
    const res = await call(postStaff, "/api/v1/staff", {
      token: user.token,
      tenantId,
      method: "POST",
      body: { displayName: name, branchIds: [branchId] },
    });
    expect(res.status).toBe(201);
    return res.json.id as string;
  };
  const addService = async (
    user: TestUser,
    tenantId: string,
    name: string,
    min: number,
    price: number,
  ) => {
    const res = await call(postService, "/api/v1/services", {
      token: user.token,
      tenantId,
      method: "POST",
      body: { name, durationMin: String(min), price: String(price) },
    });
    expect(res.status).toBe(201);
    return res.json.id as string;
  };

  beforeAll(async () => {
    [tara, uma] = await Promise.all([createUser("tara"), createUser("uma")]);
    const [f, u] = await Promise.all([provision(tara, "Fern"), provision(uma, "Umas")]);
    fern = f.tenantId;
    umas = u.tenantId;
    [asha, ravi, ben, cut, colour, theirs] = await Promise.all([
      addStaff(tara, fern, f.branchId, "Asha"),
      addStaff(tara, fern, f.branchId, "Ravi"),
      addStaff(uma, umas, u.branchId, "Ben"),
      addService(tara, fern, "Cut", 30, 400),
      addService(tara, fern, "Colour", 90, 1500),
      addService(uma, umas, "Theirs", 30, 100),
    ]);
  });

  const as = (user: TestUser = tara) => ({ token: user.token, tenantId: fern });
  const putServices = (staffId: string, services: unknown[], user?: TestUser) =>
    call(putStaffServices, `/api/v1/staff/${staffId}/services`, {
      ...as(user),
      method: "PUT",
      params: { id: staffId },
      body: { services },
    });
  const putStaff = (serviceId: string, staff: unknown[], user?: TestUser) =>
    call(putServiceStaff, `/api/v1/services/${serviceId}/staff`, {
      ...as(user),
      method: "PUT",
      params: { id: serviceId },
      body: { staff },
    });
  const servicesOf = async (staffId: string) => {
    const res = await call(getStaffServices, `/api/v1/staff/${staffId}/services`, {
      ...as(),
      params: { id: staffId },
    });
    expect(res.status).toBe(200);
    return res.json.data as Record<string, unknown>[];
  };
  const staffOf = async (serviceId: string) => {
    const res = await call(getServiceStaff, `/api/v1/services/${serviceId}/staff`, {
      ...as(),
      params: { id: serviceId },
    });
    expect(res.status).toBe(200);
    return res.json.data as Record<string, unknown>[];
  };

  it("gives a staff member services, with their own duration and price", async () => {
    const res = await putServices(asha, [
      { serviceId: cut, durationOverride: "45" },
      { serviceId: colour, priceOverride: "1,800" },
    ]);
    expect(res.status).toBe(204);
    expect(await servicesOf(asha)).toEqual(
      expect.arrayContaining([
        { staffId: asha, serviceId: cut, durationOverride: 45, priceOverride: null },
        { staffId: asha, serviceId: colour, durationOverride: null, priceOverride: 1800 },
      ]),
    );
  });

  it("sets who performs a service, leaving the rest of each list alone", async () => {
    const res = await putStaff(cut, [{ staffId: asha, durationOverride: 45 }, { staffId: ravi }]);
    expect(res.status).toBe(204);
    expect(await staffOf(cut)).toEqual(
      expect.arrayContaining([
        { staffId: asha, serviceId: cut, durationOverride: 45, priceOverride: null },
        { staffId: ravi, serviceId: cut, durationOverride: null, priceOverride: null },
      ]),
    );
    expect(await servicesOf(asha)).toHaveLength(2);

    expect((await putStaff(colour, [])).status).toBe(204);
    expect(await servicesOf(asha)).toEqual([
      { staffId: asha, serviceId: cut, durationOverride: 45, priceOverride: null },
    ]);
  });

  it("refuses bad overrides and duplicates before the database", async () => {
    const res = await putServices(asha, [{ serviceId: cut, durationOverride: "0" }]);
    expect(res.status).toBe(422);
    expect(res.json.error?.code).toBe("VALIDATION_FAILED");
    expect((await putServices(asha, [{ serviceId: cut }, { serviceId: cut }])).status).toBe(422);
    expect(await servicesOf(asha)).toHaveLength(1);
  });

  it("refuses another business's service or staff member", async () => {
    const service = await putServices(asha, [{ serviceId: theirs }]);
    expect(service.status).toBe(422);
    expect(service.json.error).toMatchObject({
      code: "VALIDATION_FAILED",
      message: "Item 1: choose a service of this business.",
    });
    const staff = await putStaff(cut, [{ staffId: ben }]);
    expect(staff.status).toBe(422);
    expect(staff.json.error).toMatchObject({
      message: "Item 1: choose a staff member of this business.",
    });
  });

  it("is not found for another business's staff or service", async () => {
    expect((await putServices(ben, [])).status).toBe(404);
    expect((await putStaff(theirs, [])).status).toBe(404);
    const staff = await call(getStaffServices, `/api/v1/staff/${ben}/services`, {
      ...as(),
      params: { id: ben },
    });
    expect(staff.status).toBe(404);
    const service = await call(getServiceStaff, `/api/v1/services/${theirs}/staff`, {
      ...as(),
      params: { id: theirs },
    });
    expect(service.status).toBe(404);
  });

  it("is forbidden to someone outside the business", async () => {
    const res = await call(getStaffServices, `/api/v1/staff/${asha}/services`, {
      ...as(uma),
      params: { id: asha },
    });
    expect(res.status).toBe(403);
    expect((await putServices(asha, [], uma)).status).toBe(403);
  });

  it("gives former staff no new services, but they can be taken off one", async () => {
    const off = await call(patchStaff, `/api/v1/staff/${ravi}`, {
      ...as(),
      method: "PATCH",
      params: { id: ravi },
      body: { isActive: false },
    });
    expect(off.status).toBe(200);

    const add = await putServices(ravi, [{ serviceId: cut }, { serviceId: colour }]);
    expect(add.status).toBe(422);
    expect(add.json.error).toMatchObject({ message: "Former staff can't be given services." });
    expect((await putStaff(colour, [{ staffId: ravi }])).status).toBe(422);

    expect((await putStaff(cut, [{ staffId: asha, durationOverride: 45 }])).status).toBe(204);
    expect(await staffOf(cut)).toEqual([
      { staffId: asha, serviceId: cut, durationOverride: 45, priceOverride: null },
    ]);
  });

  it("takes a removed service off everyone's list", async () => {
    expect((await putServices(asha, [{ serviceId: cut }, { serviceId: colour }])).status).toBe(204);
    const removed = await call(deleteService, `/api/v1/services/${colour}`, {
      ...as(),
      method: "DELETE",
      params: { id: colour },
    });
    expect(removed.status).toBe(204);
    expect(await servicesOf(asha)).toEqual([
      { staffId: asha, serviceId: cut, durationOverride: null, priceOverride: null },
    ]);
  });
});
