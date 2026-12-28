import { describe, expect, it } from "vitest";

import { packageSchema, separatePrice, updatePackageSchema } from "./packages";

const FACIAL = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const CUT = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const base = { name: " Glow ", price: "2,500", items: [{ serviceId: FACIAL }, { serviceId: CUT }] };

const messages = (value: unknown) =>
  packageSchema.safeParse(value).error?.issues.map((i) => i.message) ?? [];

describe("packageSchema", () => {
  it("reads what the form sends", () => {
    expect(packageSchema.parse({ ...base, description: " " })).toEqual({
      name: "Glow",
      description: null,
      price: 2500,
      isActive: true,
      items: [
        { serviceId: FACIAL, qty: 1 },
        { serviceId: CUT, qty: 1 },
      ],
    });
  });

  it("needs 2 to 20 services in all, each listed once", () => {
    const size = "A package has 2 to 20 services in all.";
    expect(messages({ ...base, items: [] })).toContain(size);
    expect(messages({ ...base, items: [{ serviceId: CUT, qty: 1 }] })).toContain(size);
    expect(messages({ ...base, items: [{ serviceId: CUT, qty: "2" }] })).toEqual([]);
    expect(
      messages({
        ...base,
        items: [
          { serviceId: CUT, qty: 11 },
          { serviceId: FACIAL, qty: 10 },
        ],
      }),
    ).toContain(size);
    expect(messages({ ...base, items: [{ serviceId: CUT }, { serviceId: CUT }] })).toContain(
      "List each service once, with how many times.",
    );
  });

  it("needs a price", () => {
    expect(messages({ ...base, price: "" })).toEqual(["Enter the package's price."]);
    expect(messages({ ...base, price: "10.555" })).toEqual(["Use at most 2 decimals."]);
  });
});

describe("updatePackageSchema", () => {
  it("takes any field, but at least one", () => {
    expect(updatePackageSchema.parse({ isActive: false })).toEqual({ isActive: false });
    expect(updatePackageSchema.safeParse({}).success).toBe(false);
  });
});

describe("separatePrice", () => {
  const prices = new Map([
    [FACIAL, 1200.1],
    [CUT, 500.2],
  ]);
  it("adds up the services' own prices", () => {
    expect(
      separatePrice(
        [
          { serviceId: FACIAL, qty: 1 },
          { serviceId: CUT, qty: 2 },
        ],
        prices,
      ),
    ).toBe(2200.5);
  });
  it("is null when one was removed", () => {
    expect(separatePrice([{ serviceId: "gone", qty: 2 }], prices)).toBeNull();
  });
});
