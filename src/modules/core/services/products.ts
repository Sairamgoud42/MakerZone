/**
 * The product catalogue (FR-CORE-04, FR-INV-01): categories, products and
 * their variants. Reads go through RLS (core.product.view). Writes go through
 * the catalogue functions, which check the permission, all branches and the
 * plan's products limit, and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import type {
  CreateProductCategoryInput,
  CreateProductInput,
  ListProductVariantsQuery,
  ListProductsQuery,
  ProductVariantInput,
  UpdateProductCategoryInput,
  UpdateProductInput,
  UpdateProductVariantInput,
} from "../products";

type Client = SupabaseClient<Database>;

const issue = (path: string, message: string) => ({ path, message });
const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

/** The field a function's 22023 message is about. */
function pathOf(message: string): string | null {
  if (/subcategor|parent/.test(message)) return "parentId";
  if (/category/.test(message)) return "categoryId";
  if (/tax rate/.test(message)) return "taxRateId";
  if (/selling price/.test(message)) return "sellingPrice";
  if (/option/.test(message)) return "attributes";
  if (/variant/.test(message)) return "variants";
  return null;
}

const ERRORS: DatabaseErrorOptions = {
  fields: {
    product_categories_name_length: issue("name", "Enter a name."),
    product_categories_name_key: issue("name", "There is already a category with this name here."),
    products_name_length: issue("name", "Enter the product name."),
    products_name_key: issue("name", "There is already a product with this name and brand."),
    products_brand_length: issue("brand", "Use up to 60 characters."),
    products_description_length: issue("description", "Use up to 2000 characters."),
    products_unit_check: issue("unit", "Choose a unit."),
    products_hsn_code_format: issue("hsnCode", "Use the 4–8 digit HSN code."),
    product_variants_sku_key: issue("sku", "Another product already uses this SKU."),
    product_variants_sku_format: issue(
      "sku",
      "Use up to 40 letters, digits, dots, dashes or slashes.",
    ),
    product_variants_barcode_key: issue("barcode", "Another product already has this barcode."),
    product_variants_barcode_format: issue("barcode", "Use the 4–48 character code on the pack."),
    product_variants_attributes_key: issue("attributes", "Another variant has these options."),
    product_variants_price_range: issue("sellingPrice", "Enter 0 to 1,00,00,000."),
    product_variants_mrp_check: issue("sellingPrice", "The selling price can't be above the MRP."),
    product_variants_stock_range: issue("minStock", "Enter 0 to 1,00,00,00,000."),
  },
  codes: {
    "22023": (e) => {
      const message = sentence(e.message);
      const path = pathOf(e.message);
      return new AppError("VALIDATION_FAILED", {
        message,
        ...(path ? { details: { issues: [issue(path, message)] } } : {}),
        cause: e,
      });
    },
    "42501": (e) =>
      new AppError("FORBIDDEN", {
        message: /all branches/.test(e.message)
          ? "Only people who manage every branch can change the catalogue."
          : undefined,
        cause: e,
      }),
    P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message), cause: e }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
    MZ016: (e) => {
      const limit = Number(/"limit"\s*:\s*(\d+)/.exec(e.details ?? "")?.[1]);
      return new AppError("QUOTA_EXCEEDED", {
        message: Number.isFinite(limit)
          ? `Your plan allows ${limit.toLocaleString("en-IN")} products. Upgrade to add more.`
          : "Your plan's product limit is reached. Upgrade to add more.",
        details: { metric: "products", ...(Number.isFinite(limit) ? { limit } : {}) },
        cause: e,
      });
    },
  },
};

const productError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

/** A value for a PostgREST or() filter, quoted so commas and brackets are kept. */
const quoted = (value: string) => `"${value.replace(/["\\]/g, (c) => `\\${c}`)}"`;
/** "%text%" for ilike, with the wildcards in the text escaped. */
const contains = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// ── Reads ──────────────────────────────────────────────────────────────────

export interface ProductCategory {
  id: string;
  name: string;
  /** The category of a subcategory; null for a top-level category. */
  parentId: string | null;
  sort: number;
}

