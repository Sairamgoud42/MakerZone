// GET /api/v1/admin/help/articles/{id} → the article with its body, draft or
// published; PUT { categoryId, slug, title, summary?, body, status?, topics?,
// sort? } → 204 (publishing the first time dates it); DELETE → 204
// (Task 12.3). Audited. Any platform admin with MFA.
import { revalidateTag } from "next/cache";
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { helpArticleInputSchema } from "@/modules/support";
import {
  HELP_CENTRE_TAG,
  adminDeleteHelpArticle,
  adminGetHelpArticle,
  adminSaveHelpArticle,
} from "@/modules/support/server";

const paramsSchema = z.object({ id: z.uuid() });
type Context = RouteContext<"/api/v1/admin/help/articles/[id]">;

export const GET = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    return adminGetHelpArticle(ctx.client, id);
  },
  { name: "/api/v1/admin/help/articles/[id]" },
);

export const PUT = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, helpArticleInputSchema);
    await adminSaveHelpArticle(ctx.client, input, id);
    revalidateTag(HELP_CENTRE_TAG, "max");
  },
  { name: "/api/v1/admin/help/articles/[id]" },
);

export const DELETE = route(
  async (request, context: Context) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    await adminDeleteHelpArticle(ctx.client, id);
    revalidateTag(HELP_CENTRE_TAG, "max");
  },
  { name: "/api/v1/admin/help/articles/[id]" },
);
