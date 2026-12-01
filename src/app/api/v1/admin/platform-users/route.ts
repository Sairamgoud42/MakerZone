// /api/v1/admin/platform-users (FR-SA-10)
//   GET   platform admins (any platform admin with MFA)
//   POST  { email, role, reason }  add an existing user (Super Admins; audited)
import { parseJson, route } from "@/lib/http";
import { addPlatformUserSchema } from "@/modules/saas";
import { addPlatformUser, getAdminContext, listPlatformUsers } from "@/modules/saas/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return { data: await listPlatformUsers(ctx.client) };
  },
  { name: "/api/v1/admin/platform-users" },
);

export const POST = route(
  async (request) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const userId = await addPlatformUser(
      ctx.client,
      await parseJson(request, addPlatformUserSchema),
    );
    return Response.json({ userId }, { status: 201 });
  },
  { name: "/api/v1/admin/platform-users" },
);
