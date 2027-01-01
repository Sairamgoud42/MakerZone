import { describe, expect, it } from "vitest";

import { actionsFromLetters, moduleRegistry, type PermissionKey } from "./registry";
import { findRoleTemplateProblems, ROLE_TEMPLATES, type RoleTemplate } from "./role-templates";

const byKey = (key: string) => {
  const t = ROLE_TEMPLATES.find((r) => r.key === key);
  if (!t) throw new Error(`no template ${key}`);
  return t;
};
const has = (t: RoleTemplate, permission: string, scope: "all" | "own" = "all") =>
  t.grants.some((g) => g.permission === permission && g.scope === scope);

describe("ROLE_TEMPLATES", () => {
  it("are valid", () => {
    expect(findRoleTemplateProblems(ROLE_TEMPLATES)).toEqual([]);
  });

  it("are the seven system roles of §15.2", () => {
    expect(ROLE_TEMPLATES.map((t) => t.key)).toEqual([
      "owner",
      "business_admin",
      "branch_manager",
      "staff",
      "accountant",
      "inventory_manager",
      "sales_executive",
    ]);
  });

  it("lock only the Owner role", () => {
    expect(ROLE_TEMPLATES.filter((t) => t.isLocked).map((t) => t.key)).toEqual(["owner"]);
  });

  it("give the Owner every permission", () => {
    const all = Object.values(moduleRegistry).flatMap((m) => m.permissions as readonly string[]);
    expect(all.filter((p) => !has(byKey("owner"), p))).toEqual([]);
  });

  // Nobody can grant permissions they do not hold (§15.1), so an Owner who
  // lacked one could not invite a role that has it (found by the 3.10 suite:
  // §15.2 gives Branch / Inventory Manager stock "C" but Owner only "VE").
  it("let the Owner and Business Admin grant every other role", () => {
    const permissions = (t: RoleTemplate) => new Set(t.grants.map((g) => g.permission));
    for (const granter of ["owner", "business_admin"]) {
      const held = permissions(byKey(granter));
      const others = ROLE_TEMPLATES.filter((t) => !["owner", "business_admin"].includes(t.key));
      const missing = others.flatMap((t) => [...permissions(t)].filter((p) => !held.has(p)));
      expect({ granter, missing }).toEqual({ granter, missing: [] });
    }
  });

  it("follow key cells of the matrix", () => {
    const admin = byKey("business_admin");
    expect(has(admin, "business_admin.subscription.view")).toBe(true);
    expect(has(admin, "business_admin.subscription.manage")).toBe(false); // no ownership/billing control
    expect(has(admin, "business_admin.role.manage")).toBe(false);

    const staff = byKey("staff");
    expect(has(staff, "core.staff.view", "own")).toBe(true);
    expect(has(staff, "core.staff_leave.create", "own")).toBe(true);
    expect(has(staff, "appointments.appointment.delete")).toBe(false);
    expect(has(staff, "business_admin.user.view")).toBe(false);

    expect(has(byKey("accountant"), "core.invoice.approve")).toBe(true);
    expect(has(byKey("accountant"), "core.import_export.view")).toBe(false); // "E" only
    expect(has(byKey("branch_manager"), "core.discount.approve")).toBe(true);
    expect(has(byKey("sales_executive"), "reporting.report.export")).toBe(false); // "V (sales)"
  });

  it("show staff only their own commission, and leave its rules to the Owner and Admin", () => {
    expect(has(byKey("staff"), "salon.commission.view", "own")).toBe(true);
    expect(has(byKey("staff"), "salon.commission.view", "all")).toBe(false);
    const managing = ROLE_TEMPLATES.filter((t) => has(t, "salon.commission.manage"));
    expect(managing.map((t) => t.key)).toEqual(["owner", "business_admin"]);
  });

  it("let a branch manager run their branch's warehouses, and removing one to the managers above", () => {
    const holding = (p: string) => ROLE_TEMPLATES.filter((t) => has(t, p)).map((t) => t.key);
    expect(holding("inventory.warehouse.create")).toEqual([
      "owner",
      "business_admin",
      "branch_manager",
      "inventory_manager",
    ]);
    expect(holding("inventory.warehouse.delete")).toEqual([
      "owner",
      "business_admin",
      "inventory_manager",
    ]);
    // Whoever sees stock sees where it is.
    for (const template of ROLE_TEMPLATES) {
      if (has(template, "inventory.stock.view")) {
        expect(has(template, "inventory.warehouse.view"), template.key).toBe(true);
      }
    }
  });

  it("keep patients to those who serve them, and removing one to the Owner and Admin", () => {
    const holding = (p: string) => ROLE_TEMPLATES.filter((t) => has(t, p)).map((t) => t.key);
    expect(holding("clinic.patient.view")).toEqual([
      "owner",
      "business_admin",
      "branch_manager",
      "staff",
    ]);
    expect(holding("clinic.patient.delete")).toEqual(["owner", "business_admin"]);
  });

  it("only Owner and Business Admin can see audit logs", () => {
    const withAudit = ROLE_TEMPLATES.filter((t) => has(t, "business_admin.audit_log.view"));
    expect(withAudit.map((t) => t.key)).toEqual(["owner", "business_admin"]);
  });
});

describe("findRoleTemplateProblems", () => {
  it("reports unknown permissions, duplicates and bad keys", () => {
    const grant = (permission: string) => ({
      permission: permission as PermissionKey,
      scope: "all" as const,
    });
    const problems = findRoleTemplateProblems([
      {
        key: "a",
        name: "A",
        description: "",
        isLocked: false,
        grants: [grant("core.customer.view"), grant("core.customer.view")],
      },
      {
        key: "a",
        name: "A2",
        description: "",
        isLocked: false,
        grants: [grant("core.unicorn.view")],
      },
      { key: "Bad-Key", name: "B", description: "", isLocked: false, grants: [] },
    ]);
    expect(problems.sort()).toEqual(
      [
        'a: "core.customer.view" granted twice',
        'role template "a" is defined twice',
        'a: "core.unicorn.view" is not in the registry',
        'role template "Bad-Key": key must be snake_case',
      ].sort(),
    );
  });
});

describe("actionsFromLetters", () => {
  it("expands matrix letters in canonical order", () => {
    expect(actionsFromLetters("MDVC")).toEqual(["view", "create", "delete", "manage"]);
  });

  it("rejects unknown letters", () => {
    expect(() => actionsFromLetters("VX")).toThrow(/Unknown permission letter "X"/);
  });
});

describe("registry permissions", () => {
  // §15.2 has 30 resources; inventory.warehouse (Task 13.2) makes 31.
  it("cover every resource row of the §15.2 matrix, and warehouses (31 resources, 119 permissions)", () => {
    const all = Object.values(moduleRegistry).flatMap((m) => m.permissions as readonly string[]);
    const resources = new Set(all.map((p) => p.split(".").slice(0, 2).join(".")));
    expect(resources.size).toBe(31);
    expect(all).toHaveLength(119);
  });
});
