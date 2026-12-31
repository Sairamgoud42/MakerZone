// GET /api/v1/admin/domains?status=&q=&page= → { items, total, page, pageSize,
// counts } (Task 12.4): every business's custom domains, 50 a page. status:
// all (default), problems (with an error, or not in use), or one status; q
// searches the domain and the business. Any platform admin with MFA.
import { parseQuery, route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { adminDomainsQuerySchema } from "@/modules/tenants";
import { adminListDomains } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return adminListDomains(ctx.client, parseQuery(request, adminDomainsQuerySchema));
  },
  { name: "/api/v1/admin/domains" },
);
