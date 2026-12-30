// GET /api/v1/help/categories → { data: [{ slug, name, description, articleCount }] }
// (Task 12.3): the help centre's categories with something published, in
// order. Public: no sign-in.
import { route } from "@/lib/http";
import { listHelpCategories } from "@/modules/support/server";

export const GET = route(async () => ({ data: await listHelpCategories() }), {
  name: "/api/v1/help/categories",
});
