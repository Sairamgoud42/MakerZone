// POST /api/hooks/auth/send-email (Task 12.5): Supabase's Send Email Hook.
// Supabase Auth hands us each auth email and we send it, branded for a
// business's own team (see handleSendEmailHook). Supabase reads the answer:
//   200 {}                                   sent
//   4xx/5xx { error: { http_code, message } } always JSON (else Auth fails with 500)
//   401 bad signature · 400 not a hook payload, or too large · 500 not sent
// Without SUPABASE_AUTH_EMAIL_HOOK_SECRET: 404 (Supabase sends its own emails).
import { AppError } from "@/lib/errors";
import { readRawBody, route } from "@/lib/http";
import { handleSendEmailHook } from "@/modules/auth/server";

/** Supabase's payloads are at most 20 KB. */
const MAX_BODY_BYTES = 64 * 1024;

const hookError = (status: number, message: string) =>
  Response.json({ error: { http_code: status, message } }, { status });

export const POST = route(
  async (request) => {
    let rawBody: string;
    try {
      rawBody = await readRawBody(request, MAX_BODY_BYTES);
    } catch {
      return hookError(400, "The body is too large.");
    }
    const outcome = await handleSendEmailHook(rawBody, request.headers);
    if (!outcome) throw new AppError("NOT_FOUND");
    if (!outcome.ok) return hookError(outcome.status, outcome.message);
    return Response.json({});
  },
  { name: "/api/hooks/auth/send-email" },
);
