import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { createPurchaseOrderSchema, listPurchaseOrdersQuerySchema } from "../purchase-orders";
import { inventoryError, splitFieldMessage } from "./errors";
import {
  cancelPurchaseOrder,
  createPurchaseOrder,
  getPurchaseOrder,
  listPurchaseOrders,
  updatePurchaseOrder,
} from "./purchase-orders";

const V1 = "00000000-0000-4000-8000-000000000001";
const S = "00000000-0000-4000-8000-0000000000a1";
const W = "00000000-0000-4000-8000-0000000000b1";

const ORDER = {
  id: "po-1",
  po_number: "PO/26-27/0001",
  status: "draft",
  order_date: "2027-01-05",
  expected_date: null,
  branch_id: "b-1",
  warehouse_id: "w-1",
  supplier_id: "s-1",
  total: "790.00",
  tenant_branches: { name: "Main" },
  warehouses: { name: "Store room" },
  suppliers: { name: "Kerala Oils", code: "SUP-1", gstin: "32ABCDE1234F1Z5" },
  financial_year: "2026-27",
  supply: "inter",
  subtotal: "700.00",
  cgst_total: "0.00",
  sgst_total: "0.00",
  igst_total: "90.00",
  cess_total: "0.00",
  tax_total: "90.00",
  notes: null,
  approved_at: null,
  cancelled_at: null,
  cancel_reason: null,
  created_at: "2027-01-05T00:00:00Z",
  updated_at: "2027-01-05T00:00:00Z",
};

const LINE = {
  id: "l-1",
  variant_id: "v-1",
  sort: 0,
  quantity: "10.000",
  qty_received: "0.000",
  unit_cost: "45.00",
  tax_rate_id: "r-1",
  tax_rate: "18.00",
  cess_rate: "0.00",
  amount: "450.00",
  tax_amount: "81.00",
  total: "531.00",
  product_variants: {
    sku: "SH-500",
    attributes: { Size: "500 ml" },
    products: { name: "Shampoo", unit: "BTL" },
  },
  tax_rates: { name: "GST 18%" },
};

/** A Supabase client answering every table with `rows`; calls are recorded. */
function client(
  rows: unknown[] = [ORDER],
  rpc = { data: null as unknown, error: null as unknown },
) {
  const calls: [string, ...unknown[]][] = [];
  const tables: string[] = [];
  const query = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const method of ["select", "eq", "in", "ilike", "order", "or", "range", "limit"]) {
      q[method] = vi.fn((...args: unknown[]) => {
        calls.push([method, ...args]);
        return q;
      });
    }
    q.maybeSingle = vi.fn().mockResolvedValue({ data: rows[0] ?? null, error: null });
    q.then = (resolve: (v: unknown) => unknown) =>
      resolve({
        data: table === "purchase_order_items" ? [LINE] : rows,
        error: null,
        count: rows.length,
      });
    return q;
  };
  const rpcFn = vi.fn().mockResolvedValue(rpc);
  return {
    calls,
    tables,
    rpc: rpcFn,
    client: {
      from: vi.fn((table: string) => {
        tables.push(table);
        return query(table);
      }),
      rpc: rpcFn,
    } as unknown as SupabaseClient<Database>,
  };
}

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

