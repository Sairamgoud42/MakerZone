/**
 * Stock (FR-INV-03, FR-INV-08): balances per item and warehouse, the stock
 * ledger, and opening stock. Reads go through RLS (inventory.stock.view, the
 * caller's branches). Stock only changes through the database's stock_move(),
 * here by way of record_opening_stock.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { variantLabel } from "@/modules/core";
import { listProductVariants } from "@/modules/core/server";
import type { Database } from "@/types/database";

import {
  isLowStock,
  listStockLedgerQuerySchema,
  stockValue,
  type ListStockLedgerQuery,
  type ListStockQuery,
  type OpeningStockInput,
} from "../stock";
import { inventoryError } from "./errors";

type Client = SupabaseClient<Database>;

/** Balances shown at once; search or pick a warehouse to narrow. */
export const STOCK_LIST_LIMIT = 1000;

export interface StockItem {
  variantId: string;
  productId: string;
  productName: string;
  brand: string | null;
  /** GST unit code: PCS, KGS, … */
  unit: string;
  /** "M / Blue"; "" for a product's only variant. */
  variantLabel: string;
  sku: string;
}

export interface StockRow extends StockItem {
  warehouseId: string;
  warehouseName: string;
  warehouseCode: string;
  qtyOnHand: number;
  qtyReserved: number;
  avgCost: number;
  /** On hand at the average cost. */
  value: number;
  minStock: number | null;
  /** At or below the minimum stock. */
  low: boolean;
}

interface VariantEmbed {
  id: string;
  sku: string;
  attributes: Record<string, string>;
  min_stock: number | null;
  products: { id: string; name: string; brand: string | null; unit: string };
}

const item = (v: VariantEmbed): StockItem => ({
  variantId: v.id,
  productId: v.products.id,
  productName: v.products.name,
  brand: v.products.brand,
  unit: v.products.unit,
  variantLabel: variantLabel(v.attributes),
  sku: v.sku,
});

const byItem = (a: StockItem, b: StockItem) =>
  a.productName.localeCompare(b.productName) || a.variantLabel.localeCompare(b.variantLabel);

/** Variants whose product name or SKU matches q, or whose barcode is q. */
async function matchingVariantIds(client: Client, tenantId: string, q: string): Promise<string[]> {
  const [byText, byBarcode] = await Promise.all([
    listProductVariants(client, tenantId, { q }),
    listProductVariants(client, tenantId, { barcode: q }),
  ]);
  return [...new Set([...byText, ...byBarcode].map((v) => v.id))];
}

/** Stock per item and warehouse, by product name (up to STOCK_LIST_LIMIT). */
export async function listStock(
  client: Client,
  tenantId: string,
  query: ListStockQuery = {},
): Promise<StockRow[]> {
  let request = client
    .from("stock_balances")
    .select(
      "variant_id, warehouse_id, qty_on_hand, qty_reserved, avg_cost, " +
        "product_variants!inner(id, sku, attributes, min_stock, products!inner(id, name, brand, unit)), " +
        "warehouses!inner(id, name, code)",
    )
    .eq("tenant_id", tenantId);
  if (query.warehouseId) request = request.eq("warehouse_id", query.warehouseId);
  if (query.q) {
    const ids = await matchingVariantIds(client, tenantId, query.q);
    if (ids.length === 0) return [];
    request = request.in("variant_id", ids);
  }
  const { data, error } = await request.limit(STOCK_LIST_LIMIT);
  if (error) throw inventoryError(error);
  const rows = (data ?? []) as unknown as {
    warehouse_id: string;
    qty_on_hand: number;
    qty_reserved: number;
    avg_cost: number;
    product_variants: VariantEmbed;
    warehouses: { id: string; name: string; code: string };
  }[];
  return rows
    .map((r) => {
      const qtyOnHand = Number(r.qty_on_hand);
      const avgCost = Number(r.avg_cost);
      const minStock =
        r.product_variants.min_stock === null ? null : Number(r.product_variants.min_stock);
      return {
        ...item(r.product_variants),
        warehouseId: r.warehouse_id,
        warehouseName: r.warehouses.name,
        warehouseCode: r.warehouses.code,
        qtyOnHand,
        qtyReserved: Number(r.qty_reserved),
        avgCost,
        value: stockValue(qtyOnHand, avgCost),
        minStock,
        low: isLowStock(qtyOnHand, minStock),
      };
    })
    .filter((r) => !query.low || r.low)
    .sort((a, b) => byItem(a, b) || a.warehouseName.localeCompare(b.warehouseName));
}

/**
 * Every live variant, for picking items to count (opening stock), by product
 * name; and, per warehouse, the variants already counted there.
 */
