// PUT /api/v1/admin/settings/{key} { value, reason } (FR-SA-11): change one
// setting; the value is checked for the key. Super Admins; audited.
import { revalidateTag } from "next/cache";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { parseJson, parseParams, route } from "@/lib/http";
import { isSettingKey, setSettingSchema } from "@/modules/saas";
import { getAdminContext, PLATFORM_NOTICE_TAG, setSetting } from "@/modules/saas/server";

const paramsSchema = z.object({ key: z.string().max(100) });

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/admin/settings/[key]">) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { key } = await parseParams(context.params, paramsSchema);
    if (!isSettingKey(key)) throw new AppError("NOT_FOUND", { message: "Unknown setting." });
    const { value, reason } = await parseJson(request, setSettingSchema);
    await setSetting(ctx.client, key, value, reason);
    if (key === "ops.maintenance_banner") revalidateTag(PLATFORM_NOTICE_TAG, "max");
    return undefined;
  },
  { name: "/api/v1/admin/settings/[key]" },
);