/** Top-level categories in display order, each followed by its subcategories. */
export async function listProductCategories(
  client: Client,
  tenantId: string,
): Promise<ProductCategory[]> {
  const { data, error } = await client
    .from("product_categories")
    .select("id, name, parent_id, sort")
    .eq("tenant_id", tenantId)
    .order("sort")
    .order("name");
  if (error) throw productError(error);
  const rows = (data ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    parentId: r.parent_id,
    sort: r.sort,
  }));
  const tops = rows.filter((r) => r.parentId === null);
  const ids = new Set(tops.map((t) => t.id));
  return [
    ...tops.flatMap((top) => [top, ...rows.filter((r) => r.parentId === top.id)]),
    // A subcategory whose category isn't visible (never expected) still shows.
    ...rows.filter((r) => r.parentId !== null && !ids.has(r.parentId)),
  ];
}

export interface ProductVariant {
  id: string;
  productId: string;
  /** { Size: "M" }; {} for a product's only variant. */
  attributes: Record<string, string>;
  sku: string;
  barcode: string | null;
  purchasePrice: number | null;
  sellingPrice: number;
  mrp: number | null;
  /** The reorder level. */
  minStock: number | null;
  reorderQty: number | null;
  sort: number;
  updatedAt: string;
}

export interface Product {
  id: string;
  categoryId: string | null;
  name: string;
  brand: string | null;
  description: string | null;
  /** GST unit quantity code, e.g. PCS. */
  unit: string;
  hsnCode: string | null;
  taxRateId: string | null;
  /** null: the business default. */
  priceIncludesTax: boolean | null;
  /** In display order; at least one. */
  variants: ProductVariant[];
  updatedAt: string;
}

const VARIANT_COLUMNS =
  "id, product_id, attributes, sku, barcode, purchase_price, selling_price, mrp, min_stock, reorder_qty, sort, updated_at";
const COLUMNS = `id, category_id, name, brand, description, unit, hsn_code, tax_rate_id, price_includes_tax, updated_at, product_variants(${VARIANT_COLUMNS})`;

type Numeric = number | string;
interface VariantRow {
  id: string;
  product_id: string;
  attributes: Json;
  sku: string;
  barcode: string | null;
  purchase_price: Numeric | null;
  selling_price: Numeric;
  mrp: Numeric | null;
  min_stock: Numeric | null;
  reorder_qty: Numeric | null;
  sort: number;
  updated_at: string;
}
interface Row {
  id: string;
  category_id: string | null;
  name: string;
  brand: string | null;
  description: string | null;
  unit: string;
  hsn_code: string | null;
  tax_rate_id: string | null;
  price_includes_tax: boolean | null;
  updated_at: string;
  product_variants: VariantRow[] | null;
}

// numeric arrives as a number or a string depending on the driver.
const num = (v: Numeric | null) => (v === null ? null : Number(v));

function toVariant(row: VariantRow): ProductVariant {
  const attrs =
    row.attributes && typeof row.attributes === "object" && !Array.isArray(row.attributes)
      ? Object.fromEntries(Object.entries(row.attributes).map(([k, v]) => [k, String(v)]))
      : {};
  return {
    id: row.id,
    productId: row.product_id,
    attributes: attrs,
    sku: row.sku,
    barcode: row.barcode,
    purchasePrice: num(row.purchase_price),
    sellingPrice: Number(row.selling_price),
    mrp: num(row.mrp),
    minStock: num(row.min_stock),
    reorderQty: num(row.reorder_qty),
    sort: row.sort,
    updatedAt: row.updated_at,
  };
}

function toProduct(row: Row): Product {
  return {
    id: row.id,
    categoryId: row.category_id,
    name: row.name,
    brand: row.brand,
    description: row.description,
    unit: row.unit,
    hsnCode: row.hsn_code,
    taxRateId: row.tax_rate_id,
    priceIncludesTax: row.price_includes_tax,
    variants: (row.product_variants ?? [])
      .map(toVariant)
      .sort((a, b) => a.sort - b.sort || a.sku.localeCompare(b.sku)),
    updatedAt: row.updated_at,
  };
}

