import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import {
  createProduct,
  createProductVariant,
  getProduct,
  listProductCategories,
  listProducts,
  updateProductCategory,
} from "./products";

const variant = (over: Record<string, unknown> = {}) => ({
  id: "v-1",
  product_id: "p-1",
  attributes: {},
  sku: "SKU-00001",
  barcode: "8901234567890",
  purchase_price: "300.50",
  selling_price: "450.00",
  mrp: "500.00",
  min_stock: "5.000",
  reorder_qty: null,
  sort: 0,
  updated_at: "2027-01-01T10:00:00Z",
  ...over,
});

const product = (over: Record<string, unknown> = {}) => ({
  id: "p-1",
  category_id: "c-1",
  name: "Argan shampoo",
  brand: "Lumiere",
  description: null,
  unit: "BTL",
  hsn_code: "3305",
  tax_rate_id: null,
  price_includes_tax: null,
  updated_at: "2027-01-01T10:00:00Z",
  product_variants: [variant()],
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
    for (const method of ["select", "eq", "order", "ilike", "limit", "in", "or"]) {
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

describe("reads", () => {
  it("turns numeric strings into numbers", async () => {
    const c = client({ tables: { products: [product()] } });
    const found = await getProduct(c.client, "t-1", "p-1");
    expect(found).toMatchObject({
      unit: "BTL",
      hsnCode: "3305",
      variants: [
        { sku: "SKU-00001", sellingPrice: 450, mrp: 500, purchasePrice: 300.5, minStock: 5 },
      ],
    });
    expect(found.variants[0]?.reorderQty).toBeNull();
  });

  it("lists variants in display order", async () => {
    const c = client({
      tables: {
        products: [
          product({
            product_variants: [
              variant({ id: "v-2", sort: 1, attributes: { Size: "1 l" } }),
              variant({ id: "v-1", sort: 0, attributes: { Size: "250 ml" } }),
            ],
          }),
        ],
      },
    });
    const [found] = await listProducts(c.client, "t-1");
    expect(found?.variants.map((v) => v.attributes.Size)).toEqual(["250 ml", "1 l"]);
  });

  it("NOT_FOUND for a product it can't see", async () => {
    await rejectsWith(getProduct(client().client, "t-1", "p-9"), (e) => e.code === "NOT_FOUND");
  });

  it("searches names and brands, and products whose SKU or barcode matches", async () => {
    const c = client({
      tables: { product_variants: [{ product_id: "p-7" }], products: [product()] },
    });
    await listProducts(c.client, "t-1", { q: "50%_off, (x)" });
    const variantFilter = c.calls.find(([t, m]) => t === "product_variants" && m === "or");
    expect(variantFilter?.[2]).toBe('sku.ilike."%50\\\\%\\\\_off, (x)%",barcode.eq."50%_off, (x)"');
    const productFilter = c.calls.find(([t, m]) => t === "products" && m === "or");
    expect(productFilter?.[2]).toBe(
      'name.ilike."%50\\\\%\\\\_off, (x)%",brand.ilike."%50\\\\%\\\\_off, (x)%",id.in.(p-7)',
    );
  });

  it("a category includes its subcategories", async () => {
    const c = client({
      tables: {
        product_categories: [
          { id: "c-1", name: "Hair care", parent_id: null, sort: 0 },
          { id: "c-2", name: "Shampoo", parent_id: "c-1", sort: 0 },
          { id: "c-3", name: "Skin care", parent_id: null, sort: 1 },
        ],
        products: [],
      },
    });
    await listProducts(c.client, "t-1", { categoryId: "c-1" });
    expect(c.calls).toContainEqual(["products", "in", "category_id", ["c-1", "c-2"]]);
  });

  it("lists subcategories right after their category", async () => {
    const c = client({
      tables: {
        product_categories: [
          { id: "c-3", name: "Skin care", parent_id: null, sort: 1 },
          { id: "c-2", name: "Shampoo", parent_id: "c-1", sort: 0 },
          { id: "c-1", name: "Hair care", parent_id: null, sort: 0 },
        ],
      },
    });
    const categories = await listProductCategories(c.client, "t-1");
    expect(categories.map((cat) => cat.id)).toEqual(["c-3", "c-1", "c-2"]);
  });
});

describe("writes", () => {
  it("sends the product and its variants in the database's words", async () => {
    const c = client({ rpc: { data: "p-1", error: null } });
    await createProduct(c.client, "t-1", {
      name: "Argan shampoo",
      unit: "BTL",
      brand: null,
      variants: [{ attributes: {}, sellingPrice: 450, sku: null, mrp: 500 }],
    });
    expect(c.rpc).toHaveBeenCalledWith("create_product", {
      p_tenant_id: "t-1",
      p_data: {
        name: "Argan shampoo",
        unit: "BTL",
        brand: null,
        variants: [{ attributes: {}, selling_price: 450, sku: null, mrp: 500 }],
      },
    });
  });

  it("moves a category with parent_id", async () => {
    const c = client();
    await updateProductCategory(c.client, "c-2", { parentId: null });
    expect(c.rpc).toHaveBeenCalledWith("update_product_category", {
      p_category_id: "c-2",
      p_changes: { parent_id: null },
    });
  });

  it("explains a taken SKU on its field", async () => {
    const c = client({
      rpc: {
        data: null,
        error: {
          code: "23505",
          message: 'duplicate key value violates unique constraint "product_variants_sku_key"',
        },
      },
    });
    await rejectsWith(
      createProductVariant(c.client, "p-1", { attributes: { Size: "M" }, sellingPrice: 1 }),
      (e) =>
        e.code === "CONFLICT" &&
        e.message === "Another product already uses this SKU." &&
        JSON.stringify(e.details).includes('"path":"sku"'),
    );
  });

  it("puts the database's own checks on the right field", async () => {
    const c = client({
      rpc: {
        data: null,
        error: { code: "22023", message: "give each variant its options, e.g. Size: M" },
      },
    });
    await rejectsWith(
      createProductVariant(c.client, "p-1", { attributes: {}, sellingPrice: 1 }),
      (e) =>
        e.code === "VALIDATION_FAILED" &&
        e.message === "Give each variant its options, e.g. Size: M." &&
        JSON.stringify(e.details).includes('"path":"attributes"'),
    );
  });

  it("the plan's products limit is a 402 with the limit", async () => {
    const c = client({
      rpc: {
        data: null,
        error: {
          code: "MZ016",
          message: "limit",
          details: '{"metric" : "products", "limit" : 200}',
        },
      },
    });
    await rejectsWith(
      createProduct(c.client, "t-1", {
        name: "One too many",
        unit: "PCS",
        variants: [{ attributes: {}, sellingPrice: 1 }],
      }),
      (e) =>
        e.code === "QUOTA_EXCEEDED" &&
        e.message === "Your plan allows 200 products. Upgrade to add more." &&
        (e.details as { metric: string }).metric === "products",
    );
  });

  it("a member without every branch is told why", async () => {
    const c = client({
      rpc: { data: null, error: { code: "42501", message: "this needs access to all branches" } },
    });
    await rejectsWith(
      createProductVariant(c.client, "p-1", { attributes: { Size: "M" }, sellingPrice: 1 }),
      (e) =>
        e.code === "FORBIDDEN" &&
        e.message === "Only people who manage every branch can change the catalogue.",
    );
  });
});
