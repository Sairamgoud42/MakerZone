/**
 * Goods receipts (FR-INV-04): goods that arrived at a warehouse from a
 * supplier, against an approved purchase order or directly. Reads go through
 * RLS (inventory.stock.view, the caller's branches). A receipt is posted once
 * through create_goods_receipt, which checks inventory.stock.create at the
 * warehouse's branch and the Inventory module, moves the stock (one grn
 * movement per line), updates the order and audits. It never changes.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import { variantLabel } from "@/modules/core";
import type { Database, Json } from "@/types/database";

import type {
  CreateGoodsReceiptInput,
  GoodsReceiptLineInput,
  ListGoodsReceiptsQuery,
} from "../goods-receipts";
import { inventoryError } from "./errors";

type Client = SupabaseClient<Database>;

export interface GoodsReceiptSummary {
  id: string;
  grnNumber: string;
  receivedDate: string;
  branchId: string;
  branchName: string | null;
  warehouseId: string;
  warehouseName: string | null;
  supplierId: string;
  /** null when the supplier was removed since. */
  supplierName: string | null;
  purchaseOrderId: string | null;
  poNumber: string | null;
  supplierRef: string | null;
  subtotal: number;
}

export interface GoodsReceiptLine {
  id: string;
  variantId: string;
  /** "Shampoo · 500 ml"; "Removed item" when the product is gone. */
  label: string;
  sku: string | null;
  unit: string | null;
  quantity: number;
  unitCost: number;
  amount: number;
}

export interface GoodsReceipt extends GoodsReceiptSummary {
  financialYear: string;
  notes: string | null;
  createdAt: string;
  lines: GoodsReceiptLine[];
}

export interface GoodsReceiptPage {
  items: GoodsReceiptSummary[];
  total: number;
  page: number;
  pageSize: number;
}

const SUMMARY_COLUMNS =
  "id, grn_number, received_date, branch_id, warehouse_id, supplier_id, purchase_order_id, supplier_ref, subtotal, tenant_branches(name), warehouses(name), suppliers(name), purchase_orders(po_number)";
const COLUMNS = `${SUMMARY_COLUMNS}, financial_year, notes, created_at`;
const LINE_COLUMNS =
  "id, variant_id, sort, quantity, unit_cost, amount, product_variants(sku, attributes, products(name, unit))";

interface SummaryRow {
  id: string;
  grn_number: string;
  received_date: string;
  branch_id: string;
  warehouse_id: string;
  supplier_id: string;
  purchase_order_id: string | null;
  supplier_ref: string | null;
  subtotal: number;
  tenant_branches: { name: string } | null;
  warehouses: { name: string } | null;
  suppliers: { name: string } | null;
  purchase_orders: { po_number: string } | null;
}

interface ReceiptRow extends SummaryRow {
  financial_year: string;
  notes: string | null;
  created_at: string;
}

interface LineRow {
  id: string;
  variant_id: string;
  quantity: number;
  unit_cost: number;
  amount: number;
  product_variants: {
    sku: string;
    attributes: Record<string, string>;
    products: { name: string; unit: string } | null;
  } | null;
}

const toSummary = (r: SummaryRow): GoodsReceiptSummary => ({
  id: r.id,
  grnNumber: r.grn_number,
  receivedDate: r.received_date,
  branchId: r.branch_id,
  branchName: r.tenant_branches?.name ?? null,
  warehouseId: r.warehouse_id,
  warehouseName: r.warehouses?.name ?? null,
  supplierId: r.supplier_id,
  supplierName: r.suppliers?.name ?? null,
  purchaseOrderId: r.purchase_order_id,
  poNumber: r.purchase_orders?.po_number ?? null,
  supplierRef: r.supplier_ref,
  subtotal: Number(r.subtotal),
});

const toLine = (r: LineRow): GoodsReceiptLine => {
  const variant = r.product_variants;
  const name = variant?.products?.name;
  const options = variant ? variantLabel(variant.attributes ?? {}) : "";
  return {
    id: r.id,
    variantId: r.variant_id,
    label: name ? (options ? `${name} · ${options}` : name) : "Removed item",
    sku: variant?.sku ?? null,
    unit: variant?.products?.unit ?? null,
    quantity: Number(r.quantity),
    unitCost: Number(r.unit_cost),
    amount: Number(r.amount),
  };
};

