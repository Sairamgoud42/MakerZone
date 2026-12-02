import { describe, expect, it } from "vitest";

import {
  createServiceSchema,
  formatDuration,
  formatMoney,
  priceAtBranch,
  serviceBranchesSchema,
  updateServiceSchema,
} from "./catalog";

const BRANCH = "0f8fad5b-d9cb-469f-a165-70867728950e";
const OTHER = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

describe("createServiceSchema", () => {
  it("parses form strings into numbers with defaults", () => {
    expect(
      createServiceSchema.parse({
        name: " Haircut ",
        durationMin: "45",
        price: "1,299.50",
        categoryId: "",
        sacCode: "",
        description: " ",
      }),
    ).toEqual({
      name: "Haircut",
      durationMin: 45,
      price: 1299.5,
      categoryId: null,
      sacCode: null,
      description: null,
      bufferBeforeMin: 0,
      bufferAfterMin: 0,
      isOnlineBookable: true,
    });
  });

  it("treats a blank price as missing, not free", () => {
    const result = createServiceSchema.safeParse({ name: "Cut", durationMin: "30", price: "" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["price"]);
  });

  it("names each bad field", () => {
    const result = createServiceSchema.safeParse({
      name: "",
      durationMin: "0",
      price: "12.345",
      bufferAfterMin: "300",
      sacCode: "99",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path[0]).sort()).toEqual(
      ["bufferAfterMin", "durationMin", "name", "price", "sacCode"].sort(),
    );
  });

  it("accepts free services", () => {
    expect(createServiceSchema.parse({ name: "Consult", durationMin: 15, price: 0 }).price).toBe(0);
  });
});

describe("serviceBranchesSchema", () => {
  it("parses prices and keeps blank as the standard price", () => {
    expect(
      serviceBranchesSchema.parse([
        { branchId: BRANCH, isOffered: true, price: "500" },
        { branchId: OTHER, isOffered: false, price: "" },
      ]),
    ).toEqual([
      { branchId: BRANCH, isOffered: true, price: 500 },
      { branchId: OTHER, isOffered: false, price: null },
    ]);
  });

  it("refuses the same branch twice", () => {
    const entry = { branchId: BRANCH, isOffered: true, price: null };
    expect(serviceBranchesSchema.safeParse([entry, entry]).success).toBe(false);
  });
});

describe("updateServiceSchema", () => {
  it("needs at least one change", () => {
    expect(updateServiceSchema.safeParse({}).success).toBe(false);
    expect(updateServiceSchema.parse({ price: "750" })).toEqual({ price: 750 });
  });
});

describe("formatting", () => {
  it.each([
    [45, "45 min"],
    [60, "1 h"],
    [90, "1 h 30 min"],
  ])("%i minutes → %s", (minutes, text) => {
    expect(formatDuration(minutes)).toBe(text);
  });

  it("formats money the Indian way", () => {
    expect(formatMoney(450)).toBe("₹450");
    expect(formatMoney(129999.5)).toBe("₹1,29,999.50");
  });
});

describe("priceAtBranch", () => {
  const service = {
    price: 500,
    branches: [
      { branchId: BRANCH, isOffered: true, price: 600 },
      { branchId: OTHER, isOffered: false, price: null },
    ],
  };

  it("uses the branch price, the base price, or null when not offered", () => {
    expect(priceAtBranch(service, BRANCH)).toBe(600);
    expect(priceAtBranch(service, OTHER)).toBeNull();
    expect(priceAtBranch(service, "elsewhere")).toBe(500);
  });
});
