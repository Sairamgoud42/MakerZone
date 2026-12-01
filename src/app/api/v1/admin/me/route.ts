// GET /api/v1/admin/me: the signed-in platform admin (§19.2 Super Admin API).
// 404 for anyone who is not an active platform admin; 403 MFA_REQUIRED until
// the session has passed two-step verification (aal2).
import { route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";

export const GET = route(
  async (request) => {
    const { userId, email, role } = await getAdminContext(request);
    return { userId, email, role };
  },
  { name: "/api/v1/admin/me" },
);
