// POST /api/v1/admin/help/articles { categoryId, slug, title, summary?, body,
// status?, topics?, sort? } → 201 { id } (Task 12.3): a draft unless status
// is published. Audited. Any platform admin with MFA.
import { revalidateTag } from "next/cache";

import { parseJson, route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { helpArticleInputSchema } from "@/modules/support";
import { HELP_CENTRE_TAG, adminSaveHelpArticle } from "@/modules/support/server";

export const POST = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    const input = await parseJson(request, helpArticleInputSchema);
    const id = await adminSaveHelpArticle(ctx.client, input);
    revalidateTag(HELP_CENTRE_TAG, "max");
    return Response.json({ id }, { status: 201 });
  },
  { name: "/api/v1/admin/help/articles" },
);
