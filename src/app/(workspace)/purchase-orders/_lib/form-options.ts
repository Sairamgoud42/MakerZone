import "server-only";

import { todayIn } from "@/modules/appointments";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import { getBusinessCurrency, listTaxRates } from "@/modules/core/server";
import {
  branchStateCodes,
  listOrderableItems,
  listSupplierOptions,
  listWarehouses,
} from "@/modules/inventory/server";
import type { RequestContext } from "@/modules/tenants/server";

import { currencySymbol } from "../../services/_lib/page-data";
import { canAtBranch } from "../../stock/_lib/access";
import type { OrderFormOptions } from "../purchase-order-form";

/**
 * What the order form offers them: active suppliers (and `supplierId`), the
 * warehouses of the branches where they may `permission`, every item and the
 * active GST rates. Also the business's today.
 */
export async function orderFormOptions(
  ctx: RequestContext,
  permission: string,
  supplierId?: string,
): Promise<OrderFormOptions & { today: string }> {
  const [suppliers, warehouses, items, taxRates, branchStates, currency, timeZone] =
    await Promise.all([
      listSupplierOptions(ctx.client, ctx.tenant.id, supplierId),
      listWarehouses(ctx.client, ctx.tenant.id),
      listOrderableItems(ctx.client, ctx.tenant.id),
      listTaxRates(ctx.client, ctx.tenant.id),
      branchStateCodes(ctx.client, ctx.tenant.id),
      getBusinessCurrency(ctx.client, ctx.tenant.id),
      getBusinessTimeZone(ctx.client, ctx.tenant.id),
    ]);
  const mine = warehouses.filter((w) => canAtBranch(ctx, permission, w.branchId));
  const severalBranches = new Set(mine.map((w) => w.branchId)).size > 1;
  return {
    suppliers: suppliers.map((s) => ({
      id: s.id,
      label: [s.name, s.gstin ? `GSTIN ${s.gstin}` : "No GSTIN", s.isActive ? null : "Inactive"]
        .filter(Boolean)
        .join(" · "),
      gstin: s.gstin,
      stateCode: s.stateCode,
    })),
    warehouses: mine.map((w) => ({
      id: w.id,
      branchId: w.branchId,
      label: severalBranches && w.branchName ? `${w.branchName} › ${w.name}` : w.name,
    })),
    branchStates,
    items: items.map((i) => ({
      variantId: i.variantId,
      label: i.variantLabel ? `${i.productName} · ${i.variantLabel}` : i.productName,
      detail: [i.sku, i.brand, i.unit].filter(Boolean).join(" · "),
      barcode: i.barcode,
      unit: i.unit,
      purchasePrice: i.purchasePrice,
      taxRateId: i.taxRateId,
    })),
    taxRates: taxRates.map((r) => ({ id: r.id, name: r.name, rate: r.rate, cessRate: r.cessRate })),
    currency,
    currencySymbol: currencySymbol(currency),
    today: todayIn(timeZone),
  };
}
