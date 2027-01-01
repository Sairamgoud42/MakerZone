import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { inventoryError, splitFieldMessage } from "./errors";
import { listStock, listStockLedger, recordOpeningStock } from "./stock";
import { createWarehouse, listWarehouses } from "./warehouses";

const variant = (over: Record<string, unknown> = {}) => ({
  id: "v-1",
  sku: "SHA-250",
  attributes: { Size: "250 ml" },
  min_stock: "5.000",
  products: { id: "p-1", name: "Argan shampoo", brand: "Lumiere", unit: "BTL" },
  ...over,
});

/** A Supabase client whose tables answer with `tables[name]`; calls are recorded per table. */
function client({
  tables = {} as Record<string, unknown[]>,
  rpc = { data: null as unknown, error: null as unknown },
} = {}) {
  const calls: [string, string, ...unknown[]][] = [];
  const from = vi.fn((table: string) => {
    const rows = tables[table] ?? [];
    const query: Record<string, unknown> = {};
    for (const method of ["select", "eq", "order", "ilike", "limit", "in", "or", "lt"]) {
      query[method] = vi.fn((...args: unknown[]) => {
        calls.push([table, method, ...args]);
        return query;
      });
    }
    query.maybeSingle = vi.fn().mockResolvedValue({ data: rows[0] ?? null, error: null });
    query.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows, error: null });
    return query;
  });
  const rpcFn = vi.fn().mockResolvedValue(rpc);
  return {
    calls,
    rpc: rpcFn,
    client: { from, rpc: rpcFn } as unknown as SupabaseClient<Database>,
  };
}

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

describe("stock", () => {
  it("numbers, value at average cost, low stock, by product name", async () => {
    const c = client({
      tables: {
        stock_balances: [
          {
            warehouse_id: "w-1",
            qty_on_hand: "4.000",
            qty_reserved: "0.000",
            avg_cost: "55.5000",
            product_variants: variant(),
            warehouses: { id: "w-1", name: "Main store", code: "WH-1" },
          },
          {
            warehouse_id: "w-1",
            qty_on_hand: "12.000",
            qty_reserved: "0.000",
            avg_cost: "10.0000",
            product_variants: variant({
              id: "v-2",
              attributes: {},
              min_stock: null,
              products: { id: "p-2", name: "Almond oil", brand: null, unit: "BTL" },
            }),
            warehouses: { id: "w-1", name: "Main store", code: "WH-1" },
          },
        ],
      },
    });
    const rows = await listStock(c.client, "t-1");
    expect(rows.map((r) => [r.productName, r.variantLabel, r.qtyOnHand, r.value, r.low])).toEqual([
      ["Almond oil", "", 12, 120, false],
      ["Argan shampoo", "250 ml", 4, 222, true],
    ]);
    expect((await listStock(c.client, "t-1", { low: true })).map((r) => r.variantId)).toEqual([
      "v-1",
    ]);
  });

  it("the ledger: newest first, a page and where the next starts", async () => {
    const entry = (seq: number) => ({
      id: `e-${seq}`,
      seq: String(seq),
      occurred_at: "2027-01-02T10:00:00Z",
      txn_type: "opening",
      qty_in: "2.000",
      qty_out: "0.000",
      unit_cost: "50.0000",
      balance_after: "2.000",
      source_type: "opening_stock",
      source_id: "s-1",
      note: null,
      variant_id: "v-1",
      warehouse_id: "w-1",
      product_variants: seq === 8 ? null : variant(),
      warehouses: seq === 8 ? null : { name: "Main store" },
    });
    const c = client({ tables: { inventory_transactions: [entry(10), entry(9), entry(8)] } });
    const page = await listStockLedger(c.client, "t-1", { limit: 2, before: 11 });
    expect(page.nextBefore).toBe(9);
    expect(page.data.map((e) => [e.seq, e.qtyIn, e.item?.productName])).toEqual([
      [10, 2, "Argan shampoo"],
      [9, 2, "Argan shampoo"],
    ]);
    expect(c.calls).toContainEqual(["inventory_transactions", "lt", "seq", 11]);
    expect(c.calls).toContainEqual(["inventory_transactions", "limit", 3]);
    const last = await listStockLedger(c.client, "t-1", { limit: 5 });
    expect(last.nextBefore).toBeNull();
    expect(last.data[2]).toMatchObject({ item: null, warehouseName: null });
  });

  it("opening stock goes to the database as its function reads it", async () => {
    const c = client({ rpc: { data: { id: "s-1", lines: 1 }, error: null } });
    const result = await recordOpeningStock(c.client, "t-1", {
      warehouseId: "w-1",
      lines: [{ variantId: "v-1", quantity: 3 }],
    });
    expect(result).toEqual({ id: "s-1", lines: 1 });
    expect(c.rpc).toHaveBeenCalledWith("record_opening_stock", {
      p_tenant_id: "t-1",
      p_data: { warehouse_id: "w-1", lines: [{ variant_id: "v-1", quantity: 3 }] },
    });
  });
});

