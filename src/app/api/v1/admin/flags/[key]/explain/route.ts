// GET /api/v1/admin/flags/{key}/explain?business={address} (FR-SA-12): is the
// flag on for that business, and which rule decided? Platform admins with MFA.
import { z } from "zod";

import { parseParams, parseQuery, route } from "@/lib/http";
import { FLAG_KEY } from "@/modules/saas";
import { explainFlag, getAdminContext } from "@/modules/saas/server";

const paramsSchema = z.object({ key: z.string().max(100).regex(FLAG_KEY) });
const querySchema = z.object({ business: z.string().trim().min(1).max(63) });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/admin/flags/[key]/explain">) => {
    const ctx = await getAdminContext(request);
    const { key } = await parseParams(context.params, paramsSchema);
    const { business } = parseQuery(request, querySchema);
    return explainFlag(ctx.client, key, business);
  },
  { name: "/api/v1/admin/flags/[key]/explain" },
);
