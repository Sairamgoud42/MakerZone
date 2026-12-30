// POST /api/v1/domains/{id}/check → the domain (Task 12.4,
// business_admin.settings.manage): checks it now instead of at its next
// scheduled check, at most every 30 seconds (429 RATE_LIMITED).
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { parseParams, route } from "@/lib/http";
import {
  checkDomainNow,
  getRequestContext,
  listCustomDomains,
  requestDomainCheck,
  requireAccess,
} from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/domains/[id]/check">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.manage" });
    await requestDomainCheck(ctx.client, ctx.tenant.id, id);
    await checkDomainNow(id);
    const { domains } = await listCustomDomains(ctx.client, ctx.tenant.id);
    const domain = domains.find((d) => d.id === id);
    if (!domain) throw new AppError("NOT_FOUND", { message: "Domain not found." });
    return domain;
  },
  { name: "/api/v1/domains/[id]/check" },
);
