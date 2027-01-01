import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  TXN_TYPES,
  createWarehouseSchema,
  inventorySettingsSchema,
  isLowStock,
  listStockLedgerQuerySchema,
  listStockQuerySchema,
  openingStockSchema,
  stockValue,
  txnTypeLabel,
  updateWarehouseSchema,
} from "./stock";

const BRANCH = "7d0f5a52-8b0c-4a4e-9a35-3f0f7d2a1b01";
const WAREHOUSE = "7d0f5a52-8b0c-4a4e-9a35-3f0f7d2a1b02";
const VARIANT = "7d0f5a52-8b0c-4a4e-9a35-3f0f7d2a1b03";
const OTHER = "7d0f5a52-8b0c-4a4e-9a35-3f0f7d2a1b04";

const issues = (result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) => (result.error?.issues ?? []).map((i) => [i.path.join("."), i.message]);

describe("warehouses", () => {
  it("keeps codes in capitals, and a blank code means WH-n", () => {
    expect(
      createWarehouseSchema.parse({ branchId: BRANCH, name: " Godown ", code: " gd-1 " }),
    ).toEqual({
      branchId: BRANCH,
      name: "Godown",
      code: "GD-1",
    });
    expect(
      createWarehouseSchema.parse({ branchId: BRANCH, name: "Main", code: "" }).code,
    ).toBeUndefined();
  });

  it("refuses a code with spaces, a missing branch and a long name", () => {
    const result = createWarehouseSchema.safeParse({
      branchId: "",
      name: "x".repeat(61),
      code: "A B",
    });
    expect(issues(result)).toEqual([
      ["branchId", "Choose a branch."],
      ["name", "Use up to 60 characters."],
      ["code", "Use up to 12 letters, digits or dashes."],
    ]);
  });

  it("changes need something, and the default is only ever given", () => {
    expect(updateWarehouseSchema.safeParse({}).success).toBe(false);
    expect(updateWarehouseSchema.parse({ isDefault: true })).toEqual({ isDefault: true });
    expect(issues(updateWarehouseSchema.safeParse({ isDefault: false }))).toEqual([
      ["isDefault", "Make another warehouse the default instead."],
    ]);
    expect(updateWarehouseSchema.safeParse({ branchId: BRANCH }).success).toBe(false);
  });

  it("the negative-stock rule is on or off", () => {
    expect(inventorySettingsSchema.parse({ allowNegativeStock: true })).toEqual({
      allowNegativeStock: true,
    });
    expect(inventorySettingsSchema.safeParse({ allowNegativeStock: "yes" }).success).toBe(false);
  });
});

describe("opening stock", () => {
  it("reads quantities and costs as typed, a blank cost left out", () => {
    expect(
      openingStockSchema.parse({
        warehouseId: WAREHOUSE,
        note: "  ",
        lines: [{ variantId: VARIANT, quantity: "1,250.5", unitCost: "" }],
      }),
    ).toEqual({ warehouseId: WAREHOUSE, lines: [{ variantId: VARIANT, quantity: 1250.5 }] });
  });

  it("each line on its own inputs: quantity above 0, at most 3 decimals, a cost to the paisa", () => {
    const result = openingStockSchema.safeParse({
      warehouseId: WAREHOUSE,
      lines: [
        { variantId: VARIANT, quantity: "0", unitCost: "10" },
        { variantId: OTHER, quantity: "1.2345", unitCost: "9.999" },
      ],
    });
    expect(issues(result)).toEqual([
      ["lines.0.quantity", "Enter a quantity above 0."],
      ["lines.1.quantity", "Use at most 3 decimals."],
      ["lines.1.unitCost", "Use at most 2 decimals."],
    ]);
  });

  it("an item once, and at least one", () => {
    const twice = openingStockSchema.safeParse({
      warehouseId: WAREHOUSE,
      lines: [
        { variantId: VARIANT, quantity: 1 },
        { variantId: VARIANT, quantity: 2 },
      ],
    });
    expect(issues(twice)).toEqual([["lines.1.variantId", "This item is already in the list."]]);
    expect(issues(openingStockSchema.safeParse({ warehouseId: WAREHOUSE, lines: [] }))).toEqual([
      ["lines", "Add at least one item."],
    ]);
  });
});

describe("reading stock", () => {
  it("query strings: blanks are missing, low only when true", () => {
    expect(listStockQuerySchema.parse({ warehouseId: "", q: " soap ", low: "true" })).toEqual({
      q: "soap",
      low: true,
    });
    expect(listStockQuerySchema.parse({ low: "false" })).toEqual({});
  });

  it("the ledger pages by position, 50 at a time unless asked", () => {
    expect(listStockLedgerQuerySchema.parse({ before: "120" })).toEqual({ before: 120, limit: 50 });
    expect(listStockLedgerQuerySchema.safeParse({ limit: "500" }).success).toBe(false);
  });

  it("low stock, value and labels", () => {
    expect(isLowStock(5, 5)).toBe(true);
    expect(isLowStock(6, 5)).toBe(false);
    expect(isLowStock(0, null)).toBe(false);
    expect(stockValue(12, 55.3333)).toBe(664);
    expect(stockValue(-2, 70)).toBe(-140);
    expect(txnTypeLabel("opening")).toBe("Opening stock");
    expect(txnTypeLabel("transfer_in")).toBe("Transferred in");
    expect(txnTypeLabel("mystery")).toBe("mystery");
  });

  it("the movement types are the ledger's", () => {
    const sql = readFileSync(
      join(process.cwd(), "supabase/migrations/20270123090000_warehouses_stock_ledger.sql"),
      "utf8",
    );
    const check = /txn_type in \(([^)]*)\)\)/.exec(sql)?.[1] ?? "";
    expect(check.match(/'([a-z_]+)'/g)?.map((t) => t.slice(1, -1))).toEqual([...TXN_TYPES]);
  });
});
