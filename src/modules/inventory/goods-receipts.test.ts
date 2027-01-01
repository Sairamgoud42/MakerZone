import { describe, expect, it } from "vitest";

import {
  createGoodsReceiptSchema,
  listGoodsReceiptsQuerySchema,
  remainingQuantity,
} from "./goods-receipts";

const V1 = "00000000-0000-4000-8000-000000000001";
const V2 = "00000000-0000-4000-8000-000000000002";
const PO = "00000000-0000-4000-8000-0000000000d1";
const S = "00000000-0000-4000-8000-0000000000a1";
const W = "00000000-0000-4000-8000-0000000000b1";

const paths = (input: unknown) =>
  (createGoodsReceiptSchema.safeParse(input).error?.issues ?? []).map((i) => [
    i.path.join("."),
    i.message,
  ]);

describe("goods receipt schemas", () => {
  it("takes a receipt against an order, blanks left out", () => {
    expect(
      createGoodsReceiptSchema.parse({
        purchaseOrderId: PO,
        supplierId: "",
        warehouseId: "",
        receivedDate: "",
        supplierRef: " DC-101 ",
        notes: "",
        lines: [
          { variantId: V1, quantity: "4", unitCost: "" },
          { variantId: V2, quantity: 2.5, unitCost: "55" },
        ],
      }),
    ).toEqual({
      purchaseOrderId: PO,
      supplierId: undefined,
      warehouseId: undefined,
      receivedDate: undefined,
      supplierRef: "DC-101",
      notes: null,
      lines: [
        { variantId: V1, quantity: 4, unitCost: undefined },
        { variantId: V2, quantity: 2.5, unitCost: 55 },
      ],
    });
  });

  it("needs a supplier and a warehouse without an order", () => {
    expect(paths({ lines: [{ variantId: V1, quantity: 1 }] })).toEqual([
      ["supplierId", "Choose a supplier."],
      ["warehouseId", "Choose where the goods arrived."],
    ]);
    expect(
      createGoodsReceiptSchema.safeParse({
        supplierId: S,
        warehouseId: W,
        receivedDate: "2027-01-05",
        lines: [{ variantId: V1, quantity: 1 }],
      }).success,
    ).toBe(true);
  });

  it("refuses an empty receipt, an item twice, a long reference and unknown keys", () => {
    expect(paths({ purchaseOrderId: PO, lines: [] })).toEqual([
      ["lines", "Add at least one item."],
    ]);
    expect(
      paths({
        purchaseOrderId: PO,
        lines: [
          { variantId: V1, quantity: 1 },
          { variantId: V1, quantity: 1 },
        ],
      }),
    ).toEqual([["lines.1.variantId", "This item is already in the list."]]);
    expect(
      paths({
        purchaseOrderId: PO,
        supplierRef: "x".repeat(61),
        lines: [{ variantId: V1, quantity: 1 }],
      }),
    ).toEqual([["supplierRef", "Use up to 60 characters."]]);
    expect(
      createGoodsReceiptSchema.safeParse({
        purchaseOrderId: PO,
        status: "posted",
        lines: [{ variantId: V1, quantity: 1 }],
      }).success,
    ).toBe(false);
    expect(paths({ purchaseOrderId: PO, lines: [{ variantId: V1, quantity: "0" }] })[0]?.[0]).toBe(
      "lines.0.quantity",
    );
  });

  it("lists newest first, 25 a page", () => {
    expect(listGoodsReceiptsQuerySchema.parse({ purchaseOrderId: "" })).toEqual({
      purchaseOrderId: undefined,
      page: 1,
      pageSize: 25,
    });
  });

  it("works out what is still to come", () => {
    expect(remainingQuantity({ quantity: 10, qtyReceived: 4 })).toBe(6);
    expect(remainingQuantity({ quantity: 2.5, qtyReceived: 0.1 })).toBe(2.4);
    expect(remainingQuantity({ quantity: 1, qtyReceived: 1 })).toBe(0);
  });
});
