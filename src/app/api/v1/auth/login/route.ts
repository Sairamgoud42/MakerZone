// POST /api/v1/auth/login (§19.2). Sets the web session cookies and returns
// the tokens for Bearer clients (mobile, §19.1).
import { parseJson, route } from "@/lib/http";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { signInSchema } from "@/modules/auth";
import { signIn } from "@/modules/auth/server";

export const POST = route(
  async (request) => {
    const input = await parseJson(request, signInSchema);
    // Always the cookie client: a login starts a new session.
    const client = await createSupabaseServerClient();
    const { user, session } = await signIn(client, input, requestMetaFromHeaders(request.headers));

    return Response.json(
      {
        user,
        session: {
          access_token: session.access_token,
          refresh_token: session.refresh_token,
          token_type: session.token_type,
          expires_at: session.expires_at,
        },
      },
      { headers: { "cache-control": "no-store" } },
    );
  },
  { name: "/api/v1/auth/login" },
);
