"use server";

// The business's Razorpay account from the settings page (Task 10.6). Same
// guard and services as /api/v1/payment-account; the database checks again.
import { refresh } from "next/cache";

import { runAction, type ActionResult } from "@/lib/http";
import { paymentAccountSchema } from "@/modules/core";
import { connectPaymentAccount, disconnectPaymentAccount } from "@/modules/core/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const MANAGE = { module: "business_admin", permission: "business_admin.settings.manage" } as const;

export async function connectPaymentAccountAction(values: unknown): Promise<ActionResult> {
  return runAction("payment_account.connect", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, MANAGE);
    await connectPaymentAccount(ctx.client, ctx.tenant.id, paymentAccountSchema.parse(values));
    refresh();
    return undefined;
  });
}

export async function disconnectPaymentAccountAction(): Promise<ActionResult> {
  return runAction("payment_account.disconnect", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, MANAGE);
    await disconnectPaymentAccount(ctx.client, ctx.tenant.id);
    refresh();
    return undefined;
  });
}
