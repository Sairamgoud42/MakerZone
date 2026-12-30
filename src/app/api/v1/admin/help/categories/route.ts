// POST /api/v1/admin/help/categories { slug, name, description?, sort? }
// → 201 { id } (Task 12.3). Audited. Any platform admin with MFA.
import { revalidateTag } from "next/cache";

import { parseJson, route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { helpCategoryInputSchema } from "@/modules/support";
import { HELP_CENTRE_TAG, adminSaveHelpCategory } from "@/modules/support/server";

export const POST = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    const input = await parseJson(request, helpCategoryInputSchema);
    const id = await adminSaveHelpCategory(ctx.client, input);
    revalidateTag(HELP_CENTRE_TAG, "max");
    return Response.json({ id }, { status: 201 });
  },
  { name: "/api/v1/admin/help/categories" },
);
