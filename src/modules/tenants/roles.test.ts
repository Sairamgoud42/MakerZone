import { describe, expect, it } from "vitest";

import { memberAccessSchema } from "./members";
import { groupPermissions, resourceLabel } from "./roles";

describe("groupPermissions", () => {
  it("groups by module in registry order, resources by name, actions in a fixed order", () => {
    const groups = groupPermissions([
      "appointments.appointment.update",
      "business_admin.user.view",
      "appointments.appointment.view",
      "business_admin.branch.create",
      "appointments.appointment.create",
      "not-a-key",
    ]);
    expect(groups).toEqual([
      {
        module: "business_admin",
        moduleName: "Business Administration",
        resources: [
          { resource: "branch", actions: ["create"] },
          { resource: "user", actions: ["view"] },
        ],
      },
      {
        module: "appointments",
        moduleName: "Appointment Management",
        resources: [{ resource: "appointment", actions: ["view", "create", "update"] }],
      },
    ]);
  });

  it("labels resources", () => {
    expect(resourceLabel("stock_item")).toBe("Stock item");
  });
});

describe("memberAccessSchema", () => {
  const role = "00000000-0000-4000-8000-000000000001";
  const branch = "00000000-0000-4000-8000-000000000002";

  it("accepts all branches or a branch list", () => {
    expect(memberAccessSchema.parse({ roleIds: [role], allBranches: true })).toEqual({
      roleIds: [role],
      allBranches: true,
      branchIds: [],
    });
    expect(
      memberAccessSchema.safeParse({ roleIds: [role], allBranches: false, branchIds: [branch] })
        .success,
    ).toBe(true);
  });

  it("needs a role and, without all branches, a branch", () => {
    const result = memberAccessSchema.safeParse({ roleIds: [], allBranches: false });
    expect(result.error?.issues.map((i) => i.path[0]).sort()).toEqual(["branchIds", "roleIds"]);
  });
});
