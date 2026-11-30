// GET /auth/confirm: target of every auth email link (confirm sign-up, reset
// password, invitation). Starts the session, then redirects to a same-site path.
//   ?code=…                    PKCE link (same browser that started the flow)
//   ?token_hash=…&type=…       works on any device (token_hash email template)
//   &next=/path                where to go afterwards (only our own paths)
import { z } from "zod";

import { publicEnv } from "@/lib/env/public";
import { route, safeNextPath } from "@/lib/http";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { logger } from "@/lib/logger";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { EMAIL_OTP_TYPES } from "@/modules/auth";
import { verifyEmailLink, type EmailLink } from "@/modules/auth/server";

const querySchema = z.union([
  z.object({ code: z.string().min(1) }),
  z.object({ token_hash: z.string().min(1), type: z.enum(EMAIL_OTP_TYPES) }),
]);

function redirectTo(path: string) {
  return new Response(null, {
    status: 303,
    headers: {
      location: new URL(path, publicEnv.NEXT_PUBLIC_APP_URL).toString(),
      "cache-control": "no-store",
    },
  });
}

export const GET = route(
  async (request) => {
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const parsed = querySchema.safeParse(params);
    if (!parsed.success) return redirectTo("/login?error=invalid_link");

    const link: EmailLink =
      "code" in parsed.data
        ? { code: parsed.data.code }
        : { tokenHash: parsed.data.token_hash, type: parsed.data.type };

    try {
      await verifyEmailLink(
        await createSupabaseServerClient(),
        link,
        requestMetaFromHeaders(request.headers),
      );
    } catch (error) {
      logger.info("email link rejected", { err: error });
      return redirectTo("/login?error=link_expired");
    }

    const fallback =
      "type" in parsed.data && parsed.data.type === "recovery" ? "/reset-password" : "/";
    return redirectTo(safeNextPath(params.next, fallback));
  },
  { name: "/auth/confirm" },
);
