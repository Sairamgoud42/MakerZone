// /api/v1/modules (FR-BA-09), the active business's product modules
//   GET  each sellable / add-on module: on, off or not in the plan, what it
//        needs and which active modules need it (business_admin.module.view)
import { route } from "@/lib/http";
import { moduleStatuses } from "@/modules/tenants";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.module.view" });
    return { data: moduleStatuses(ctx) };
  },
  { name: "/api/v1/modules" },
);
