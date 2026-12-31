// /api/v1/data-exports, the active business's data exports (Task 12.6)
//   GET   the latest 10, newest first
//   POST  → 202 { id }: asks for an export of everything the business keeps
//         here; the job writes it (moments for a small business) and the
//         owner is told when it is ready. One at a time, 3 a day (409, 429).
// Owners only, past their authenticator (checked in the database, which
// audits). Works while the subscription is lapsed: the data is theirs.
import { route } from "@/lib/http";
import { listDataExports, requestDataExport, startDataExportSoon } from "@/modules/privacy/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

// The export started on request works up to 40 seconds after the response.
export const maxDuration = 60;

const ACCESS = {
  module: "business_admin",
  permission: "business_admin.settings.view",
  allowInactiveSubscription: true,
} as const;

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, ACCESS);
    return { exports: await listDataExports(ctx.client, ctx.tenant.id) };
  },
  { name: "/api/v1/data-exports" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, ACCESS);
    const id = await requestDataExport(ctx.client, ctx.tenant.id);
    startDataExportSoon();
    return Response.json({ id }, { status: 202 });
  },
  { name: "/api/v1/data-exports" },
);
