// /api/v1/admin/tenants/{id}/subscription/addons/{module} { reason } (FR-SA-06), Super Admins.
//   PUT     add the add-on module (priced from module_prices)
//   DELETE  remove it
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { addonChangeSchema, MODULE_KEY } from "@/modules/saas";
import { getAdminContext, setAddon } from "@/modules/saas/server";

const paramsSchema = z.object({ id: z.uuid(), module: z.string().regex(MODULE_KEY) });
type Context = RouteContext<"/api/v1/admin/tenants/[id]/subscription/addons/[module]">;
const NAME = "/api/v1/admin/tenants/[id]/subscription/addons/[module]";

function handler(enabled: boolean) {
  return route(
    async (request, context: Context) => {
      const ctx = await getAdminContext(request, { roles: ["super_admin"] });
      const { id, module } = await parseParams(context.params, paramsSchema);
      const { reason } = await parseJson(request, addonChangeSchema);
      await setAddon(ctx.client, id, module, enabled, reason);
      return undefined;
    },
    { name: NAME },
  );
}

export const PUT = handler(true);
export const DELETE = handler(false);
