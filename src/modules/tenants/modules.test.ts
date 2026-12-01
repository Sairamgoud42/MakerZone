import { describe, expect, it } from "vitest";

import { listNames, moduleStatuses, toggleModules } from "./modules";

const entitled = (...keys: string[]) =>
  Object.fromEntries(keys.map((k) => [k, { features: {}, limits: {} }]));

/** Professional-like: appointments, CRM, reports, salon, clinic; salon and appointments on. */
const access = {
  entitlements: entitled(
    "platform",
    "core",
    "notifications",
    "appointments",
    "crm",
    "reporting",
    "salon",
    "clinic",
  ),
  enabledModules: new Set(["platform", "core", "notifications", "appointments", "salon"]),
};

describe("moduleStatuses", () => {
  it("lists product modules with on / off / not in plan", () => {
    const byKey = Object.fromEntries(moduleStatuses(access).map((m) => [m.key, m]));
    expect(byKey.appointments).toMatchObject({ state: "on", neededBy: ["salon"] });
    expect(byKey.salon).toMatchObject({ state: "on", requires: ["appointments"], neededBy: [] });
    expect(byKey.crm.state).toBe("off");
    expect(byKey.inventory.state).toBe("not_in_plan");
    expect(byKey.core).toBeUndefined();
  });
});

describe("toggleModules", () => {
  it("turns a module on with what it needs", () => {
    const result = toggleModules(
      { ...access, enabledModules: new Set(["platform", "core", "notifications"]) },
      "clinic",
      true,
    );
    expect(result).toEqual({
      ok: true,
      modules: ["appointments", "clinic"],
      alsoOn: ["appointments"],
    });
  });

  it("keeps the other modules when turning one on", () => {
    const result = toggleModules(access, "crm", true);
    expect(result).toEqual({ ok: true, modules: ["appointments", "crm", "salon"], alsoOn: [] });
  });

  it("refuses to turn off a module an active module needs", () => {
    expect(toggleModules(access, "appointments", false)).toEqual({
      ok: false,
      reason: "needed_by",
      modules: ["salon"],
    });
  });

  it("turns a module off", () => {
    expect(toggleModules(access, "salon", false)).toEqual({
      ok: true,
      modules: ["appointments"],
      alsoOn: [],
    });
  });

  it("refuses modules outside the plan, naming what is missing", () => {
    expect(toggleModules(access, "clinic_records", true)).toEqual({
      ok: false,
      reason: "not_in_plan",
      modules: ["clinic_records"],
    });
  });
});

describe("listNames", () => {
  it("joins names in plain English", () => {
    expect(listNames(["salon"])).toBe("Salon Management");
    expect(listNames(["salon", "clinic", "crm"])).toBe(
      "Salon Management, Clinic Management and Customer Management / CRM",
    );
  });
});
