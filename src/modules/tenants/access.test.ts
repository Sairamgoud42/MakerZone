import { describe, expect, it } from "vitest";

import {
  checkAccess,
  describeLimit,
  effectiveSubscriptionStatus,
  limitAlerts,
  limitFor,
  type AccessRequirement,
  type AccessSnapshot,
} from "./access";

const NOW = new Date("2026-12-01T00:00:00Z");
const FUTURE = "2026-12-31T00:00:00Z";
const PAST = "2026-11-01T00:00:00Z";

function snapshot(over: Partial<AccessSnapshot> = {}): AccessSnapshot {
  return {
    tenant: { id: "t-1", slug: "glow", displayName: "Glow", status: "active" },
    membership: {
      id: "m-1",
      isOwner: false,
      allBranches: false,
      branchIds: ["b-1"],
      defaultBranchId: "b-1",
    },
    permissions: new Set([
      "business_admin.branch.view",
      "business_admin.branch.create",
      "appointments.appointment.create",
      "appointments.appointment.view",
    ]),
    subscription: {
      status: "active",
      planKey: "growth",
      trialEndsAt: null,
      currentPeriodEnd: FUTURE,
      graceEndsAt: null,
      readOnlyEndsAt: null,
      cancelAtPeriodEnd: false,
    },
    entitlements: {
      business_admin: { features: {}, limits: { branches: { soft: 1, hard: 2 } } },
      appointments: {
        features: { "appointments.recurring": true, "appointments.waitlist": false },
        limits: { appointments_per_month: { soft: 1600, hard: 2000 } },
      },
    },
    enabledModules: new Set(["business_admin", "appointments"]),
    flags: { "appointments.new_calendar": true, "appointments.beta": false },
    usage: { branches: 1, appointments_per_month: 10 },
    ...over,
  };
}

const view: AccessRequirement = {
  module: "appointments",
  permission: "appointments.appointment.view",
};
const create: AccessRequirement = {
  module: "appointments",
  permission: "appointments.appointment.create",
};

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as { code: string }).code;
  }
  return "OK";
};