export async function listStockItems(
  client: Client,
  tenantId: string,
): Promise<{
  items: (StockItem & { purchasePrice: number | null; barcode: string | null })[];
  counted: Record<string, string[]>;
}> {
  const [variants, balances] = await Promise.all([
    client
      .from("product_variants")
      .select(
        "id, sku, barcode, attributes, min_stock, purchase_price, products!inner(id, name, brand, unit)",
      )
      .eq("tenant_id", tenantId)
      .limit(5000),
    client
      .from("stock_balances")
      .select("variant_id, warehouse_id")
      .eq("tenant_id", tenantId)
      .limit(50000),
  ]);
  if (variants.error) throw inventoryError(variants.error);
  if (balances.error) throw inventoryError(balances.error);
  const counted: Record<string, string[]> = {};
  for (const b of balances.data ?? []) (counted[b.warehouse_id] ??= []).push(b.variant_id);
  const items = (
    (variants.data ?? []) as unknown as (VariantEmbed & {
      barcode: string | null;
      purchase_price: number | null;
    })[]
  )
    .map((v) => ({
      ...item(v),
      barcode: v.barcode,
      purchasePrice: v.purchase_price === null ? null : Number(v.purchase_price),
    }))
    .sort(byItem);
  return { items, counted };
}

// ── The ledger ─────────────────────────────────────────────────────────────

export interface LedgerEntry {
  id: string;
  /** The ledger position: later movements have higher numbers. */
  seq: number;
  occurredAt: string;
  txnType: string;
  qtyIn: number;
  qtyOut: number;
  /** In: what each cost. Out: the average cost at the time. */
  unitCost: number;
  /** On hand at the warehouse after this movement. */
  balanceAfter: number;
  sourceType: string | null;
  sourceId: string | null;
  note: string | null;
  variantId: string;
  /** null when the product was removed since. */
  item: StockItem | null;
  warehouseId: string;
  /** null when the warehouse was removed since. */
  warehouseName: string | null;
}

export interface LedgerPage {
  data: LedgerEntry[];
  /** Pass as `before` for the next (older) page; null on the last one. */
  nextBefore: number | null;
}

/** Movements, newest first, a page at a time. */
export async function listStockLedger(
  client: Client,
  tenantId: string,
  input: ListStockLedgerQuery = {},
): Promise<LedgerPage> {
  const query = listStockLedgerQuerySchema.parse(input);
  let request = client
    .from("inventory_transactions")
    .select(
      "id, seq, occurred_at, txn_type, qty_in, qty_out, unit_cost, balance_after, source_type, source_id, " +
        "note, variant_id, warehouse_id, " +
        "product_variants(id, sku, attributes, min_stock, products(id, name, brand, unit)), warehouses(name)",
    )
    .eq("tenant_id", tenantId);
  if (query.warehouseId) request = request.eq("warehouse_id", query.warehouseId);
  if (query.variantId) request = request.eq("variant_id", query.variantId);
  if (query.before) request = request.lt("seq", query.before);
  const { data, error } = await request.order("seq", { ascending: false }).limit(query.limit + 1);
  if (error) throw inventoryError(error);
  const rows = (data ?? []) as unknown as {
    id: string;
    seq: number;
    occurred_at: string;
    txn_type: string;
    qty_in: number;
    qty_out: number;
    unit_cost: number;
    balance_after: number;
    source_type: string | null;
    source_id: string | null;
    note: string | null;
    variant_id: string;
    warehouse_id: string;
    product_variants:
      (Omit<VariantEmbed, "products"> & { products: VariantEmbed["products"] | null }) | null;
    warehouses: { name: string } | null;
  }[];
  const page = rows.slice(0, query.limit).map((r): LedgerEntry => {
    const variant = r.product_variants;
    return {
      id: r.id,
      seq: Number(r.seq),
      occurredAt: r.occurred_at,
      txnType: r.txn_type,
      qtyIn: Number(r.qty_in),
      qtyOut: Number(r.qty_out),
      unitCost: Number(r.unit_cost),
      balanceAfter: Number(r.balance_after),
      sourceType: r.source_type,
      sourceId: r.source_id,
      note: r.note,
      variantId: r.variant_id,
      item: variant?.products ? item(variant as VariantEmbed) : null,
      warehouseId: r.warehouse_id,
      warehouseName: r.warehouses?.name ?? null,
    };
  });
  return {
    data: page,
    nextBefore: rows.length > query.limit ? (page.at(-1)?.seq ?? null) : null,
  };
}

// ── Opening stock ──────────────────────────────────────────────────────────

export interface OpeningStockResult {
  /** Groups the entry's ledger lines (source opening_stock). */
  id: string;
  lines: number;
}

export async function recordOpeningStock(
  client: Client,
  tenantId: string,
  input: OpeningStockInput,
): Promise<OpeningStockResult> {
  const { data, error } = await client.rpc("record_opening_stock", {
    p_tenant_id: tenantId,
    p_data: {
      warehouse_id: input.warehouseId,
      ...(input.note !== undefined ? { note: input.note } : {}),
      lines: input.lines.map((line) => ({
        variant_id: line.variantId,
        quantity: line.quantity,
        ...(line.unitCost !== undefined ? { unit_cost: line.unitCost } : {}),
      })),
    },
  });
  if (error) throw inventoryError(error);
  const result = data as { id: string; lines: number };
  return { id: result.id, lines: result.lines };
}