describe("warehouses", () => {
  it("by branch, each branch's default first", async () => {
    const w = (id: string, branch: string, name: string, isDefault = false) => ({
      id,
      branch_id: branch,
      name,
      code: id.toUpperCase(),
      is_default: isDefault,
      tenant_branches: { name: branch },
    });
    const c = client({
      tables: {
        warehouses: [
          w("a", "North", "Annex"),
          w("b", "Main", "Back room"),
          w("c", "Main", "Shop", true),
          w("d", "North", "Store", true),
        ],
      },
    });
    expect((await listWarehouses(c.client, "t-1")).map((x) => x.id)).toEqual(["c", "b", "d", "a"]);
  });

  it("a taken code lands on the code field", async () => {
    const c = client({
      rpc: {
        data: null,
        error: {
          code: "23505",
          message: 'duplicate key value violates unique constraint "warehouses_code_key"',
        },
      },
    });
    await rejectsWith(
      createWarehouse(c.client, "t-1", { branchId: "b-1", name: "Godown", code: "GD-1" }),
      (e) => e.code === "CONFLICT" && e.message === "Another warehouse already uses this code.",
    );
  });
});

describe("errors", () => {
  it("a function's message goes on the field it names", () => {
    expect(splitFieldMessage("lines.2.variant_id: this item is already in the list")).toEqual({
      path: "lines.2.variantId",
      message: "This item is already in the list.",
    });
    expect(splitFieldMessage("branch: choose one of the business's branches")).toEqual({
      path: "branchId",
      message: "Choose one of the business's branches.",
    });
    expect(splitFieldMessage("make another warehouse the branch's default first")).toEqual({
      path: null,
      message: "Make another warehouse the branch's default first.",
    });
  });

  it("not enough stock is a conflict that says how much there is", () => {
    const error = inventoryError({
      code: "MZ043",
      message: "not enough stock: 12 on hand",
      details: '{"on_hand" : 12.000, "requested" : 20.000}',
    });
    expect(error.code).toBe("CONFLICT");
    expect(error.message).toBe("Not enough stock: 12 on hand.");
    expect(error.details).toEqual({ onHand: 12 });
  });

  it("the module, the branch and a warehouse that still holds stock", () => {
    expect(
      inventoryError({ code: "42501", message: "this needs the Inventory Management module" }).code,
    ).toBe("MODULE_DISABLED");
    expect(
      inventoryError({ code: "42501", message: "this needs access to all branches" }).message,
    ).toBe("You can only do this for the branches you work in.");
    expect(
      inventoryError({
        code: "MZ044",
        message: "this warehouse still holds stock; move it out first",
      }),
    ).toMatchObject({
      code: "CONFLICT",
      message: "This warehouse still holds stock; move it out first.",
    });
  });
});
