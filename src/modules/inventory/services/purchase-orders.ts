/**
 * Purchase orders (FR-INV-05): what the business orders from a supplier, into
 * a warehouse. Reads go through RLS (inventory.purchase_order.view, the
 * caller's branches). Writes go through create_purchase_order /
 * update_purchase_order / approve_purchase_order / cancel_purchase_order, which
 * check the permission at the order's branch and the Inventory module, work
 * out the GST and totals, number the order and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import { variantLabel } from "@/modules/core";
import type { Database, Json } from "@/types/database";

import {
  OPEN_PURCHASE_ORDER_STATUSES,
  type CreatePurchaseOrderInput,
  type ListPurchaseOrdersQuery,
  type PurchaseOrderLineInput,
  type PurchaseOrderStatus,
  type Supply,
  type UpdatePurchaseOrderInput,
} from "../purchase-orders";
import { inventoryError } from "./errors";

type Client = SupabaseClient<Database>;

export interface PurchaseOrderSummary {
  id: string;
  poNumber: string;
  status: PurchaseOrderStatus;
  orderDate: string;
  expectedDate: string | null;
  branchId: string;
  branchName: string | null;
  warehouseId: string;
  warehouseName: string | null;
  supplierId: string;
  /** null when the supplier was removed (after the order was closed). */
  supplierName: string | null;
  total: number;
}

export interface PurchaseOrderLine {
  id: string;
  variantId: string;
  /** "Shampoo · 500 ml"; "Removed item" when the product is gone. */
  label: string;
  sku: string | null;
  unit: string | null;
  quantity: number;
  qtyReceived: number;
  unitCost: number;
  taxRateId: string | null;
  taxRateName: string | null;
  /** % charged (0 when the supplier has no GSTIN). */
  taxRate: number;
  cessRate: number;
  amount: number;
  taxAmount: number;
  total: number;
}

export interface PurchaseOrder extends PurchaseOrderSummary {
  financialYear: string;
  supplierCode: string | null;
  supplierGstin: string | null;
  supply: Supply;
  subtotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  cessTotal: number;
  taxTotal: number;
  notes: string | null;
  approvedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
  lines: PurchaseOrderLine[];
}

export interface PurchaseOrderPage {
  items: PurchaseOrderSummary[];
  total: number;
  page: number;
  pageSize: number;
}

const SUMMARY_COLUMNS =
  "id, po_number, status, order_date, expected_date, branch_id, warehouse_id, supplier_id, total, tenant_branches(name), warehouses(name), suppliers(name, code, gstin)";
const COLUMNS = `${SUMMARY_COLUMNS}, financial_year, supply, subtotal, cgst_total, sgst_total, igst_total, cess_total, tax_total, notes, approved_at, cancelled_at, cancel_reason, created_at, updated_at`;
const LINE_COLUMNS =
  "id, variant_id, sort, quantity, qty_received, unit_cost, tax_rate_id, tax_rate, cess_rate, amount, tax_amount, total, product_variants(sku, attributes, products(name, unit)), tax_rates(name)";

interface SummaryRow {
  id: string;
  po_number: string;
  status: string;
  order_date: string;
  expected_date: string | null;
  branch_id: string;
  warehouse_id: string;
  supplier_id: string;
  total: number;
  tenant_branches: { name: string } | null;
  warehouses: { name: string } | null;
  suppliers: { name: string; code: string; gstin: string | null } | null;
}

interface OrderRow extends SummaryRow {
  financial_year: string;
  supply: string | null;
  subtotal: number;
  cgst_total: number;
  sgst_total: number;
  igst_total: number;
  cess_total: number;
  tax_total: number;
  notes: string | null;
  approved_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
}

interface LineRow {
  id: string;
  variant_id: string;
  quantity: number;
  qty_received: number;
  unit_cost: number;
  tax_rate_id: string | null;
  tax_rate: number;
  cess_rate: number;
  amount: number;
  tax_amount: number;
  total: number;
  product_variants: {
    sku: string;
    attributes: Record<string, string>;
    products: { name: string; unit: string } | null;
  } | null;
  tax_rates: { name: string } | null;
}

const toSummary = (r: SummaryRow): PurchaseOrderSummary => ({
  id: r.id,
  poNumber: r.po_number,
  status: r.status as PurchaseOrderStatus,
  orderDate: r.order_date,
  expectedDate: r.expected_date,
  branchId: r.branch_id,
  branchName: r.tenant_branches?.name ?? null,
  warehouseId: r.warehouse_id,
  warehouseName: r.warehouses?.name ?? null,
  supplierId: r.supplier_id,
  supplierName: r.suppliers?.name ?? null,
  total: Number(r.total),
});

