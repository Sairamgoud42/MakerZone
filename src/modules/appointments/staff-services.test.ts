import { describe, expect, it } from "vitest";

import { serviceStaffSchema, serviceTerms, staffServicesSchema } from "./staff-services";

const CUT = "0f8fad5b-d9cb-469f-a165-70867728950e";
const COLOUR = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const MAIN = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const NORTH = "6fa459ea-ee8a-4ca4-894e-db77e160355e";

const messages = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.error?.issues.map((i) => i.message) ?? [];

describe("staffServicesSchema", () => {
  it("parses form strings, blanks meaning the service's own", () => {
    expect(
      staffServicesSchema.parse({
        services: [
          { serviceId: CUT, durationOverride: " 45 ", priceOverride: "1,299.50" },
          { serviceId: COLOUR, durationOverride: "", priceOverride: " " },
        ],
      }),
    ).toEqual({
      services: [
        { serviceId: CUT, durationOverride: 45, priceOverride: 1299.5 },
        { serviceId: COLOUR, durationOverride: null, priceOverride: null },
      ],
    });
  });

  it("leaves missing overrides out, and accepts numbers and an empty list", () => {
    expect(staffServicesSchema.parse({ services: [{ serviceId: CUT }] })).toEqual({
      services: [{ serviceId: CUT }],
    });
    expect(
      staffServicesSchema.parse({
        services: [{ serviceId: CUT, durationOverride: 30, priceOverride: 0 }],
      }).services[0],
    ).toEqual({ serviceId: CUT, durationOverride: 30, priceOverride: 0 });
    expect(staffServicesSchema.parse({ services: [] })).toEqual({ services: [] });
  });

  it.each([
    ["abc", "Enter minutes."],
    ["30.5", "Use whole minutes."],
    ["0", "At least 1 minute."],
    ["1441", "At most 1440 minutes."],
  ])("refuses a duration of %j", (durationOverride, message) => {
    const result = staffServicesSchema.safeParse({
      services: [{ serviceId: CUT, durationOverride }],
    });
    expect(messages(result)).toEqual([message]);
  });

  it.each([
    ["free", "Enter an amount."],
    ["-1", "The amount can't be negative."],
    ["10000000.01", "Enter at most 1,00,00,000."],
    ["12.345", "Use at most 2 decimals."],
  ])("refuses a price of %j", (priceOverride, message) => {
    const result = staffServicesSchema.safeParse({
      services: [{ serviceId: CUT, priceOverride }],
    });
    expect(messages(result)).toEqual([message]);
  });

  it("refuses a service twice, a bad id and unknown keys", () => {
    expect(
      messages(
        staffServicesSchema.safeParse({ services: [{ serviceId: CUT }, { serviceId: CUT }] }),
      ),
    ).toEqual(["List each service once."]);
    expect(messages(staffServicesSchema.safeParse({ services: [{ serviceId: "cut" }] }))).toEqual([
      "Choose a service.",
    ]);
    expect(
      staffServicesSchema.safeParse({ services: [{ serviceId: CUT, staffId: CUT }] }).success,
    ).toBe(false);
    expect(staffServicesSchema.safeParse({ services: [], extra: true }).success).toBe(false);
  });

  it("caps the list at 1000", () => {
    const services = Array.from({ length: 1001 }, (_, i) => ({
      serviceId: `00000000-0000-4000-8000-${i.toString().padStart(12, "0")}`,
    }));
    expect(staffServicesSchema.safeParse({ services }).success).toBe(false);
    expect(staffServicesSchema.safeParse({ services: services.slice(0, 1000) }).success).toBe(true);
  });
});

describe("serviceStaffSchema", () => {
  it("is the same list keyed by staff", () => {
    expect(serviceStaffSchema.parse({ staff: [{ staffId: CUT, durationOverride: "20" }] })).toEqual(
      { staff: [{ staffId: CUT, durationOverride: 20 }] },
    );
    expect(
      messages(serviceStaffSchema.safeParse({ staff: [{ staffId: CUT }, { staffId: CUT }] })),
    ).toEqual(["List each staff member once."]);
    expect(messages(serviceStaffSchema.safeParse({ staff: [{ staffId: "" }] }))).toEqual([
      "Choose a staff member.",
    ]);
  });
});

describe("serviceTerms", () => {
  const service = {
    durationMin: 30,
    price: 500,
    branches: [
      { branchId: MAIN, isOffered: true, price: 600 },
      { branchId: NORTH, isOffered: false, price: null },
    ],
  };

  it("uses the service's duration and branch price without overrides", () => {
    expect(serviceTerms(service, null, MAIN)).toEqual({ durationMin: 30, price: 600 });
    expect(serviceTerms(service, undefined, "elsewhere")).toEqual({ durationMin: 30, price: 500 });
    expect(serviceTerms(service, { durationOverride: null, priceOverride: null }, MAIN)).toEqual({
      durationMin: 30,
      price: 600,
    });
  });

  it("uses the staff member's own duration and price where set, even a free one", () => {
    expect(serviceTerms(service, { durationOverride: 45, priceOverride: null }, MAIN)).toEqual({
      durationMin: 45,
      price: 600,
    });
    expect(serviceTerms(service, { durationOverride: null, priceOverride: 0 }, MAIN)).toEqual({
      durationMin: 30,
      price: 0,
    });
  });

  it("is null where the branch doesn't offer the service, overrides or not", () => {
    expect(serviceTerms(service, { durationOverride: 45, priceOverride: 900 }, NORTH)).toBeNull();
  });
});
