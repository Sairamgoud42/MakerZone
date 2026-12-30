// GET /api/v1/help/articles?q=&category=&topic=&limit= → { data: [{ slug,
// title, summary, category, topics, publishedAt, updatedAt }] } (Task 12.3):
// published articles of a category, for a topic (contextual help) or
// matching a search (best match first; 2 to 100 characters). Public.
import { parseQuery, route } from "@/lib/http";
import { helpListQuerySchema } from "@/modules/support";
import { listHelpArticles } from "@/modules/support/server";

export const GET = route(
  async (request) => ({
    data: await listHelpArticles(parseQuery(request, helpListQuerySchema)),
  }),
  { name: "/api/v1/help/articles" },
);