/**
 * Products by name (up to 1000). `q` matches the name or brand (contains, any
 * case), a SKU (contains) or a barcode (exactly). `categoryId` includes its
 * subcategories.
 */
export async function listProducts(
  client: Client,
  tenantId: string,
  query: ListProductsQuery = {},
): Promise<Product[]> {
  let request = client.from("products").select(COLUMNS).eq("tenant_id", tenantId).order("name");
  if (query.categoryId) {
    const categories = await listProductCategories(client, tenantId);
    const ids = categories
      .filter((c) => c.id === query.categoryId || c.parentId === query.categoryId)
      .map((c) => c.id);
    request = request.in("category_id", ids.length > 0 ? ids : [query.categoryId]);
  }
  if (query.q) {
    const { data: matches, error } = await client
      .from("product_variants")
      .select("product_id")
      .eq("tenant_id", tenantId)
      .or(`sku.ilike.${quoted(contains(query.q))},barcode.eq.${quoted(query.q)}`)
      .limit(200);
    if (error) throw productError(error);
    const ids = [...new Set((matches ?? []).map((m) => m.product_id))];
    const pattern = quoted(contains(query.q));
    request = request.or(
      [
        `name.ilike.${pattern}`,
        `brand.ilike.${pattern}`,
        ...(ids.length ? [`id.in.(${ids.join(",")})`] : []),
      ].join(","),
    );
  }
  const { data, error } = await request.limit(1000);
  if (error) throw productError(error);
  return ((data ?? []) as unknown as Row[]).map(toProduct);
}

/** NOT_FOUND for a missing, removed or invisible product. */
export async function getProduct(client: Client, tenantId: string, id: string): Promise<Product> {
  const { data, error } = await client
    .from("products")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw productError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Product not found." });
  return toProduct(data as unknown as Row);
}

export interface ProductVariantWithProduct extends ProductVariant {
  product: { id: string; name: string; brand: string | null; unit: string };
}

const VARIANT_WITH_PRODUCT = `${VARIANT_COLUMNS}, products!inner(id, name, brand, unit)`;
type VariantWithProductRow = VariantRow & {
  products: { id: string; name: string; brand: string | null; unit: string };
};
const toVariantWithProduct = (row: VariantWithProductRow): ProductVariantWithProduct => ({
  ...toVariant(row),
  product: row.products,
});

/**
 * Variants with their product (up to 200): of one product, matching `q` (SKU
 * or product name, contains) or with exactly this barcode (scanners).
 */
export async function listProductVariants(
  client: Client,
  tenantId: string,
  query: ListProductVariantsQuery = {},
): Promise<ProductVariantWithProduct[]> {
  let request = client
    .from("product_variants")
    .select(VARIANT_WITH_PRODUCT)
    .eq("tenant_id", tenantId)
    .order("sku");
  if (query.productId) request = request.eq("product_id", query.productId);
  if (query.barcode) request = request.eq("barcode", query.barcode);
  if (query.q) {
    const pattern = quoted(contains(query.q));
    const { data: named, error } = await client
      .from("products")
      .select("id")
      .eq("tenant_id", tenantId)
      .ilike("name", contains(query.q))
      .limit(200);
    if (error) throw productError(error);
    const ids = (named ?? []).map((p) => p.id);
    request = request.or(
      [`sku.ilike.${pattern}`, ...(ids.length ? [`product_id.in.(${ids.join(",")})`] : [])].join(
        ",",
      ),
    );
  }
  const { data, error } = await request.limit(200);
  if (error) throw productError(error);
  return ((data ?? []) as unknown as VariantWithProductRow[]).map(toVariantWithProduct);
}

/** NOT_FOUND for a missing, removed or invisible variant. */
export async function getProductVariant(
  client: Client,
  tenantId: string,
  id: string,
): Promise<ProductVariantWithProduct> {
  const { data, error } = await client
    .from("product_variants")
    .select(VARIANT_WITH_PRODUCT)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw productError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Variant not found." });
  return toVariantWithProduct(data as unknown as VariantWithProductRow);
}

