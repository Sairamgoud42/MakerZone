// POST /api/v1/auth/logout (§19.2): ends the session on this device.
// Web: the cookie session (cookies are cleared). Mobile: the Bearer token's session.
import { route } from "@/lib/http";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { bearerToken } from "@/lib/supabase/request";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { signOut, signOutBearer } from "@/modules/auth/server";

export const POST = route(
  async (request) => {
    const meta = requestMetaFromHeaders(request.headers);
    const token = bearerToken(request);
    if (token) await signOutBearer(token, "local", meta);
    else await signOut(await createSupabaseServerClient(), "local", meta);
    return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  },
  { name: "/api/v1/auth/logout" },
);
