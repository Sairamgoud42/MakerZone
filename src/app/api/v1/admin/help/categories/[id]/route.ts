// PUT /api/v1/admin/help/categories/{id} { slug, name, description?, sort? }
// → 204; DELETE → 204, or 409 while articles are in it (its questions stay,
// without a category) (Task 12.3). Audited. Any platform admin with MFA.
import { revalidateTag } from "next/cache";
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { helpCategoryInputSchema } from "@/modules/support";
import {
  HELP_CENTRE_TAG,
  adminDeleteHelpCategory,
  adminSaveHelpCategory,
} from "@/modules/support/server";

const paramsSchema = z.object({ id: z.uuid() });
type Context = RouteContext<"/api/v1/admin/help/categories/[id]">;

export const PUT = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, helpCategoryInputSchema);
    await adminSaveHelpCategory(ctx.client, input, id);
    revalidateTag(HELP_CENTRE_TAG, "max");
  },
  { name: "/api/v1/admin/help/categories/[id]" },
);

export const DELETE = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    await adminDeleteHelpCategory(ctx.client, id);
    revalidateTag(HELP_CENTRE_TAG, "max");
  },
  { name: "/api/v1/admin/help/categories/[id]" },
);