// ── Category writes ────────────────────────────────────────────────────────

export async function createProductCategory(
  client: Client,
  tenantId: string,
  input: CreateProductCategoryInput,
): Promise<string> {
  const { data, error } = await client.rpc("create_product_category", {
    p_tenant_id: tenantId,
    p_data: { name: input.name, parent_id: input.parentId ?? null },
  });
  if (error) throw productError(error);
  return data;
}

export async function updateProductCategory(
  client: Client,
  categoryId: string,
  changes: UpdateProductCategoryInput,
): Promise<void> {
  const columns = Object.fromEntries(
    Object.entries({ name: changes.name, sort: changes.sort, parent_id: changes.parentId }).filter(
      ([, v]) => v !== undefined,
    ),
  );
  const { error } = await client.rpc("update_product_category", {
    p_category_id: categoryId,
    p_changes: columns as Json,
  });
  if (error) throw productError(error);
}

/** Its subcategories go too; their products become uncategorised. */
export async function deleteProductCategory(client: Client, categoryId: string): Promise<void> {
  const { error } = await client.rpc("delete_product_category", { p_category_id: categoryId });
  if (error) throw productError(error);
}

// ── Product writes ─────────────────────────────────────────────────────────

/** Undefined keys are left out (PATCH semantics); null is kept (clears). */
const defined = (columns: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(columns).filter(([, v]) => v !== undefined));

function toVariantColumns(input: Partial<ProductVariantInput> & { sort?: number }) {
  return defined({
    attributes: input.attributes,
    sku: input.sku,
    barcode: input.barcode,
    purchase_price: input.purchasePrice,
    selling_price: input.sellingPrice,
    mrp: input.mrp,
    min_stock: input.minStock,
    reorder_qty: input.reorderQty,
    sort: input.sort,
  });
}

function toProductColumns(input: UpdateProductInput) {
  return defined({
    name: input.name,
    brand: input.brand,
    category_id: input.categoryId,
    description: input.description,
    unit: input.unit,
    hsn_code: input.hsnCode,
    tax_rate_id: input.taxRateId,
    price_includes_tax: input.priceIncludesTax,
  });
}

/** Returns the new product's id. */
export async function createProduct(
  client: Client,
  tenantId: string,
  input: CreateProductInput,
): Promise<string> {
  const { variants, ...product } = input;
  const { data, error } = await client.rpc("create_product", {
    p_tenant_id: tenantId,
    p_data: { ...toProductColumns(product), variants: variants.map(toVariantColumns) } as Json,
  });
  if (error) throw productError(error);
  return data;
}

export async function updateProduct(
  client: Client,
  productId: string,
  input: UpdateProductInput,
): Promise<void> {
  const { error } = await client.rpc("update_product", {
    p_product_id: productId,
    p_changes: toProductColumns(input) as Json,
  });
  if (error) throw productError(error);
}

/** Removes the product and its variants from the catalogue. */
export async function deleteProduct(client: Client, productId: string): Promise<void> {
  const { error } = await client.rpc("delete_product", { p_product_id: productId });
  if (error) throw productError(error);
}

// ── Variant writes ─────────────────────────────────────────────────────────

/** Returns the new variant's id. */
export async function createProductVariant(
  client: Client,
  productId: string,
  input: ProductVariantInput,
): Promise<string> {
  const { data, error } = await client.rpc("create_product_variant", {
    p_product_id: productId,
    p_data: toVariantColumns(input) as Json,
  });
  if (error) throw productError(error);
  return data;
}

export async function updateProductVariant(
  client: Client,
  variantId: string,
  input: UpdateProductVariantInput,
): Promise<void> {
  const { error } = await client.rpc("update_product_variant", {
    p_variant_id: variantId,
    p_changes: toVariantColumns(input) as Json,
  });
  if (error) throw productError(error);
}

/** A product keeps at least one variant. */
export async function deleteProductVariant(client: Client, variantId: string): Promise<void> {
  const { error } = await client.rpc("delete_product_variant", { p_variant_id: variantId });
  if (error) throw productError(error);
}
