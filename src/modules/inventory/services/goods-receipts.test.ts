import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { createGoodsReceiptSchema, listGoodsReceiptsQuerySchema } from "../goods-receipts";
import { inventoryError, splitFieldMessage } from "./errors";
import { createGoodsReceipt, getGoodsReceipt, listGoodsReceipts } from "./goods-receipts";

const V1 = "00000000-0000-4000-8000-000000000001";
const PO = "00000000-0000-4000-8000-0000000000d1";

const RECEIPT = {
  id: "g-1",
  grn_number: "GRN/26-27/0001",
  received_date: "2027-01-05",
  branch_id: "b-1",
  warehouse_id: "w-1",
  supplier_id: "s-1",
  purchase_order_id: "po-1",
  supplier_ref: "DC-101",
  subtotal: "200.00",
  tenant_branches: { name: "Main" },
  warehouses: { name: "Store room" },
  suppliers: { name: "Kerala Oils" },
  purchase_orders: { po_number: "PO/26-27/0001" },
  financial_year: "2026-27",
  notes: null,
  created_at: "2027-01-05T10:00:00Z",
};

const LINE = {
  id: "l-1",
  variant_id: "v-1",
  sort: 0,
  quantity: "4.000",
  unit_cost: "50.00",
  amount: "200.00",
  product_variants: { sku: "SH-500", attributes: {}, products: { name: "Shampoo", unit: "BTL" } },
};

function client(
  rows: unknown[] = [RECEIPT],
  rpc = { data: null as unknown, error: null as unknown },
) {
  const calls: [string, ...unknown[]][] = [];
  const query = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const method of ["select", "eq", "or", "order", "range"]) {
      q[method] = vi.fn((...args: unknown[]) => {
        calls.push([method, ...args]);
        return q;
      });
    }
    q.maybeSingle = vi.fn().mockResolvedValue({ data: rows[0] ?? null, error: null });
    q.then = (resolve: (v: unknown) => unknown) =>
      resolve({
        data: table === "goods_receipt_items" ? [LINE] : rows,
        error: null,
        count: rows.length,
      });
    return q;
  };
  const rpcFn = vi.fn().mockResolvedValue(rpc);
  return {
    calls,
    rpc: rpcFn,
    client: {
      from: vi.fn((table: string) => query(table)),
      rpc: rpcFn,
    } as unknown as SupabaseClient<Database>,
  };
}

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

describe("goods receipts", () => {
  it("lists newest first, by number or the supplier's reference", async () => {
    const c = client();
    const page = await listGoodsReceipts(
      c.client,
      "t-1",
      listGoodsReceiptsQuerySchema.parse({ q: "DC-1", purchaseOrderId: PO }),
    );
    expect(page.items[0]).toEqual({
      id: "g-1",
      grnNumber: "GRN/26-27/0001",
      receivedDate: "2027-01-05",
      branchId: "b-1",
      branchName: "Main",
      warehouseId: "w-1",
      warehouseName: "Store room",
      supplierId: "s-1",
      supplierName: "Kerala Oils",
      purchaseOrderId: "po-1",
      poNumber: "PO/26-27/0001",
      supplierRef: "DC-101",
      subtotal: 200,
    });
    expect(c.calls).toContainEqual(["eq", "purchase_order_id", PO]);
    expect(c.calls).toContainEqual(["or", 'grn_number.ilike."%DC-1%",supplier_ref.ilike."%DC-1%"']);
    expect(c.calls).toContainEqual(["order", "received_date", { ascending: false }]);
  });

  it("reads a receipt with its lines, and NOT_FOUND for none", async () => {
    const receipt = await getGoodsReceipt(client().client, "t-1", "g-1");
    expect(receipt).toMatchObject({ financialYear: "2026-27", notes: null });
    expect(receipt.lines).toEqual([
      {
        id: "l-1",
        variantId: "v-1",
        label: "Shampoo",
        sku: "SH-500",
        unit: "BTL",
        quantity: 4,
        unitCost: 50,
        amount: 200,
      },
    ]);
    await rejectsWith(
      getGoodsReceipt(client([]).client, "t-1", "g-x"),
      (e) => e.code === "NOT_FOUND",
    );
  });

  it("posts with the database's keys, leaving out what wasn't given", async () => {
    const c = client([], { data: { id: "g-1", grn_number: "GRN/26-27/0001" }, error: null });
    const input = createGoodsReceiptSchema.parse({
      purchaseOrderId: PO,
      supplierRef: "DC-101",
      lines: [{ variantId: V1, quantity: "4" }],
    });
    await expect(createGoodsReceipt(c.client, "t-1", input)).resolves.toEqual({
      id: "g-1",
      grnNumber: "GRN/26-27/0001",
    });
    expect(c.rpc).toHaveBeenCalledWith("create_goods_receipt", {
      p_tenant_id: "t-1",
      p_data: {
        purchase_order_id: PO,
        supplier_ref: "DC-101",
        lines: [{ variant_id: V1, quantity: 4 }],
      },
    });
  });

  it("maps the database's refusals", () => {
    expect(splitFieldMessage("lines.0.quantity: only 6 left to receive")).toEqual({
      path: "lines.0.quantity",
      message: "Only 6 left to receive.",
    });
    expect(splitFieldMessage("received_date: goods can't be received in the future")).toEqual({
      path: "receivedDate",
      message: "Goods can't be received in the future.",
    });
    expect(splitFieldMessage("supplier_ref: use up to 60 characters").path).toBe("supplierRef");
    expect(splitFieldMessage("purchase_order: choose a purchase order").path).toBe(
      "purchaseOrderId",
    );
    expect(
      inventoryError({
        code: "MZ045",
        message: "approve this purchase order before receiving goods against it",
      }),
    ).toMatchObject({
      code: "CONFLICT",
      message: "Approve this purchase order before receiving goods against it.",
    });
  });
});
