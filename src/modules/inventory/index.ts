/**
 * Public API of the inventory module: warehouses and the stock ledger
 * (Task 13.2). Later tasks add goods receipts, transfers, adjustments and the
 * rest of Phase 13.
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
