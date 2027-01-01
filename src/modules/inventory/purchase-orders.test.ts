import { describe, expect, it } from "vitest";

import {
  cancelPurchaseOrderSchema,
  createPurchaseOrderSchema,
  estimatePurchaseOrder,
  listPurchaseOrdersQuerySchema,
  supplyFor,
  updatePurchaseOrderSchema,
} from "./purchase-orders";

const V1 = "00000000-0000-4000-8000-000000000001";
const V2 = "00000000-0000-4000-8000-000000000002";
const S = "00000000-0000-4000-8000-0000000000a1";
const W = "00000000-0000-4000-8000-0000000000b1";
const R = "00000000-0000-4000-8000-0000000000c1";

const issues = (result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) => (result.error?.issues ?? []).map((i) => [i.path.join("."), i.message]);

describe("purchase order schemas", () => {
  it("takes a draft with blank optional fields", () => {
    const parsed = createPurchaseOrderSchema.parse({
      supplierId: S,
      warehouseId: W,
      orderDate: "",
      expectedDate: "",
      notes: "  ",
      lines: [
        { variantId: V1, quantity: "10", unitCost: "", taxRateId: "" },
        { variantId: V2, quantity: 2.5, unitCost: "45.50", taxRateId: R },
        { variantId: "00000000-0000-4000-8000-000000000003", quantity: "1" },
      ],
    });
    expect(parsed).toEqual({
      supplierId: S,
      warehouseId: W,
      orderDate: undefined,
      expectedDate: null,
      notes: null,
      lines: [
        { variantId: V1, quantity: 10, unitCost: undefined, taxRateId: null },
        { variantId: V2, quantity: 2.5, unitCost: 45.5, taxRateId: R },
        { variantId: "00000000-0000-4000-8000-000000000003", quantity: 1 },
      ],
    });
  });

  it("refuses an empty order, a repeated item and an expected date before the order date", () => {
    expect(
      issues(createPurchaseOrderSchema.safeParse({ supplierId: S, warehouseId: W, lines: [] })),
    ).toEqual([["lines", "Add at least one item."]]);
    expect(
      issues(
        createPurchaseOrderSchema.safeParse({
          supplierId: S,
          warehouseId: W,
          lines: [
            { variantId: V1, quantity: 1 },
            { variantId: V1, quantity: 2 },
          ],
        }),
      ),
    ).toEqual([["lines.1.variantId", "This item is already in the list."]]);
    expect(
      issues(
        createPurchaseOrderSchema.safeParse({
          supplierId: S,
          warehouseId: W,
          orderDate: "2027-01-10",
          expectedDate: "2027-01-09",
          lines: [{ variantId: V1, quantity: 1 }],
        }),
      ),
    ).toEqual([["expectedDate", "The expected date can't be before the order date."]]);
    const bad = issues(
      createPurchaseOrderSchema.safeParse({
        supplierId: "",
        warehouseId: W,
        lines: [{ variantId: V1, quantity: "0" }],
      }),
    );
    expect(bad.map(([path]) => path)).toEqual(["supplierId", "lines.0.quantity"]);
    expect(
      createPurchaseOrderSchema.safeParse({
        supplierId: S,
        warehouseId: W,
        lines: [{ variantId: V1, quantity: 1, discount: 5 }],
      }).success,
    ).toBe(false);
    expect(
      createPurchaseOrderSchema.safeParse({
        supplierId: S,
        warehouseId: W,
        lines: Array.from({ length: 201 }, (_, i) => ({
          variantId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
          quantity: 1,
        })),
      }).success,
    ).toBe(false);
  });

  it("needs at least one change to a draft", () => {
    expect(issues(updatePurchaseOrderSchema.safeParse({}))).toEqual([
      ["", "Send at least one change."],
    ]);
    expect(updatePurchaseOrderSchema.parse({ notes: "" })).toEqual({ notes: null });
    expect(updatePurchaseOrderSchema.parse({ expectedDate: "2027-02-01" })).toEqual({
      expectedDate: "2027-02-01",
    });
    expect(updatePurchaseOrderSchema.safeParse({ status: "approved" }).success).toBe(false);
  });

  it("takes an optional cancel reason of up to 500 characters", () => {
    expect(cancelPurchaseOrderSchema.parse({})).toEqual({});
    expect(cancelPurchaseOrderSchema.parse({ reason: " " })).toEqual({ reason: undefined });
    expect(cancelPurchaseOrderSchema.safeParse({ reason: "x".repeat(501) }).success).toBe(false);
  });

  it("lists open orders by default", () => {
    expect(listPurchaseOrdersQuerySchema.parse({})).toEqual({
      status: "open",
      page: 1,
      pageSize: 25,
    });
    expect(listPurchaseOrdersQuerySchema.parse({ status: "received", supplierId: "" })).toEqual({
      status: "received",
      supplierId: undefined,
      page: 1,
      pageSize: 25,
    });
    expect(listPurchaseOrdersQuerySchema.safeParse({ status: "lost" }).success).toBe(false);
  });
});

describe("the GST estimate", () => {
  it("picks CGST + SGST, IGST or no GST from the supplier", () => {
    expect(supplyFor({ gstin: null, stateCode: null }, "29")).toBeNull();
    expect(supplyFor({ gstin: "29ABCDE1234F1Z5", stateCode: "29" }, "29")).toBe("intra");
    expect(supplyFor({ gstin: "29ABCDE1234F1Z5", stateCode: "29" }, null)).toBe("intra");
    expect(supplyFor({ gstin: "32ABCDE1234F1Z5", stateCode: "32" }, "29")).toBe("inter");
  });

  it("rounds each line to paise, as the database does", () => {
    const lines = [
      { quantity: 10, unitCost: 45, taxRate: 18, cessRate: 0 },
      { quantity: 3, unitCost: 80, taxRate: 0, cessRate: 0 },
    ];
    expect(estimatePurchaseOrder(lines, "intra")).toEqual({
      lines: [
        { amount: 450, tax: 81, total: 531 },
        { amount: 240, tax: 0, total: 240 },
      ],
      subtotal: 690,
      cgst: 40.5,
      sgst: 40.5,
      igst: 0,
      cess: 0,
      tax: 81,
      total: 771,
    });
    expect(estimatePurchaseOrder(lines, "inter")).toMatchObject({ igst: 81, cgst: 0, total: 771 });
    expect(estimatePurchaseOrder(lines, null)).toMatchObject({ tax: 0, total: 690 });
    // Half of 18% of 33.33 is 2.99970 → 3.00 each.
    expect(
      estimatePurchaseOrder([{ quantity: 1, unitCost: 33.33, taxRate: 18, cessRate: 12 }], "intra"),
    ).toMatchObject({ cgst: 3, sgst: 3, cess: 4, tax: 10, total: 43.33 });
  });
});
