// GET /api/v1/help/articles/{slug} → { slug, title, summary, body (Markdown),
// category, topics, publishedAt, updatedAt, related } (Task 12.3): one
// published article; a draft or an unknown one: 404. Public.
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { parseParams, route } from "@/lib/http";
import { HELP_SLUG } from "@/modules/support";
import { getHelpArticle } from "@/modules/support/server";

const paramsSchema = z.object({ slug: z.string().max(80).regex(HELP_SLUG) });

export const GET = route(
  async (_request, context: RouteContext<"/api/v1/help/articles/[slug]">) => {
    const { slug } = await parseParams(context.params, paramsSchema);
    const article = await getHelpArticle(slug);
    if (!article) throw new AppError("NOT_FOUND", { message: "Article not found." });
    return article;
  },
  { name: "/api/v1/help/articles/[slug]" },
);
