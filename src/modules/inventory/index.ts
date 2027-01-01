/**
 * Public API of the inventory module: warehouses and the stock ledger
 * (Task 13.2), suppliers (Task 13.4). Later tasks add purchase orders, goods
 * receipts, transfers, adjustments and the rest of Phase 13.
 *
 * This entry is client-safe (schemas, types, helpers). Server code imports the
 * services from "@/modules/inventory/server".
 *
 * Other modules, routes and components import from "@/modules/inventory" only,
 * never from files inside this folder (enforced by eslint-plugin-boundaries).
 */
export {
  OPENING_STOCK_MAX_LINES,
  STOCK_LEDGER_PAGE_SIZE,
  TXN_TYPES,
  TXN_TYPE_LABELS,
  createWarehouseSchema,
  inventorySettingsSchema,
  isLowStock,
  listStockLedgerQuerySchema,
  listStockQuerySchema,
  openingStockSchema,
  stockValue,
  txnTypeLabel,
  updateWarehouseSchema,
  type CreateWarehouseInput,
  type InventorySettingsInput,
  type ListStockLedgerQuery,
  type ListStockQuery,
  type OpeningStockInput,
  type TxnType,
  type UpdateWarehouseInput,
} from "./stock";
export {
  SUPPLIER_PAGE_SIZE,
  createSupplierSchema,
  listSuppliersQuerySchema,
  paymentTermsLabel,
  updateSupplierSchema,
  type CreateSupplierInput,
  type ListSuppliersQuery,
  type UpdateSupplierInput,
} from "./suppliers";
export {
  OPEN_PURCHASE_ORDER_STATUSES,
  PURCHASE_ORDER_MAX_LINES,
  PURCHASE_ORDER_PAGE_SIZE,
  PURCHASE_ORDER_STATUSES,
  PURCHASE_ORDER_STATUS_LABELS,
  cancelPurchaseOrderSchema,
  createPurchaseOrderSchema,
  estimatePurchaseOrder,
  listPurchaseOrdersQuerySchema,
  supplyFor,
  updatePurchaseOrderSchema,
  type CancelPurchaseOrderInput,
  type CreatePurchaseOrderInput,
  type EstimateLine,
  type ListPurchaseOrdersQuery,
  type PurchaseOrderEstimate,
  type PurchaseOrderLineInput,
  type PurchaseOrderStatus,
  type Supply,
  type UpdatePurchaseOrderInput,
} from "./purchase-orders";
export {
  GOODS_RECEIPT_MAX_LINES,
  GOODS_RECEIPT_PAGE_SIZE,
  createGoodsReceiptSchema,
  listGoodsReceiptsQuerySchema,
  remainingQuantity,
  type CreateGoodsReceiptInput,
  type GoodsReceiptLineInput,
  type ListGoodsReceiptsQuery,
} from "./goods-receipts";
