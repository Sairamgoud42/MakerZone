/** Server-only API of the inventory module. Client code imports "@/modules/inventory". */
import "server-only";

export {
  STOCK_LIST_LIMIT,
  listStock,
  listStockItems,
  listStockLedger,
  recordOpeningStock,
  type LedgerEntry,
  type LedgerPage,
  type OpeningStockResult,
  type StockItem,
  type StockRow,
} from "./services/stock";
export {
  createSupplier,
  deleteSupplier,
  getSupplier,
  listSuppliers,
  updateSupplier,
  type Supplier,
  type SupplierPage,
} from "./services/suppliers";
export {
  createWarehouse,
  deleteWarehouse,
  getInventorySettings,
  getWarehouse,
  listWarehouses,
  updateInventorySettings,
  updateWarehouse,
  type InventorySettings,
  type Warehouse,
} from "./services/warehouses";
export {
  approvePurchaseOrder,
  branchStateCodes,
  cancelPurchaseOrder,
  createPurchaseOrder,
  getPurchaseOrder,
  listOrderableItems,
  listPurchaseOrders,
  listSupplierOptions,
  updatePurchaseOrder,
  type OrderableItem,
  type PurchaseOrder,
  type PurchaseOrderLine,
  type PurchaseOrderPage,
  type PurchaseOrderSummary,
  type SupplierOption,
} from "./services/purchase-orders";
export {
  createGoodsReceipt,
  getGoodsReceipt,
  listGoodsReceipts,
  type GoodsReceipt,
  type GoodsReceiptLine,
  type GoodsReceiptPage,
  type GoodsReceiptSummary,
} from "./services/goods-receipts";
