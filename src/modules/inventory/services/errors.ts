/**
 * Database errors of the warehouse, stock, supplier, purchase order and goods
 * receipt functions, as AppErrors (migrations 20270123090000, 20270125090000,
 * 20270126090000, 20270127090000). A 22023 message starts with the field it is
 * about ("lines.2.quantity: enter a quantity above 0"); the issue goes there.
 */
import "server-only";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";

const issue = (path: string, message: string) => ({ path, message });

export const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

const FIELD_NAMES: Record<string, string> = {
  branch: "branchId",
  warehouse: "warehouseId",
  is_default: "isDefault",
  variant_id: "variantId",
  unit_cost: "unitCost",
  "unit cost": "unitCost",
  contact_person: "contactPerson",
  phone_e164: "phone",
  state_code: "stateCode",
  payment_terms_days: "paymentTermsDays",
  is_active: "isActive",
  supplier: "supplierId",
  order_date: "orderDate",
  expected_date: "expectedDate",
  tax_rate_id: "taxRateId",
  purchase_order: "purchaseOrderId",
  received_date: "receivedDate",
  supplier_ref: "supplierRef",
};

/** "lines.2.variant_id: choose a product" → { path: "lines.2.variantId", message: "Choose a product." } */
export function splitFieldMessage(message: string): { path: string | null; message: string } {
  const match = /^([a-z][a-z0-9_ ]*|lines\.\d+\.[a-z_]+): (.+)$/.exec(message);
  if (!match) return { path: null, message: sentence(message) };
  const path = match[1]
    .split(".")
    .map((part) => FIELD_NAMES[part] ?? part)
    .join(".");
  return { path, message: sentence(match[2]) };
}

const ERRORS: DatabaseErrorOptions = {
  fields: {
    warehouses_name_length: issue("name", "Enter a name."),
    warehouses_name_key: issue("name", "This branch already has a warehouse with this name."),
    warehouses_code_format: issue("code", "Use up to 12 letters, digits or dashes."),
    warehouses_code_key: issue("code", "Another warehouse already uses this code."),
    suppliers_name_key: issue("name", "Another supplier already has this name."),
    suppliers_code_key: issue("code", "Another supplier already uses this code."),
    suppliers_gstin_key: issue("gstin", "Another supplier has this GSTIN."),
    goods_receipts_number_key: issue(
      "receivedDate",
      "This goods receipt number is already used. Check the next number in the numbering settings.",
    ),
    purchase_orders_number_key: issue(
      "orderDate",
      "This purchase order number is already used. Check the next number in the numbering settings.",
    ),
  },
  codes: {
    "22023": (e) => {
      const { path, message } = splitFieldMessage(e.message);
      return new AppError("VALIDATION_FAILED", {
        message,
        ...(path ? { details: { issues: [issue(path, message)] } } : {}),
        cause: e,
      });
    },
    "42501": (e) => {
      if (/module/.test(e.message)) return new AppError("MODULE_DISABLED", { cause: e });
      return new AppError("FORBIDDEN", {
        message: /all branches/.test(e.message)
          ? "You can only do this for the branches you work in."
          : undefined,
        cause: e,
      });
    },
    P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message), cause: e }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
    MZ043: (e) => {
      const onHand = Number(/"on_hand"\s*:\s*(-?[\d.]+)/.exec(e.details ?? "")?.[1]);
      return new AppError("CONFLICT", {
        message: sentence(e.message),
        details: Number.isFinite(onHand) ? { onHand } : undefined,
        cause: e,
      });
    },
    MZ044: (e) => new AppError("CONFLICT", { message: sentence(e.message), cause: e }),
    // A purchase order (or its supplier) in a state that doesn't allow it, or
    // receiving against one that isn't approved.
    MZ045: (e) => new AppError("CONFLICT", { message: sentence(e.message), cause: e }),
  },
};

export const inventoryError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);
