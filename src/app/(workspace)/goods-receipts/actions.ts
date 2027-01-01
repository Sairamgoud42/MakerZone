"use server";

// Goods receipts from the workspace pages (FR-INV-04). Same guard and service
// as POST /api/v1/goods-receipts; the database checks again (at the
// warehouse's branch), moves the stock and audits.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { runAction, type ActionResult } from "@/lib/http";
import { createGoodsReceiptSchema } from "@/modules/inventory";
import { createGoodsReceipt } from "@/modules/inventory/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

export async function createGoodsReceiptAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("goods_receipts.create", async () => {
    const ctx = await getActionContext();
    const input = createGoodsReceiptSchema.parse(values);
    requireAccess(ctx, { module: "inventory", permission: "inventory.stock.create" });
    return createGoodsReceipt(ctx.client, ctx.tenant.id, input);
  });
  if (!result.ok) return result;
  refresh();
  redirect(`/goods-receipts/${result.data.id}?created=1`);
}
