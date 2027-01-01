/**
 * Task 13.1: the product catalogue through the real API and PostgREST.
 *
 *   Nila owns "Fern"; Omar owns another business.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as uploadUrl } from "@/app/api/v1/files/upload-url/route";
import { POST as postCategory } from "@/app/api/v1/product-categories/route";
import {
  DELETE as deleteVariant,
  PATCH as patchVariant,
} from "@/app/api/v1/product-variants/[id]/route";
import { GET as listVariants, POST as postVariant } from "@/app/api/v1/product-variants/route";
import {
  DELETE as deleteProduct,
  GET as getProduct,
  PATCH as patchProduct,
} from "@/app/api/v1/products/[id]/route";
import { GET as listProducts, POST as postProduct } from "@/app/api/v1/products/route";

import { INTEGRATION, call, createUser, slug, userClient, type TestUser } from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

interface Variant {
  id: string;
  sku: string;
  barcode: string | null;
  attributes: Record<string, string>;
  sellingPrice: number;
}

describe.skipIf(!INTEGRATION)("product catalogue", () => {
  let nila: TestUser, omar: TestUser;
  let fern: string;
  let hairCare: string, shampoo: string;
  let productId: string;
  let variants: Variant[];

  beforeAll(async () => {
    [nila, omar] = await Promise.all([createUser("nila"), createUser("omar")]);
    const created = await userClient(nila.token).rpc("provision_tenant", {
      p_slug: slug("fern"),
      p_legal_name: "Fern",
      p_display_name: "Fern",
      p_business_type: "retail",
      p_plan_key: "professional",
    });
    if (created.error) throw created.error;
    fern = created.data;
    const other = await userClient(omar.token).rpc("provision_tenant", {
      p_slug: slug("omar"),
      p_legal_name: "Omar",
      p_display_name: "Omar",
      p_business_type: "retail",
    });
    if (other.error) throw other.error;
  });

  const as = (user: TestUser) => ({ token: user.token, tenantId: fern });

  it("adds a category and a subcategory", async () => {
    const top = await call(postCategory, "/api/v1/product-categories", {
      ...as(nila),
      method: "POST",
      body: { name: "Hair care" },
    });
    expect(top.status).toBe(201);
    expect(top.json).toMatchObject({ name: "Hair care", parentId: null, sort: 0 });
    hairCare = top.json.id as string;

    const sub = await call(postCategory, "/api/v1/product-categories", {
      ...as(nila),
      method: "POST",
      body: { name: "Shampoo", parentId: hairCare },
    });
    expect(sub.status).toBe(201);
    expect(sub.json).toMatchObject({ name: "Shampoo", parentId: hairCare });
    shampoo = sub.json.id as string;
  });

  it("adds a product in two sizes", async () => {
    const res = await call(postProduct, "/api/v1/products", {
      ...as(nila),
      method: "POST",
      body: {
        name: "Argan shampoo",
        brand: "Lumiere",
        categoryId: shampoo,
        unit: "BTL",
        hsnCode: "3305",
        variants: [
          {
            attributes: { Size: "250 ml" },
            barcode: "8901234567890",
            sellingPrice: "450",
            mrp: 500,
          },
          { attributes: { Size: "1 l" }, sku: "ARG-1L", sellingPrice: 1200, minStock: 3 },
        ],
      },
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({ name: "Argan shampoo", unit: "BTL", categoryId: shampoo });
    productId = res.json.id as string;
    variants = res.json.variants as Variant[];
    expect(variants.map((v) => [v.attributes.Size, v.sku])).toEqual([
      ["250 ml", "SKU-00001"],
      ["1 l", "ARG-1L"],
    ]);
  });

  it("refuses variants that can't be told apart, before the database", async () => {
    const res = await call(postProduct, "/api/v1/products", {
      ...as(nila),
      method: "POST",
      body: { name: "Twins", variants: [{ sellingPrice: 1 }, { sellingPrice: 2 }] },
    });
    expect(res.status).toBe(422);
  });

  it("refuses a SKU another product uses", async () => {
    const res = await call(postProduct, "/api/v1/products", {
      ...as(nila),
      method: "POST",
      body: { name: "Copy", variants: [{ sku: "arg-1l", sellingPrice: 1 }] },
    });
    expect(res.status).toBe(409);
    expect(res.json.error).toMatchObject({ message: "Another product already uses this SKU." });
  });

  it("finds it by name, SKU, barcode and parent category", async () => {
    for (const q of ["argan", "ARG-1", "8901234567890"]) {
      const res = await call(listProducts, `/api/v1/products?q=${encodeURIComponent(q)}`, as(nila));
      expect(res.status).toBe(200);
      expect((res.json.data as { id: string }[]).map((p) => p.id)).toEqual([productId]);
    }
    const inParent = await call(listProducts, `/api/v1/products?categoryId=${hairCare}`, as(nila));
    expect((inParent.json.data as { id: string }[]).map((p) => p.id)).toEqual([productId]);
    const none = await call(listProducts, "/api/v1/products?q=nothing-like-it", as(nila));
    expect(none.json.data).toEqual([]);
  });

  it("looks a variant up by its barcode, with its product", async () => {
    const res = await call(
      listVariants,
      "/api/v1/product-variants?barcode=8901234567890",
      as(nila),
    );
    expect(res.status).toBe(200);
    expect(res.json.data).toMatchObject([
      { sku: "SKU-00001", product: { id: productId, name: "Argan shampoo", unit: "BTL" } },
    ]);
  });

  it("changes the product and a variant", async () => {
    const product = await call(patchProduct, `/api/v1/products/${productId}`, {
      ...as(nila),
      method: "PATCH",
      params: { id: productId },
      body: { brand: "Lumière", categoryId: hairCare },
    });
    expect(product.status).toBe(200);
    expect(product.json).toMatchObject({ brand: "Lumière", categoryId: hairCare });

    const variant = await call(patchVariant, `/api/v1/product-variants/${variants[0]?.id}`, {
      ...as(nila),
      method: "PATCH",
      params: { id: variants[0]?.id },
      body: { sellingPrice: 425 },
    });
    expect(variant.status).toBe(200);
    expect(variant.json).toMatchObject({ sellingPrice: 425, mrp: 500 });

    const aboveMrp = await call(patchVariant, `/api/v1/product-variants/${variants[0]?.id}`, {
      ...as(nila),
      method: "PATCH",
      params: { id: variants[0]?.id },
      body: { sellingPrice: 600 },
    });
    expect(aboveMrp.status).toBe(422);
  });

  it("adds a third size, and refuses one without options", async () => {
    const added = await call(postVariant, "/api/v1/product-variants", {
      ...as(nila),
      method: "POST",
      body: { productId, attributes: { Size: "500 ml" }, sellingPrice: 799 },
    });
    expect(added.status).toBe(201);
    expect(added.json).toMatchObject({ sku: "SKU-00003", product: { id: productId } });

    const plain = await call(postVariant, "/api/v1/product-variants", {
      ...as(nila),
      method: "POST",
      body: { productId, sellingPrice: 1 },
    });
    expect(plain.status).toBe(422);
    expect(plain.json.error).toMatchObject({
      message: "Give each variant its options, e.g. Size: M.",
    });

    const removed = await call(deleteVariant, `/api/v1/product-variants/${added.json.id}`, {
      ...as(nila),
      method: "DELETE",
      params: { id: added.json.id as string },
    });
    expect(removed.status).toBe(204);
  });

  it("gives product pictures their own folder", async () => {
    const res = await call(uploadUrl, "/api/v1/files/upload-url", {
      ...as(nila),
      method: "POST",
      body: { purpose: "product_image", entityId: productId, mime: "image/png", size: 2048 },
    });
    expect(res.status).toBe(200);
    expect(res.json.path).toMatch(
      new RegExp(`^${fern}/core/products/${productId}/[0-9a-f-]+\\.png$`),
    );

    const pdf = await call(uploadUrl, "/api/v1/files/upload-url", {
      ...as(nila),
      method: "POST",
      body: { purpose: "product_image", entityId: productId, mime: "application/pdf", size: 2048 },
    });
    expect(pdf.status).toBe(422);
  });

  it("is not another business's to see", async () => {
    const res = await call(getProduct, `/api/v1/products/${productId}`, {
      token: omar.token,
      tenantId: fern,
      params: { id: productId },
    });
    expect(res.status).toBe(403);
    const direct = await userClient(omar.token).from("products").select("id").eq("id", productId);
    expect(direct.data).toEqual([]);
  });

  it("removes the product with its variants", async () => {
    const res = await call(deleteProduct, `/api/v1/products/${productId}`, {
      ...as(nila),
      method: "DELETE",
      params: { id: productId },
    });
    expect(res.status).toBe(204);
    const gone = await call(getProduct, `/api/v1/products/${productId}`, {
      ...as(nila),
      params: { id: productId },
    });
    expect(gone.status).toBe(404);
    const left = await call(
      listVariants,
      `/api/v1/product-variants?productId=${productId}`,
      as(nila),
    );
    expect(left.json.data).toEqual([]);
  });
});
