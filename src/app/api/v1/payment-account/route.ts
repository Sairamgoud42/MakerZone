// /api/v1/payment-account (Task 10.6): the business's own Razorpay account,
// which its customers pay booking deposits into.
//   GET     { provider, keyId, mode, connectedAt } or null
//           (business_admin.settings.view)
//   PUT     { keyId, keySecret } → the account. The keys are tried with
//           Razorpay first (422 when refused); replaces any account before.
//           (business_admin.settings.manage)
//   DELETE  disconnect. 409 while booking rules ask for deposits or a deposit
//           is being paid. (business_admin.settings.manage)
// The key secret is kept in Vault and never sent back.
import { parseJson, route } from "@/lib/http";
import { paymentAccountSchema } from "@/modules/core";
import {
  connectPaymentAccount,
  disconnectPaymentAccount,
  getPaymentAccount,
} from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const NAME = "/api/v1/payment-account";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.view" });
    return getPaymentAccount(ctx.client, ctx.tenant.id);
  },
  { name: NAME },
);

export const PUT = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, paymentAccountSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.manage" });
    return connectPaymentAccount(ctx.client, ctx.tenant.id, input);
  },
  { name: NAME },
);

export const DELETE = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.manage" });
    await disconnectPaymentAccount(ctx.client, ctx.tenant.id);
    return undefined;
  },
  { name: NAME },
);