describe("checkAccess", () => {
  it("allows an action that passes every check", () => {
    expect(checkAccess(snapshot(), create, NOW)).toEqual({ warnings: [] });
  });

  it("2. blocks a suspended business", () => {
    const s = snapshot({ tenant: { ...snapshot().tenant, status: "suspended" } });
    expect(code(() => checkAccess(s, view, NOW))).toBe("NOT_A_MEMBER");
  });

  describe("3. subscription", () => {
    const withStatus = (status: string, extra = {}) =>
      snapshot({
        subscription: { ...snapshot().subscription!, status, ...extra } as never,
      });

    it.each(["trialing", "active", "past_due", "grace"])("%s has full access", (status) => {
      const s = withStatus(status, { trialEndsAt: FUTURE, graceEndsAt: FUTURE });
      expect(code(() => checkAccess(s, create, NOW))).toBe("OK");
    });

    it("read_only allows views and exports, not writes", () => {
      const s = withStatus("read_only", { readOnlyEndsAt: FUTURE });
      expect(code(() => checkAccess(s, view, NOW))).toBe("OK");
      expect(code(() => checkAccess(s, create, NOW))).toBe("SUBSCRIPTION_READ_ONLY");
    });

    it.each(["suspended", "expired", "closed"])("%s blocks everything", (status) => {
      expect(code(() => checkAccess(withStatus(status), view, NOW))).toBe("SUBSCRIPTION_INACTIVE");
    });

    it("no subscription blocks everything", () => {
      expect(code(() => checkAccess(snapshot({ subscription: null }), view, NOW))).toBe(
        "SUBSCRIPTION_INACTIVE",
      );
    });

    it("billing stays reachable when allowed", () => {
      const s = withStatus("suspended");
      expect(code(() => checkAccess(s, { ...view, allowInactiveSubscription: true }, NOW))).toBe(
        "OK",
      );
    });

    it("an ended trial counts as expired before the job runs", () => {
      const s = withStatus("trialing", { trialEndsAt: PAST });
      expect(code(() => checkAccess(s, view, NOW))).toBe("SUBSCRIPTION_INACTIVE");
    });
  });

  it("4. needs the module in the plan", () => {
    const s = snapshot({
      entitlements: { business_admin: snapshot().entitlements.business_admin },
    });
    expect(code(() => checkAccess(s, view, NOW))).toBe("MODULE_NOT_ENTITLED");
  });

  it("4. needs plan features that are asked for", () => {
    expect(
      code(() => checkAccess(snapshot(), { ...create, feature: "appointments.recurring" }, NOW)),
    ).toBe("OK");
    expect(
      code(() => checkAccess(snapshot(), { ...create, feature: "appointments.waitlist" }, NOW)),
    ).toBe("MODULE_NOT_ENTITLED");
    expect(
      code(() => checkAccess(snapshot(), { ...create, feature: "appointments.unknown" }, NOW)),
    ).toBe("MODULE_NOT_ENTITLED");
  });

  it("5. needs the module turned on", () => {
    const s = snapshot({ enabledModules: new Set(["business_admin"]) });
    expect(code(() => checkAccess(s, view, NOW))).toBe("MODULE_DISABLED");
  });

  it("4–5. core modules are always available", () => {
    const s = snapshot({ entitlements: {}, enabledModules: new Set() });
    const branchView = {
      module: "business_admin",
      permission: "business_admin.branch.view",
    } as const;
    expect(code(() => checkAccess(s, branchView, NOW))).toBe("OK");
  });

  it("6. hides features behind a flag that is off or unknown", () => {
    expect(
      code(() => checkAccess(snapshot(), { ...view, flag: "appointments.new_calendar" }, NOW)),
    ).toBe("OK");
    expect(code(() => checkAccess(snapshot(), { ...view, flag: "appointments.beta" }, NOW))).toBe(
      "FEATURE_DISABLED",
    );
    expect(code(() => checkAccess(snapshot(), { ...view, flag: "nope.nope" }, NOW))).toBe(
      "FEATURE_DISABLED",
    );
  });

  it("7. needs the permission", () => {
    expect(
      code(() =>
        checkAccess(
          snapshot(),
          { module: "appointments", permission: "appointments.appointment.delete" },
          NOW,
        ),
      ),
    ).toBe("FORBIDDEN");
  });

  it("8. keeps branch-scoped members to their branches", () => {
    expect(code(() => checkAccess(snapshot(), { ...create, branchId: "b-1" }, NOW))).toBe("OK");
    expect(code(() => checkAccess(snapshot(), { ...create, branchId: "b-2" }, NOW))).toBe(
      "FORBIDDEN",
    );
  });

  describe("9. quota", () => {
    const branchCreate = {
      module: "business_admin",
      permission: "business_admin.branch.create",
      quota: { metric: "branches" },
    } as const;

    it("blocks a create past the hard limit, with the limit and who to ask", () => {
      const s = snapshot({ usage: { branches: 2 } });
      expect(() => checkAccess(s, branchCreate, NOW)).toThrow(
        expect.objectContaining({
          code: "QUOTA_EXCEEDED",
          message: "Your plan allows 2 branches. Ask the business owner to upgrade the plan.",
          details: { metric: "branches", limit: 2, used: 2 },
        }),
      );
    });

    it("links members who can see the plan to it", () => {
      const s = snapshot({
        usage: { branches: 2 },
        permissions: new Set([...snapshot().permissions, "business_admin.subscription.view"]),
      });
      expect(() => checkAccess(s, branchCreate, NOW)).toThrow(
        expect.objectContaining({
          code: "QUOTA_EXCEEDED",
          message: "Your plan allows 2 branches. Upgrade to add more.",
          details: { metric: "branches", limit: 2, used: 2, upgradeUrl: "/settings/subscription" },
        }),
      );
    });

    it("warns at the soft limit", () => {
      expect(checkAccess(snapshot(), branchCreate, NOW)).toEqual({
        warnings: [{ metric: "branches", used: 2, soft: 1 }],
      });
    });

    it("treats a metric without a limit as unlimited", () => {
      const s = snapshot({ usage: { customers: 10_000 } });
      expect(checkAccess(s, { ...create, quota: { metric: "customers" } }, NOW)).toEqual({
        warnings: [],
      });
    });
  });

  it("checks file storage by the size of the upload, and says it in GB", () => {
    const s = snapshot({
      entitlements: {
        business_admin: {
          features: {},
          limits: { storage_bytes: { soft: 800 * 1024 * 1024, hard: 1024 ** 3 } },
        },
        appointments: { features: {}, limits: {} },
      },
      usage: { storage_bytes: 900 * 1024 * 1024 },
      permissions: new Set([...snapshot().permissions, "business_admin.subscription.view"]),
    });
    const upload = (add: number) => ({ ...create, quota: { metric: "storage_bytes", add } });
    expect(checkAccess(s, upload(10 * 1024 * 1024), NOW).warnings).toEqual([
      { metric: "storage_bytes", used: 910 * 1024 * 1024, soft: 800 * 1024 * 1024 },
    ]);
    expect(() => checkAccess(s, upload(200 * 1024 * 1024), NOW)).toThrow(
      expect.objectContaining({
        code: "QUOTA_EXCEEDED",
        message: "Your plan allows 1 GB of file storage. Upgrade to add more.",
      }),
    );
  });

  it("checks in order: subscription before permission", () => {
    const s = snapshot({ subscription: null, permissions: new Set() });
    expect(code(() => checkAccess(s, view, NOW))).toBe("SUBSCRIPTION_INACTIVE");
  });
});

