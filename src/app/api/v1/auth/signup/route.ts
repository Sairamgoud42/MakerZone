// POST /api/v1/auth/signup: owner registration (§19.2). Sends the verification email.
import { publicEnv } from "@/lib/env/public";
import { parseJson, route } from "@/lib/http";
import { createSupabaseClientForRequest } from "@/lib/supabase/request";
import { signUpSchema } from "@/modules/auth";
import { signUp } from "@/modules/auth/server";

export const POST = route(
  async (request) => {
    const input = await parseJson(request, signUpSchema);
    const client = await createSupabaseClientForRequest(request);
    const result = await signUp(client, input, {
      emailRedirectTo: `${publicEnv.NEXT_PUBLIC_APP_URL}/auth/confirm?next=/`,
    });
    return Response.json(result, { status: 201, headers: { "cache-control": "no-store" } });
  },
  { name: "/api/v1/auth/signup" },
);