describe("purchase orders", () => {
  it("lists open orders newest first, by number", async () => {
    const c = client();
    const page = await listPurchaseOrders(
      c.client,
      "t-1",
      listPurchaseOrdersQuerySchema.parse({ q: "26-27/00_", page: "2" }),
    );
    expect(page).toMatchObject({ total: 1, page: 2, pageSize: 25 });
    expect(page.items[0]).toEqual({
      id: "po-1",
      poNumber: "PO/26-27/0001",
      status: "draft",
      orderDate: "2027-01-05",
      expectedDate: null,
      branchId: "b-1",
      branchName: "Main",
      warehouseId: "w-1",
      warehouseName: "Store room",
      supplierId: "s-1",
      supplierName: "Kerala Oils",
      total: 790,
    });
    expect(c.calls).toContainEqual(["in", "status", ["draft", "approved", "partially_received"]]);
    expect(c.calls).toContainEqual(["ilike", "po_number", "%26-27/00\\_%"]);
    expect(c.calls).toContainEqual(["order", "order_date", { ascending: false }]);
    expect(c.calls).toContainEqual(["range", 25, 49]);

    const one = client();
    await listPurchaseOrders(
      one.client,
      "t-1",
      listPurchaseOrdersQuerySchema.parse({ status: "cancelled", supplierId: S }),
    );
    expect(one.calls).toContainEqual(["eq", "status", "cancelled"]);
    expect(one.calls).toContainEqual(["eq", "supplier_id", S]);
    const all = client();
    await listPurchaseOrders(
      all.client,
      "t-1",
      listPurchaseOrdersQuerySchema.parse({ status: "all" }),
    );
    expect(all.calls.some(([m, col]) => (m === "eq" || m === "in") && col === "status")).toBe(
      false,
    );
  });

  it("reads an order with its lines, and NOT_FOUND for none", async () => {
    const order = await getPurchaseOrder(client().client, "t-1", "po-1");
    expect(order).toMatchObject({
      poNumber: "PO/26-27/0001",
      supply: "inter",
      subtotal: 700,
      igstTotal: 90,
      supplierGstin: "32ABCDE1234F1Z5",
    });
    expect(order.lines).toEqual([
      {
        id: "l-1",
        variantId: "v-1",
        label: "Shampoo · 500 ml",
        sku: "SH-500",
        unit: "BTL",
        quantity: 10,
        qtyReceived: 0,
        unitCost: 45,
        taxRateId: "r-1",
        taxRateName: "GST 18%",
        taxRate: 18,
        cessRate: 0,
        amount: 450,
        taxAmount: 81,
        total: 531,
      },
    ]);
    await rejectsWith(
      getPurchaseOrder(client([]).client, "t-1", "po-x"),
      (e) => e.code === "NOT_FOUND",
    );
  });

  it("sends the database's keys, leaving out what wasn't given", async () => {
    const c = client([], { data: { id: "po-1", po_number: "PO/26-27/0001" }, error: null });
    const input = createPurchaseOrderSchema.parse({
      supplierId: S,
      warehouseId: W,
      lines: [
        { variantId: V1, quantity: "5" },
        {
          variantId: "00000000-0000-4000-8000-000000000002",
          quantity: 1,
          unitCost: 9,
          taxRateId: "",
        },
      ],
    });
    await expect(createPurchaseOrder(c.client, "t-1", input)).resolves.toEqual({
      id: "po-1",
      poNumber: "PO/26-27/0001",
    });
    expect(c.rpc).toHaveBeenCalledWith("create_purchase_order", {
      p_tenant_id: "t-1",
      p_data: {
        supplier_id: S,
        warehouse_id: W,
        lines: [
          { variant_id: V1, quantity: 5 },
          {
            variant_id: "00000000-0000-4000-8000-000000000002",
            quantity: 1,
            unit_cost: 9,
            tax_rate_id: null,
          },
        ],
      },
    });

    const u = client();
    await updatePurchaseOrder(u.client, "po-1", { expectedDate: null, notes: "Call first" });
    expect(u.rpc).toHaveBeenCalledWith("update_purchase_order", {
      p_order_id: "po-1",
      p_changes: { expected_date: null, notes: "Call first" },
    });

    const x = client();
    await cancelPurchaseOrder(x.client, "po-1");
    expect(x.rpc).toHaveBeenCalledWith("cancel_purchase_order", { p_order_id: "po-1" });
    await cancelPurchaseOrder(x.client, "po-1", "Out of stock");
    expect(x.rpc).toHaveBeenLastCalledWith("cancel_purchase_order", {
      p_order_id: "po-1",
      p_reason: "Out of stock",
    });
  });

  it("maps the database's refusals", () => {
    expect(splitFieldMessage("lines.2.tax_rate_id: choose an active tax rate")).toEqual({
      path: "lines.2.taxRateId",
      message: "Choose an active tax rate.",
    });
    expect(splitFieldMessage("supplier: Kerala Oils is inactive; make it active first")).toEqual({
      path: "supplierId",
      message: "Kerala Oils is inactive; make it active first.",
    });
    expect(
      splitFieldMessage("order_date: keep the order date in the financial year 2026-27"),
    ).toEqual({
      path: "orderDate",
      message: "Keep the order date in the financial year 2026-27.",
    });
    const state = inventoryError({
      code: "MZ045",
      message: "only a draft purchase order can be changed",
    });
    expect(state).toMatchObject({
      code: "CONFLICT",
      message: "Only a draft purchase order can be changed.",
    });
    const taken = inventoryError({
      code: "23505",
      message: 'duplicate key value violates unique constraint "purchase_orders_number_key"',
    });
    expect(taken.code).toBe("CONFLICT");
    expect(taken.details).toMatchObject({ issues: [{ path: "orderDate" }] });
  });
});
