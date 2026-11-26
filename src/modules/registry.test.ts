import { describe, expect, it } from "vitest";

import {
  dependantModules,
  findRegistryProblems,
  getModule,
  isModuleKey,
  MODULE_KEYS,
  moduleRegistry,
  requiredModules,
  type ModuleDefinition,
} from "./registry";

/** A minimal module definition for building test registries. */
const mod = (key: string, extra: Partial<ModuleDefinition> = {}) =>
  ({
    key,
    name: key,
    kind: "sellable",
    release: "MVP",
    requires: [],
    optional: [],
    permissions: [],
    features: [],
    usageMetrics: [],
    nav: [],
    ...extra,
  }) as unknown as ModuleDefinition;

describe("moduleRegistry", () => {
  it("is valid", () => {
    expect(findRegistryProblems(moduleRegistry)).toEqual([]);
  });

  it("has an entry for every module key in the §4 catalogue", () => {
    expect(Object.keys(moduleRegistry).sort()).toEqual([...MODULE_KEYS].sort());
    expect(MODULE_KEYS).toHaveLength(14);
  });

  it("requires platform for every module except platform itself", () => {
    for (const key of MODULE_KEYS) {
      if (key === "platform") continue;
      expect(requiredModules(key), key).toContain("platform");
    }
  });

  it("matches key hard dependencies from the §12.2 matrix", () => {
    expect(getModule("appointments").requires).toEqual(["platform", "core", "notifications"]);
    expect(getModule("ecommerce").requires).toContain("inventory");
    expect(getModule("clinic_records").requires).toContain("clinic");
    expect(getModule("core").requires).toContain("notifications");
  });
});

describe("requiredModules", () => {
  it("lists transitive dependencies, dependencies first", () => {
    const order = requiredModules("clinic_records");
    expect(order).toEqual(["platform", "notifications", "core", "appointments", "clinic"]);
    expect(order.indexOf("core")).toBeLessThan(order.indexOf("appointments"));
  });

  it("is empty for platform", () => {
    expect(requiredModules("platform")).toEqual([]);
  });
});

describe("dependantModules", () => {
  it("lists every module that would block disabling this one", () => {
    expect(dependantModules("appointments").sort()).toEqual(["clinic", "clinic_records", "salon"]);
    expect(dependantModules("inventory")).toEqual(["ecommerce"]);
    expect(dependantModules("ecommerce")).toEqual([]);
  });
});

describe("isModuleKey", () => {
  it("narrows strings to module keys", () => {
    expect(isModuleKey("crm")).toBe(true);
    expect(isModuleKey("billing")).toBe(false);
  });
});

describe("findRegistryProblems", () => {
  it("detects hard-dependency cycles", () => {
    const problems = findRegistryProblems({
      a: mod("a", { requires: ["b"] as never }),
      b: mod("b", { requires: ["c"] as never }),
      c: mod("c", { requires: ["a"] as never }),
    });
    expect(problems).toEqual(["dependency cycle: a → b → c → a"]);
  });

  it("allows optional dependencies in both directions", () => {
    const problems = findRegistryProblems({
      a: mod("a", { optional: ["b"] as never }),
      b: mod("b", { optional: ["a"] as never }),
    });
    expect(problems).toEqual([]);
  });

  it("reports unknown, duplicate, self and conflicting dependencies", () => {
    const problems = findRegistryProblems({
      a: mod("a", { requires: ["zzz", "b", "b"] as never, optional: ["b"] as never }),
      b: mod("b"),
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        'a.requires: unknown module "zzz"',
        'a.requires: "b" listed twice',
        'a: "b" is both required and optional',
      ]),
    );
  });

  it("checks permission, feature, metric and nav formats", () => {
    const problems = findRegistryProblems({
      a: mod("a", {
        permissions: ["a.item.view", "a.item.fly", "b.item.view"] as never,
        features: ["a.ok", "a.Bad"] as never,
        usageMetrics: ["items_per_month", "Items"],
        nav: [
          { label: "Items", href: "/items", permission: "a.item.view" },
          { label: "Bad", href: "items", permission: "a.other.view" },
        ] as never,
      }),
    });
    expect(problems.sort()).toEqual(
      [
        'a: permission "a.item.fly" must be a.<resource>.<action>',
        'a: permission "b.item.view" must be a.<resource>.<action>',
        'a: feature "a.Bad" must be a.<feature>',
        'a: usage metric "Items" must be snake_case',
        'a: nav "Bad" uses undeclared permission "a.other.view"',
        'a: nav "Bad" href must start with "/"',
      ].sort(),
    );
  });

  it("rejects the same permission in two modules", () => {
    const problems = findRegistryProblems({
      a: mod("a", { permissions: ["a.item.view"] as never }),
      b: mod("b", { permissions: ["a.item.view"] as never }),
    });
    expect(problems).toContain('b: permission "a.item.view" already defined by a');
  });
});
