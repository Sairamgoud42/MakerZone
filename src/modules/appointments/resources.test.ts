import { describe, expect, it } from "vitest";

import {
  listResourcesQuerySchema,
  resourceSchema,
  resourcesForBooking,
  updateResourceSchema,
  type Resource,
} from "./resources";

const MAIN = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const NORTH = "6fa459ea-ee8a-4ca4-894e-db77e160355e";
const MASSAGE = "9b2c3a6e-6c1f-4f4b-9d7e-2b8f1a0c5d11";
const FACIAL = "3f1d7b52-8a4e-4c2a-b6f0-7e9d2c4a1b22";

const messages = (result: { error?: { issues: { message: string; path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`) ?? [];

describe("resourceSchema", () => {
  it("parses a resource, in use and for no services unless told", () => {
    expect(resourceSchema.parse({ branchId: MAIN, name: " Room 1 ", type: "room" })).toEqual({
      branchId: MAIN,
      name: "Room 1",
      type: "room",
      isActive: true,
      serviceIds: [],
    });
    expect(
      resourceSchema.parse({
        branchId: MAIN,
        name: "Laser",
        type: "machine",
        isActive: false,
        serviceIds: [MASSAGE, FACIAL],
      }),
    ).toMatchObject({ isActive: false, serviceIds: [MASSAGE, FACIAL] });
  });

  it("refuses a missing name or branch, an unknown type and repeated services", () => {
    expect(
      messages(resourceSchema.safeParse({ branchId: "main", name: " ", type: "bed" })),
    ).toEqual([
      "branchId: Choose a branch.",
      "name: Give it a name.",
      "type: Choose room, chair, machine or other.",
    ]);
    expect(
      messages(
        resourceSchema.safeParse({
          branchId: MAIN,
          name: "Room 1",
          type: "room",
          serviceIds: [MASSAGE, MASSAGE],
        }),
      ),
    ).toEqual(["serviceIds: List each service once."]);
    expect(
      resourceSchema.safeParse({ branchId: MAIN, name: "Room 1", type: "room", capacity: 2 })
        .success,
    ).toBe(false);
  });
});

describe("updateResourceSchema", () => {
  it("keeps only what changes, and never the branch", () => {
    expect(updateResourceSchema.parse({ isActive: false })).toEqual({ isActive: false });
    expect(updateResourceSchema.parse({ name: "Room A", serviceIds: [] })).toEqual({
      name: "Room A",
      serviceIds: [],
    });
    expect(updateResourceSchema.safeParse({ branchId: NORTH }).success).toBe(false);
  });
});

describe("listResourcesQuerySchema", () => {
  it("parses a branch and whether to include those not in use", () => {
    expect(listResourcesQuerySchema.parse({})).toEqual({ includeInactive: false });
    expect(listResourcesQuerySchema.parse({ branchId: MAIN, includeInactive: "true" })).toEqual({
      branchId: MAIN,
      includeInactive: true,
    });
    expect(listResourcesQuerySchema.parse({ branchId: "" })).toEqual({ includeInactive: false });
    expect(listResourcesQuerySchema.safeParse({ includeInactive: "yes" }).success).toBe(false);
  });
});

describe("resourcesForBooking", () => {
  const resource = (id: string, branchId: string, serviceIds: string[], isActive = true) =>
    ({ id, branchId, name: id, type: "room", isActive, serviceIds }) satisfies Resource;
  const resources = [
    resource("room-1", MAIN, [MASSAGE, FACIAL]),
    resource("room-2", MAIN, [MASSAGE], false),
    resource("suite", NORTH, [FACIAL]),
  ];

  it("needs nothing where no resource is linked to the service", () => {
    expect(resourcesForBooking(resources, MASSAGE, NORTH)).toBeNull();
    expect(resourcesForBooking([], MASSAGE, MAIN)).toBeNull();
  });

  it("offers the linked resources in use at the branch", () => {
    expect(resourcesForBooking(resources, MASSAGE, MAIN)).toEqual(["room-1"]);
    expect(resourcesForBooking(resources, FACIAL, NORTH)).toEqual(["suite"]);
  });

  it("offers none when every linked resource is out of use", () => {
    expect(
      resourcesForBooking([resource("room-2", MAIN, [MASSAGE], false)], MASSAGE, MAIN),
    ).toEqual([]);
  });
});