describe("effectiveSubscriptionStatus", () => {
  const base = snapshot().subscription!;
  it.each([
    [{ status: "grace", graceEndsAt: PAST }, "read_only"],
    [{ status: "read_only", readOnlyEndsAt: PAST }, "suspended"],
    [{ status: "active", cancelAtPeriodEnd: true, currentPeriodEnd: PAST }, "expired"],
    [{ status: "active", cancelAtPeriodEnd: false, currentPeriodEnd: PAST }, "active"],
    [{ status: "past_due" }, "past_due"],
  ] as const)("%o → %s", (over, expected) => {
    expect(effectiveSubscriptionStatus({ ...base, ...over }, NOW)).toBe(expected);
  });
});

describe("describeLimit", () => {
  it("says a limit in its metric's words and unit", () => {
    expect(describeLimit("users", 3)).toBe("3 users");
    expect(describeLimit("customers", 25_000)).toBe("25,000 customers");
    expect(describeLimit("storage_bytes", 5 * 1024 ** 3)).toBe("5 GB of file storage");
    expect(describeLimit("transaction_value_per_month", 100_000)).toBe(
      "₹1,00,000 of transaction value per month",
    );
    expect(describeLimit("unknown_thing", 2)).toBe("2 unknown thing");
  });
});

describe("limitFor", () => {
  it("takes the strictest limit across modules", () => {
    const s = snapshot({
      entitlements: {
        a: { features: {}, limits: { users: { soft: 8, hard: 10 } } },
        b: { features: {}, limits: { users: { soft: null, hard: 5 } } },
      },
    });
    expect(limitFor(s, "users")).toEqual({ soft: 8, hard: 5 });
    expect(limitFor(s, "storage_bytes")).toEqual({ soft: null, hard: null });
  });
});

describe("limitAlerts", () => {
  const limits = (entries: Record<string, { soft: number | null; hard: number | null }>) =>
    snapshot({
      entitlements: { core: { features: {}, limits: entries } },
    });

  it("lists the limits reached, hard limits first, then the fullest", () => {
    const s = {
      ...limits({
        customers: { soft: 800, hard: 1000 },
        storage_bytes: { soft: 800, hard: 1000 },
        appointments_per_month: { soft: 400, hard: 500 },
        sms_per_month: { soft: 80, hard: 100 },
      }),
      usage: { customers: 850, storage_bytes: 950, appointments_per_month: 500, sms_per_month: 10 },
    };
    expect(limitAlerts(s)).toEqual([
      { metric: "appointments_per_month", level: "at_limit", used: 500, soft: 400, hard: 500 },
      { metric: "storage_bytes", level: "warning", used: 950, soft: 800, hard: 1000 },
      { metric: "customers", level: "warning", used: 850, soft: 800, hard: 1000 },
    ]);
  });

  it("takes the strictest limit across modules", () => {
    const s = snapshot({
      entitlements: {
        a: { features: {}, limits: { customers: { soft: 800, hard: 1000 } } },
        b: { features: {}, limits: { customers: { soft: null, hard: 600 } } },
      },
      usage: { customers: 700 },
    });
    expect(limitAlerts(s)).toEqual([
      { metric: "customers", level: "at_limit", used: 700, soft: 800, hard: 600 },
    ]);
  });

  it("leaves out members, branches, modules, limits of 0 and metrics not counted", () => {
    const s = {
      ...limits({
        users: { soft: 2, hard: 3 },
        branches: { soft: 1, hard: 1 },
        active_modules: { soft: 1, hard: 2 },
        sms_per_month: { soft: 0, hard: 0 },
        products: { soft: 1, hard: 2 },
        customers: { soft: null, hard: null },
      }),
      usage: { users: 3, branches: 1, active_modules: 2, sms_per_month: 0, customers: 5000 },
    };
    expect(limitAlerts(s)).toEqual([]);
  });

  it("warns past a soft limit without a hard one", () => {
    const s = { ...limits({ customers: { soft: 800, hard: null } }), usage: { customers: 900 } };
    expect(limitAlerts(s)).toEqual([
      { metric: "customers", level: "warning", used: 900, soft: 800, hard: null },
    ]);
  });
});
