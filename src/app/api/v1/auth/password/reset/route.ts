// POST /api/v1/auth/password/reset (§19.2): sets a new password for the
// signed-in user (session from the reset link, or a Bearer token).
import { parseJson, route } from "@/lib/http";
import { createSupabaseClientForRequest } from "@/lib/supabase/request";
import { resetPasswordSchema } from "@/modules/auth";
import { updatePassword } from "@/modules/auth/server";

export const POST = route(
  async (request) => {
    const input = await parseJson(request, resetPasswordSchema);
    const client = await createSupabaseClientForRequest(request);
    await updatePassword(client, input);
    return Response.json(
      { status: "password_updated" },
      { headers: { "cache-control": "no-store" } },
    );
  },
  { name: "/api/v1/auth/password/reset" },
);
