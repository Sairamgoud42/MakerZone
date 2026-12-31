// /api/v1/account-deletion, deleting the active business (Task 12.7)
//   GET     { confirmWith, graceDays, deletion }: the latest deletion, and
//           the web address name to type to ask for one
//   POST    { confirm, reason? } → 201 the deletion, 30 days ahead; the plan
//           stops renewing and the owners are told (422 when confirm isn't
//           the web address name, 409 when one is already scheduled)
//   DELETE  cancels it, until it starts (404 when none, 409 once started)
// Owners only, past their authenticator (checked in the database, which
// keeps the deletion audit). Works while the subscription is lapsed.
import { parseJson, route } from "@/lib/http";
import { dispatchSoon } from "@/modules/notifications/server";
import { requestAccountDeletionSchema } from "@/modules/privacy";
import {
  cancelAccountDeletion,
  getAccountDeletion,
  requestAccountDeletion,
} from "@/modules/privacy/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const VIEW = {
  module: "business_admin",
  permission: "business_admin.settings.view",
  allowInactiveSubscription: true,
} as const;
const MANAGE = { ...VIEW, permission: "business_admin.settings.manage" } as const;

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, VIEW);
    return getAccountDeletion(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/account-deletion" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, MANAGE);
    const input = await parseJson(request, requestAccountDeletionSchema);
    const deletion = await requestAccountDeletion(ctx.client, ctx.tenant.id, input);
    dispatchSoon(); // the owners' emails
    return Response.json(deletion, { status: 201 });
  },
  { name: "/api/v1/account-deletion" },
);

export const DELETE = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, MANAGE);
    const deletion = await cancelAccountDeletion(ctx.client, ctx.tenant.id);
    dispatchSoon();
    return deletion;
  },
  { name: "/api/v1/account-deletion" },
);
