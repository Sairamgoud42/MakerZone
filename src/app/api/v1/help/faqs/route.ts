// GET /api/v1/help/faqs?q=&category=&topic=&limit= → { data: [{ id, question,
// answer (Markdown), category, topics, updatedAt }] } (Task 12.3): published
// questions of a category, for a topic or matching a search. Public.
import { parseQuery, route } from "@/lib/http";
import { helpListQuerySchema } from "@/modules/support";
import { listHelpFaqs } from "@/modules/support/server";

export const GET = route(
  async (request) => ({ data: await listHelpFaqs(parseQuery(request, helpListQuerySchema)) }),
  { name: "/api/v1/help/faqs" },
);
