// POST /api/v1/auth/logout-all (§19.2): ends every session of the user on all
// devices (revokes all refresh tokens). Access tokens already issued stay valid
// until they expire (at most the JWT lifetime, 1 hour).
import { route } from "@/lib/http";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { bearerToken } from "@/lib/supabase/request";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { signOut, signOutBearer } from "@/modules/auth/server";

export const POST = route(
  async (request) => {
    const meta = requestMetaFromHeaders(request.headers);
    const token = bearerToken(request);
    if (token) await signOutBearer(token, "global", meta);
    else await signOut(await createSupabaseServerClient(), "global", meta);
    return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  },
  { name: "/api/v1/auth/logout-all" },
);