/** A value for a PostgREST or() filter, quoted so commas and brackets are kept. */
const quoted = (value: string) => `"${value.replace(/["\\]/g, (c) => `\\${c}`)}"`;
/** "%text%" for ilike, with the wildcards in the text escaped. */
const contains = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Newest first; q matches part of the number or the supplier's reference. */
export async function listGoodsReceipts(
  client: Client,
  tenantId: string,
  query: ListGoodsReceiptsQuery,
): Promise<GoodsReceiptPage> {
  const from = (query.page - 1) * query.pageSize;
  let request = client
    .from("goods_receipts")
    .select(SUMMARY_COLUMNS, { count: "exact" })
    .eq("tenant_id", tenantId);
  if (query.purchaseOrderId) request = request.eq("purchase_order_id", query.purchaseOrderId);
  if (query.supplierId) request = request.eq("supplier_id", query.supplierId);
  if (query.warehouseId) request = request.eq("warehouse_id", query.warehouseId);
  if (query.q) {
    const pattern = quoted(contains(query.q));
    request = request.or(`grn_number.ilike.${pattern},supplier_ref.ilike.${pattern}`);
  }
  const { data, error, count } = await request
    .order("received_date", { ascending: false })
    .order("created_at", { ascending: false })
    .order("id")
    .range(from, from + query.pageSize - 1);
  if (error) throw inventoryError(error);
  return {
    items: ((data ?? []) as unknown as SummaryRow[]).map(toSummary),
    total: count ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** With its lines. NOT_FOUND for a missing or invisible receipt. */
export async function getGoodsReceipt(
  client: Client,
  tenantId: string,
  id: string,
): Promise<GoodsReceipt> {
  const [receipt, lines] = await Promise.all([
    client
      .from("goods_receipts")
      .select(COLUMNS)
      .eq("tenant_id", tenantId)
      .eq("id", id)
      .maybeSingle(),
    client
      .from("goods_receipt_items")
      .select(LINE_COLUMNS)
      .eq("tenant_id", tenantId)
      .eq("goods_receipt_id", id)
      .order("sort"),
  ]);
  if (receipt.error) throw inventoryError(receipt.error);
  if (lines.error) throw inventoryError(lines.error);
  if (!receipt.data) throw new AppError("NOT_FOUND", { message: "Goods receipt not found." });
  const r = receipt.data as unknown as ReceiptRow;
  return {
    ...toSummary(r),
    financialYear: r.financial_year,
    notes: r.notes,
    createdAt: r.created_at,
    lines: ((lines.data ?? []) as unknown as LineRow[]).map(toLine),
  };
}

const lineFields = (line: GoodsReceiptLineInput): Record<string, Json> => ({
  variant_id: line.variantId,
  quantity: line.quantity,
  ...(line.unitCost !== undefined ? { unit_cost: line.unitCost } : {}),
});

/** Posts the receipt: the stock moves in, the order (if any) is updated. */
export async function createGoodsReceipt(
  client: Client,
  tenantId: string,
  input: CreateGoodsReceiptInput,
): Promise<{ id: string; grnNumber: string }> {
  const map: [string, unknown][] = [
    ["purchase_order_id", input.purchaseOrderId],
    ["supplier_id", input.supplierId],
    ["warehouse_id", input.warehouseId],
    ["received_date", input.receivedDate],
    ["supplier_ref", input.supplierRef],
    ["notes", input.notes],
    ["lines", input.lines.map(lineFields)],
  ];
  const { data, error } = await client.rpc("create_goods_receipt", {
    p_tenant_id: tenantId,
    p_data: Object.fromEntries(map.filter(([, v]) => v !== undefined)) as Record<string, Json>,
  });
  if (error) throw inventoryError(error);
  const result = data as { id: string; grn_number: string };
  return { id: result.id, grnNumber: result.grn_number };
}
