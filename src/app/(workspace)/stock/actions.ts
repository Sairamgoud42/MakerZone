"use server";

// Stock from the workspace pages (FR-INV-03). Same guards and services as
// /api/v1/opening-stock; the database function checks the permission for the
// warehouse's branch again, moves the stock and audits.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { runAction, type ActionResult } from "@/lib/http";
import { openingStockSchema } from "@/modules/inventory";
import { getWarehouse, recordOpeningStock } from "@/modules/inventory/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

export async function recordOpeningStockAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("stock.opening", async () => {
    const ctx = await getActionContext();
    const input = openingStockSchema.parse(values);
    requireAccess(ctx, { module: "inventory", permission: "inventory.stock.create" });
    const warehouse = await getWarehouse(ctx.client, ctx.tenant.id, input.warehouseId);
    requireAccess(ctx, {
      module: "inventory",
      permission: "inventory.stock.create",
      branchId: warehouse.branchId,
    });
    const recorded = await recordOpeningStock(ctx.client, ctx.tenant.id, input);
    return { warehouseId: warehouse.id, lines: recorded.lines };
  });
  if (!result.ok) return result;
  refresh();
  redirect(`/stock?warehouseId=${result.data.warehouseId}&recorded=${result.data.lines}`);
}
