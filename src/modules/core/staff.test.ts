import { describe, expect, it } from "vitest";

import { createStaffSchema, listStaffQuerySchema, staffInitials, updateStaffSchema } from "./staff";

const BRANCH = "0f8fad5b-d9cb-469f-a165-70867728950e";
const OTHER = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

describe("createStaffSchema", () => {
  it("needs a name and a branch; normalises the rest", () => {
    expect(
      createStaffSchema.parse({
        displayName: " Asha ",
        branchIds: [BRANCH, BRANCH],
        phone: "98765 43210",
        email: " Asha@Glow.in ",
        colour: "#7C3AED",
        designation: "",
        tenantUserId: "",
      }),
    ).toEqual({
      displayName: "Asha",
      branchIds: [BRANCH],
      phone: "+919876543210",
      email: "asha@glow.in",
      colour: "#7c3aed",
      designation: null,
      tenantUserId: null,
      isBookable: true,
    });
  });

  it("names each bad field", () => {
    const result = createStaffSchema.safeParse({
      displayName: "",
      branchIds: [],
      phone: "12",
      colour: "purple",
      tenantUserId: "me",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path[0]).sort()).toEqual(
      ["branchIds", "colour", "displayName", "phone", "tenantUserId"].sort(),
    );
  });
});

describe("updateStaffSchema", () => {
  it("accepts a single change, including deactivation", () => {
    expect(updateStaffSchema.parse({ isActive: false })).toEqual({ isActive: false });
    expect(updateStaffSchema.parse({ branchIds: [BRANCH, OTHER] })).toEqual({
      branchIds: [BRANCH, OTHER],
    });
  });

  it("needs at least one change and refuses unknown fields", () => {
    expect(updateStaffSchema.safeParse({}).success).toBe(false);
    expect(updateStaffSchema.safeParse({ salary: 1 }).success).toBe(false);
  });
});

describe("listStaffQuerySchema", () => {
  it("defaults to active staff of every branch", () => {
    expect(listStaffQuerySchema.parse({})).toEqual({ includeInactive: false });
    expect(listStaffQuerySchema.parse({ branchId: BRANCH, includeInactive: "true" })).toEqual({
      branchId: BRANCH,
      includeInactive: true,
    });
  });
});

describe("staffInitials", () => {
  it.each([
    ["Asha Rao", "AR"],
    ["Dr. Meera Iyer", "DI"],
    ["Ravi", "RA"],
    ["  ", "?"],
  ])("%s → %s", (name, initials) => {
    expect(staffInitials(name)).toBe(initials);
  });
});
