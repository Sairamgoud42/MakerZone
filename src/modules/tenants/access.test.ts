import { describe, expect, it } from "vitest";

import {
  checkAccess,
  effectiveSubscriptionStatus,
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

    it("blocks a create past the hard limit, with the limit", () => {
      const s = snapshot({ usage: { branches: 2 } });
      expect(() => checkAccess(s, branchCreate, NOW)).toThrow(
        expect.objectContaining({
          code: "QUOTA_EXCEEDED",
          details: { metric: "branches", limit: 2, used: 2 },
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
