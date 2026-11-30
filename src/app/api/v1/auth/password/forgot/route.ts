// POST /api/v1/auth/password/forgot (§19.2). Always 202: the answer never
// reveals whether the email is registered.
import { publicEnv } from "@/lib/env/public";
import { parseJson, route } from "@/lib/http";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { forgotPasswordSchema } from "@/modules/auth";
import { requestPasswordReset } from "@/modules/auth/server";

export const POST = route(
  async (request) => {
    const input = await parseJson(request, forgotPasswordSchema);
    const client = await createSupabaseServerClient();
    await requestPasswordReset(
      client,
      input,
      { redirectTo: `${publicEnv.NEXT_PUBLIC_APP_URL}/auth/confirm?next=/reset-password` },
      requestMetaFromHeaders(request.headers),
    );
    return Response.json(
      { status: "email_sent_if_registered" },
      { status: 202, headers: { "cache-control": "no-store" } },
    );
  },
  { name: "/api/v1/auth/password/forgot" },
);
