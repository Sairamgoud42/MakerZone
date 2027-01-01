"use server";

// The product catalogue from the workspace pages (FR-CORE-04, FR-INV-01). Same
// guards and services as /api/v1/products, /api/v1/product-categories and
// /api/v1/product-variants; the database functions check the permission and
// all branches again, and audit.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { runAction, type ActionResult } from "@/lib/http";
import {
  createProductCategorySchema,
  createProductSchema,
  productVariantSchema,
  updateProductCategorySchema,
  updateProductSchema,
  updateProductVariantSchema,
  variantAttributesSchema,
} from "@/modules/core";
import {
  createProduct,
  createProductCategory,
  createProductVariant,
  deleteProduct,
  deleteProductCategory,
  deleteProductVariant,
  getProduct,
  listProductCategories,
  updateProduct,
  updateProductCategory,
  updateProductVariant,
} from "@/modules/core/server";
import { getActionContext, requireAccess, type RequestContext } from "@/modules/tenants/server";

const uuid = z.uuid();

async function categoryOf(ctx: RequestContext, id: string) {
  const category = (await listProductCategories(ctx.client, ctx.tenant.id)).find(
    (c) => c.id === uuid.parse(id),
  );
  if (!category) throw new AppError("NOT_FOUND", { message: "Category not found." });
  return category;
}

/** The variant, if it belongs to a product of the active business. */
async function variantOf(ctx: RequestContext, productId: string, variantId: string) {
  const product = await getProduct(ctx.client, ctx.tenant.id, uuid.parse(productId));
  const variant = product.variants.find((v) => v.id === uuid.parse(variantId));
  if (!variant) throw new AppError("NOT_FOUND", { message: "Variant not found." });
  return { product, variant };
}

// ── Products ───────────────────────────────────────────────────────────────

export async function createProductAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("products.create", async () => {
    const ctx = await getActionContext();
    const input = createProductSchema.parse(values);
    requireAccess(ctx, { module: "core", permission: "core.product.create" });
    return createProduct(ctx.client, ctx.tenant.id, input);
  });
  if (!result.ok) return result;
  refresh();
  redirect(`/products/${result.data}?created=1`);
}

export async function updateProductAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("products.update", async () => {
    const ctx = await getActionContext();
    const input = updateProductSchema.parse(values);
    requireAccess(ctx, { module: "core", permission: "core.product.update" });
    const product = await getProduct(ctx.client, ctx.tenant.id, uuid.parse(id));
    await updateProduct(ctx.client, product.id, input);
    refresh();
    return undefined;
  });
}

export async function deleteProductAction(id: string): Promise<ActionResult> {
  const result = await runAction("products.delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: "core", permission: "core.product.delete" });
    const product = await getProduct(ctx.client, ctx.tenant.id, uuid.parse(id));
    await deleteProduct(ctx.client, product.id);
    return undefined;
  });
  if (!result.ok) return result;
  refresh();
  redirect("/products?deleted=1");
}

// ── Variants ───────────────────────────────────────────────────────────────

/**
 * Adds a variant. A product that had one variant without options gives that
 * one its options first (`existing`), so the two can be told apart.
 */
export async function addVariantAction(
  productId: string,
  values: unknown,
  existing?: unknown,
): Promise<ActionResult> {
  return runAction("products.variant_create", async () => {
    const ctx = await getActionContext();
    const input = productVariantSchema.parse(values);
    const first = existing === undefined ? null : variantAttributesSchema.parse(existing);
    requireAccess(ctx, { module: "core", permission: "core.product.update" });
    const product = await getProduct(ctx.client, ctx.tenant.id, uuid.parse(productId));
    const only = product.variants.length === 1 ? product.variants[0] : null;
    if (first && only && Object.keys(only.attributes).length === 0) {
      await updateProductVariant(ctx.client, only.id, { attributes: first });
    }
    await createProductVariant(ctx.client, product.id, input);
    refresh();
    return undefined;
  });
}

export async function updateVariantAction(
  productId: string,
  variantId: string,
  values: unknown,
): Promise<ActionResult> {
  return runAction("products.variant_update", async () => {
    const ctx = await getActionContext();
    const input = updateProductVariantSchema.parse(values);
    requireAccess(ctx, { module: "core", permission: "core.product.update" });
    const { variant } = await variantOf(ctx, productId, variantId);
    await updateProductVariant(ctx.client, variant.id, input);
    refresh();
    return undefined;
  });
}

export async function deleteVariantAction(
  productId: string,
  variantId: string,
): Promise<ActionResult> {
  return runAction("products.variant_delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: "core", permission: "core.product.update" });
    const { variant } = await variantOf(ctx, productId, variantId);
    await deleteProductVariant(ctx.client, variant.id);
    refresh();
    return undefined;
  });
}

// ── Categories ─────────────────────────────────────────────────────────────

export async function createProductCategoryAction(values: unknown): Promise<ActionResult> {
  return runAction("products.category_create", async () => {
    const ctx = await getActionContext();
    const input = createProductCategorySchema.parse(values);
    requireAccess(ctx, { module: "core", permission: "core.product.create" });
    await createProductCategory(ctx.client, ctx.tenant.id, input);
    refresh();
    return undefined;
  });
}

export async function updateProductCategoryAction(
  id: string,
  values: unknown,
): Promise<ActionResult> {
  return runAction("products.category_update", async () => {
    const ctx = await getActionContext();
    const input = updateProductCategorySchema.parse(values);
    requireAccess(ctx, { module: "core", permission: "core.product.update" });
    const category = await categoryOf(ctx, id);
    await updateProductCategory(ctx.client, category.id, input);
    refresh();
    return undefined;
  });
}

export async function deleteProductCategoryAction(id: string): Promise<ActionResult> {
  return runAction("products.category_delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: "core", permission: "core.product.delete" });
    const category = await categoryOf(ctx, id);
    await deleteProductCategory(ctx.client, category.id);
    refresh();
    return undefined;
  });
}
