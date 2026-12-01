// /api/v1/admin/flags/{key} (FR-SA-12), Super Admins; audited.
//   PUT     { description?, type?, defaultEnabled?, moduleKey? }  create or edit
//   DELETE  { reason }  remove the flag (code treats unknown flags as off)
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { FLAG_KEY, reasonSchema, saveFlagSchema } from "@/modules/saas";
import { deleteFlag, getAdminContext, saveFlag } from "@/modules/saas/server";

const paramsSchema = z.object({ key: z.string().max(100).regex(FLAG_KEY) });
type Context = RouteContext<"/api/v1/admin/flags/[key]">;
const NAME = "/api/v1/admin/flags/[key]";

export const PUT = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { key } = await parseParams(context.params, paramsSchema);
    await saveFlag(ctx.client, key, await parseJson(request, saveFlagSchema));
    return undefined;
  },
  { name: NAME },
);

export const DELETE = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { key } = await parseParams(context.params, paramsSchema);
    const { reason } = await parseJson(request, reasonSchema);
    await deleteFlag(ctx.client, key, reason);
    return undefined;
  },
  { name: NAME },
);
