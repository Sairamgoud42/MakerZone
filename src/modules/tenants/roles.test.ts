import { describe, expect, it } from "vitest";

import { memberAccessSchema } from "./members";
import {
  OWN_SCOPE_PERMISSIONS,
  PERMISSION_CATALOGUE,
  groupPermissions,
  resourceLabel,
  roleChangesSchema,
  roleInputSchema,
} from "./roles";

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

describe("custom roles (Task 11.8)", () => {
  it("lists the whole catalogue, and what can be limited to their own records", () => {
    expect(PERMISSION_CATALOGUE).toContain("business_admin.role.create");
    expect(PERMISSION_CATALOGUE).toContain("crm.note.view");
    expect(new Set(PERMISSION_CATALOGUE).size).toBe(PERMISSION_CATALOGUE.length);
    expect(OWN_SCOPE_PERMISSIONS.has("core.staff.view")).toBe(true);
    expect(OWN_SCOPE_PERMISSIONS.has("salon.commission.view")).toBe(true);
    expect(OWN_SCOPE_PERMISSIONS.has("core.customer.view")).toBe(false);
  });

  it("takes a name, an optional description and the permissions", () => {
    expect(
      roleInputSchema.parse({
        name: "  Front desk ",
        description: "  ",
        permissions: [{ key: "core.customer.view" }, { key: "core.staff.view", scope: "own" }],
      }),
    ).toEqual({
      name: "Front desk",
      description: null,
      permissions: [
        { key: "core.customer.view", scope: "all" },
        { key: "core.staff.view", scope: "own" },
      ],
    });
  });

  it("says what is wrong", () => {
    const issues = (value: unknown) =>
      roleInputSchema
        .safeParse(value)
        .error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    expect(issues({ name: " ", permissions: [] })).toEqual([
      "name: Give the role a name.",
      "permissions: Choose at least one permission.",
    ]);
    expect(issues({ name: "x".repeat(101), permissions: [{ key: "core.nothing.view" }] })).toEqual([
      "name: Use up to 100 characters.",
      "permissions.0.key: Choose permissions from the list.",
    ]);
    expect(
      issues({
        name: "Twice",
        permissions: [{ key: "core.customer.view" }, { key: "core.customer.view" }],
      }),
    ).toEqual(["permissions: Choose each permission once."]);
    expect(
      issues({ name: "Mine", permissions: [{ key: "core.customer.view", scope: "own" }] }),
    ).toEqual(["permissions: Only some permissions can be limited to their own records."]);
    expect(
      issues({ name: "Odd", colour: "red", permissions: [{ key: "core.customer.view" }] }),
    ).toHaveLength(1);
  });

  it("changes any of a role's fields, but at least one", () => {
    expect(roleChangesSchema.parse({ description: null })).toEqual({ description: null });
    expect(roleChangesSchema.safeParse({}).error?.issues[0].message).toBe(
      "Change the name, description or permissions.",
    );
  });
});
