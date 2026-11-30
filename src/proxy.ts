// Runs before every page and API request (Next.js 16 "proxy", formerly middleware).
//  1. gives the request an id (reused by route(), the logger and responses)
//  2. refreshes the Supabase session cookies (Task 3.2)
// Authorization does NOT happen here: every route and action checks access
// itself (Next.js data-security guidance; Guard in Task 3.8).
// The hostname resolver joins here in Task 3.7.
import type { NextRequest } from "next/server";

import { REQUEST_ID_HEADER, resolveRequestId } from "@/lib/http/request-id";
import { refreshSession } from "@/lib/supabase/session";

export async function proxy(request: NextRequest) {
  const requestId = resolveRequestId(request.headers.get(REQUEST_ID_HEADER));
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(REQUEST_ID_HEADER, requestId);

  const response = await refreshSession(request, requestHeaders);
  response.headers.set(REQUEST_ID_HEADER, requestId);
  return response;
}

export const config = {
  matcher: [
    // Everything except static assets, image optimisation and the health check.
    "/((?!_next/static|_next/image|api/health|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml)$).*)",
  ],
};
