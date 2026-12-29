import { describe, expect, it } from "vitest";

import {
  byCommissionTarget,
  commissionQuerySchema,
  commissionRuleSchema,
  describeCommissionRate,
  describeCommissionTarget,
  updateCommissionRuleSchema,
  type CommissionTarget,
} from "./commissions";

const ID = "3f0f7c1e-6d0a-4c8e-9a55-0d1c7d1b2a10";
const pathsOf = (result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((i) => i.path.join(".")) ?? [];

describe("commissionRuleSchema", () => {
  it("takes what the form sends", () => {
    expect(
      commissionRuleSchema.parse({
        staffId: "",
        appliesTo: "services",
        categoryId: "",
        serviceId: "",
        rateType: "amount",
        rate: "1,250.50",
      }),
    ).toEqual({
      staffId: null,
      appliesTo: "services",
      categoryId: null,
      serviceId: null,
      rateType: "amount",
      rate: 1250.5,
    });
  });

  it("needs the service or category it is for", () => {
    const rate = { rateType: "percent", rate: 10 };
    expect(pathsOf(commissionRuleSchema.safeParse({ appliesTo: "service", ...rate }))).toEqual([
      "serviceId",
    ]);
    expect(pathsOf(commissionRuleSchema.safeParse({ appliesTo: "category", ...rate }))).toEqual([
      "categoryId",
    ]);
    expect(
      commissionRuleSchema.safeParse({ appliesTo: "service", serviceId: ID, ...rate }).success,
    ).toBe(true);
  });

  it("keeps rates within bounds", () => {
    const rate = (rateType: string, value: unknown) =>
      commissionRuleSchema.safeParse({ appliesTo: "services", rateType, rate: value }).success;
    expect(rate("percent", 0)).toBe(true);
    expect(rate("percent", 100)).toBe(true);
    expect(rate("percent", 101)).toBe(false);
    expect(rate("amount", 101)).toBe(true);
    expect(rate("amount", 100_001)).toBe(false);
    expect(rate("amount", -1)).toBe(false);
    expect(rate("percent", 1.234)).toBe(false);
    expect(rate("percent", "")).toBe(false);
  });
});

describe("updateCommissionRuleSchema", () => {
  it("changes only the rate", () => {
    expect(updateCommissionRuleSchema.parse({ rate: "12.5" })).toEqual({ rate: 12.5 });
    expect(updateCommissionRuleSchema.safeParse({}).success).toBe(false);
    expect(updateCommissionRuleSchema.safeParse({ staffId: ID, rate: 1 }).success).toBe(false);
  });
});

describe("commissionQuerySchema", () => {
  it("takes dates and one person", () => {
    const dates = { from: "2026-12-01", to: "2026-12-31" };
    expect(commissionQuerySchema.parse({ ...dates, staffId: "" }).staffId).toBeUndefined();
    expect(commissionQuerySchema.parse({ ...dates, staffId: ID }).staffId).toBe(ID);
    expect(commissionQuerySchema.safeParse({ ...dates, staffId: "asha" }).success).toBe(false);
    expect(commissionQuerySchema.safeParse({ from: dates.to, to: dates.from }).success).toBe(false);
  });
});

describe("describing a rule", () => {
  const names = {
    services: new Map([["s-1", "Cut"]]),
    categories: new Map([["c-1", "Hair"]]),
  };
  const target = (appliesTo: CommissionTarget, id: string | null = null) =>
    describeCommissionTarget(
      {
        appliesTo,
        serviceId: appliesTo === "service" ? id : null,
        categoryId: appliesTo === "category" ? id : null,
      },
      names,
    );

  it("says what it is for", () => {
    expect(target("service", "s-1")).toBe("Cut");
    expect(target("service", "s-9")).toBe("A removed service");
    expect(target("category", "c-1")).toBe("Hair (category)");
    expect(target("category", "c-9")).toBe("A removed category");
    expect(target("services")).toBe("All services");
  });

  it("says what is earned", () => {
    const money = (n: number) => `₹${n}`;
    expect(describeCommissionRate({ rateType: "percent", rate: 12.5 }, money)).toBe("12.5%");
    expect(describeCommissionRate({ rateType: "amount", rate: 50 }, money)).toBe("₹50 each");
  });

  it("puts the most specific first", () => {
    const targets: CommissionTarget[] = ["other", "services", "service", "memberships", "category"];
    expect(
      targets
        .map((appliesTo) => ({ appliesTo }))
        .sort(byCommissionTarget)
        .map((r) => r.appliesTo),
    ).toEqual(["service", "category", "services", "memberships", "other"]);
  });
});
