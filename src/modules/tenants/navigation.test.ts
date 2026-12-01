import { describe, expect, it, vi } from "vitest";

import { buildNavigation } from "./navigation";

// A small registry: one core module, one sellable module.
vi.mock("@/modules/registry", () => ({
  moduleRegistry: {
    business_admin: {
      key: "business_admin",
      name: "Business",
      kind: "core",
      nav: [
        { label: "Branches", href: "/settings/branches", permission: "business_admin.branch.view" },
        { label: "Users", href: "/settings/users", permission: "business_admin.user.view" },
      ],
    },
    appointments: {
      key: "appointments",
      name: "Appointments",
      kind: "sellable",
      nav: [
        {
          label: "Calendar",
          href: "/appointments",
          permission: "appointments.appointment.view",
        },
      ],
    },
  },
}));

const access = (over: Partial<Parameters<typeof buildNavigation>[0]> = {}) => ({
  permissions: new Set(["business_admin.branch.view", "appointments.appointment.view"]),
  entitlements: { appointments: { features: {}, limits: {} } },
  enabledModules: new Set(["appointments"]),
  ...over,
});

describe("buildNavigation", () => {
  it("starts with the dashboard, lists pages the user may see, settings last", () => {
    expect(buildNavigation(access())).toEqual([
      { module: null, title: null, links: [{ label: "Dashboard", href: "/dashboard" }] },
      {
        module: "appointments",
        title: "Appointments",
        links: [{ label: "Calendar", href: "/appointments" }],
      },
      {
        module: "business_admin",
        title: "Business",
        links: [{ label: "Branches", href: "/settings/branches" }],
      },
    ]);
  });

  it("uses the short sidebar title when a module has one", async () => {
    const { moduleRegistry } = await import("@/modules/registry");
    const admin = moduleRegistry.business_admin as { navTitle?: string };
    admin.navTitle = "Settings";
    try {
      expect(buildNavigation(access()).at(-1)?.title).toBe("Settings");
    } finally {
      delete admin.navTitle;
    }
  });

  it("hides a module the business has not paid for or turned off", () => {
    const titles = (a: ReturnType<typeof access>) => buildNavigation(a).map((s) => s.title);
    expect(titles(access({ entitlements: {} }))).not.toContain("Appointments");
    expect(titles(access({ enabledModules: new Set() }))).not.toContain("Appointments");
  });

  it("keeps core modules even without an entitlement", () => {
    const sections = buildNavigation(access({ entitlements: {}, enabledModules: new Set() }));
    expect(sections.map((s) => s.title)).toEqual([null, "Business"]);
  });

  it("drops a section with no page the user may see", () => {
    const sections = buildNavigation(access({ permissions: new Set() }));
    expect(sections).toHaveLength(1);
  });
});