const toLine = (r: LineRow): PurchaseOrderLine => {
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
    qtyReceived: Number(r.qty_received),
    unitCost: Number(r.unit_cost),
    taxRateId: r.tax_rate_id,
    taxRateName: r.tax_rates?.name ?? null,
    taxRate: Number(r.tax_rate),
    cessRate: Number(r.cess_rate),
    amount: Number(r.amount),
    taxAmount: Number(r.tax_amount),
    total: Number(r.total),
  };
};

/** Newest first; q matches part of the number. */
export async function listPurchaseOrders(
  client: Client,
  tenantId: string,
  query: ListPurchaseOrdersQuery,
): Promise<PurchaseOrderPage> {
  const from = (query.page - 1) * query.pageSize;
  let request = client
    .from("purchase_orders")
    .select(SUMMARY_COLUMNS, { count: "exact" })
    .eq("tenant_id", tenantId);
  if (query.status === "open") request = request.in("status", [...OPEN_PURCHASE_ORDER_STATUSES]);
  else if (query.status !== "all") request = request.eq("status", query.status);
  if (query.supplierId) request = request.eq("supplier_id", query.supplierId);
  if (query.warehouseId) request = request.eq("warehouse_id", query.warehouseId);
  if (query.q) {
    request = request.ilike("po_number", `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  }
  const { data, error, count } = await request
    .order("order_date", { ascending: false })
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

/** With its lines. NOT_FOUND for a missing or invisible order. */
export async function getPurchaseOrder(
  client: Client,
  tenantId: string,
  id: string,
): Promise<PurchaseOrder> {
  const [order, lines] = await Promise.all([
    client
      .from("purchase_orders")
      .select(COLUMNS)
      .eq("tenant_id", tenantId)
      .eq("id", id)
      .maybeSingle(),
    client
      .from("purchase_order_items")
      .select(LINE_COLUMNS)
      .eq("tenant_id", tenantId)
      .eq("purchase_order_id", id)
      .order("sort"),
  ]);
  if (order.error) throw inventoryError(order.error);
  if (lines.error) throw inventoryError(lines.error);
  if (!order.data) throw new AppError("NOT_FOUND", { message: "Purchase order not found." });
  const r = order.data as unknown as OrderRow;
  return {
    ...toSummary(r),
    financialYear: r.financial_year,
    supplierCode: r.suppliers?.code ?? null,
    supplierGstin: r.suppliers?.gstin ?? null,
    supply: (r.supply ?? null) as Supply,
    subtotal: Number(r.subtotal),
    cgstTotal: Number(r.cgst_total),
    sgstTotal: Number(r.sgst_total),
    igstTotal: Number(r.igst_total),
    cessTotal: Number(r.cess_total),
    taxTotal: Number(r.tax_total),
    notes: r.notes,
    approvedAt: r.approved_at,
    cancelledAt: r.cancelled_at,
    cancelReason: r.cancel_reason,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lines: ((lines.data ?? []) as unknown as LineRow[]).map(toLine),
  };
}

const lineFields = (line: PurchaseOrderLineInput): Record<string, Json> => ({
  variant_id: line.variantId,
  quantity: line.quantity,
  ...(line.unitCost !== undefined ? { unit_cost: line.unitCost } : {}),
  ...(line.taxRateId !== undefined ? { tax_rate_id: line.taxRateId } : {}),
});

/** The keys given, as the database names them (undefined: unchanged). */
function orderFields(
  input: CreatePurchaseOrderInput | UpdatePurchaseOrderInput,
): Record<string, Json> {
  const map: [string, unknown][] = [
    ["supplier_id", input.supplierId],
    ["warehouse_id", input.warehouseId],
    ["order_date", input.orderDate],
    ["expected_date", input.expectedDate],
    ["notes", input.notes],
    ["lines", input.lines?.map(lineFields)],
  ];
  return Object.fromEntries(map.filter(([, v]) => v !== undefined)) as Record<string, Json>;
}

/** A draft with the branch's next number. */
export async function createPurchaseOrder(
  client: Client,
  tenantId: string,
  input: CreatePurchaseOrderInput,
): Promise<{ id: string; poNumber: string }> {
  const { data, error } = await client.rpc("create_purchase_order", {
    p_tenant_id: tenantId,
    p_data: orderFields(input),
  });
  if (error) throw inventoryError(error);
  const result = data as { id: string; po_number: string };
  return { id: result.id, poNumber: result.po_number };
}

/** A draft's fields; lines (when given) replace them all. */
export async function updatePurchaseOrder(
  client: Client,
  id: string,
  input: UpdatePurchaseOrderInput,
): Promise<void> {
  const { error } = await client.rpc("update_purchase_order", {
    p_order_id: id,
    p_changes: orderFields(input),
  });
  if (error) throw inventoryError(error);
}

/** Draft → approved: it can be sent and received against. */
export async function approvePurchaseOrder(client: Client, id: string): Promise<void> {
  const { error } = await client.rpc("approve_purchase_order", { p_order_id: id });
  if (error) throw inventoryError(error);
}

/** A draft or approved order with nothing received yet. */
export async function cancelPurchaseOrder(
  client: Client,
  id: string,
  reason?: string,
): Promise<void> {
  const { error } = await client.rpc("cancel_purchase_order", {
    p_order_id: id,
    ...(reason ? { p_reason: reason } : {}),
  });
  if (error) throw inventoryError(error);
}

// ── What the order form offers ─────────────────────────────────────────────

export interface OrderableItem {
  variantId: string;
  productName: string;
  variantLabel: string;
  sku: string;
  barcode: string | null;
  brand: string | null;
  unit: string;
  purchasePrice: number | null;
  /** The product's GST rate; null: none set. */
  taxRateId: string | null;
}

export interface SupplierOption {
  id: string;
  code: string;
  name: string;
  gstin: string | null;
  stateCode: string | null;
  isActive: boolean;
}

const PAGE = 1000;
const MAX_ITEMS = 10_000;

/** Every live variant, by product name (paged past PostgREST's 1000 rows). */
export async function listOrderableItems(
  client: Client,
  tenantId: string,
): Promise<OrderableItem[]> {
  const rows: OrderableItem[] = [];
  for (let from = 0; from < MAX_ITEMS; from += PAGE) {
    const { data, error } = await client
      .from("product_variants")
      .select(
        "id, sku, barcode, attributes, purchase_price, products!inner(name, brand, unit, tax_rate_id)",
      )
      .eq("tenant_id", tenantId)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw inventoryError(error);
    const page = (data ?? []) as unknown as {
      id: string;
      sku: string;
      barcode: string | null;
      attributes: Record<string, string>;
      purchase_price: number | null;
      products: { name: string; brand: string | null; unit: string; tax_rate_id: string | null };
    }[];
    for (const v of page) {
      rows.push({
        variantId: v.id,
        productName: v.products.name,
        variantLabel: variantLabel(v.attributes ?? {}),
        sku: v.sku,
        barcode: v.barcode,
        brand: v.products.brand,
        unit: v.products.unit,
        purchasePrice: v.purchase_price === null ? null : Number(v.purchase_price),
        taxRateId: v.products.tax_rate_id,
      });
    }
    if (page.length < PAGE) break;
  }
  return rows.sort(
    (a, b) =>
      a.productName.localeCompare(b.productName) ||
      a.variantLabel.localeCompare(b.variantLabel) ||
      a.sku.localeCompare(b.sku),
  );
}

/** Suppliers to order from, by name (active ones, and `include` however it is). */
export async function listSupplierOptions(
  client: Client,
  tenantId: string,
  include?: string,
): Promise<SupplierOption[]> {
  const { data, error } = await client
    .from("suppliers")
    .select("id, code, name, gstin, state_code, is_active")
    .eq("tenant_id", tenantId)
    .or(include ? `is_active.eq.true,id.eq.${include}` : "is_active.eq.true")
    .order("name")
    .limit(PAGE);
  if (error) throw inventoryError(error);
  return (data ?? []).map((s) => ({
    id: s.id,
    code: s.code,
    name: s.name,
    gstin: s.gstin,
    stateCode: s.state_code,
    isActive: s.is_active,
  }));
}

/** Branch id → its GST state code, for the GST estimate. */
export async function branchStateCodes(
  client: Client,
  tenantId: string,
): Promise<Record<string, string | null>> {
  const { data, error } = await client
    .from("tenant_branches")
    .select("id, state_code")
    .eq("tenant_id", tenantId)
    .limit(PAGE);
  if (error) throw inventoryError(error);
  return Object.fromEntries((data ?? []).map((b) => [b.id, b.state_code]));
}
