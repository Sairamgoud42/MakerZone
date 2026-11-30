// Runs before every page and API request (Next.js 16 "proxy", formerly middleware).
//  1. gives the request an id (reused by route(), the logger and responses)
//  2. resolves the Host header (Task 3.7, §18.1):
//       workspace / admin / marketing hosts → the app as usual
//       a business host (<slug>.<platform> or its verified custom domain)
//         → its public site, rewritten to /sites/<slug>/…
//       anything else → 404; a host never falls back to a business
//  3. refreshes the Supabase session cookies on platform hosts (Task 3.2)
// Authorization does NOT happen here: every route and action checks access
// itself (Next.js data-security guidance; Guard in Task 3.8).
import { NextResponse, type NextRequest } from "next/server";

import { HOST_KIND_HEADER, SITE_TENANT_HEADER } from "@/lib/http/host-headers";
import { REQUEST_ID_HEADER, resolveRequestId } from "@/lib/http/request-id";
import { refreshSession } from "@/lib/supabase/session";
import { resolveHost } from "@/modules/tenants/server";

const SITES_PREFIX = "/sites";

function notFound(requestId: string): NextResponse {
  return new NextResponse(
    '<!doctype html><meta charset="utf-8"><title>Not found</title>' +
      '<body style="font-family:system-ui;text-align:center;padding:4rem">' +
      "<h1>Site not found</h1><p>There is no business at this address.</p></body>",
    {
      status: 404,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        [REQUEST_ID_HEADER]: requestId,
      },
    },
  );
}

export async function proxy(request: NextRequest) {
  const requestId = resolveRequestId(request.headers.get(REQUEST_ID_HEADER));
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(REQUEST_ID_HEADER, requestId);
  // Only the proxy sets these; never trust a client's copy.
  requestHeaders.delete(HOST_KIND_HEADER);
  requestHeaders.delete(SITE_TENANT_HEADER);

  const host = await resolveHost(request.headers.get("host"));
  const { pathname } = request.nextUrl;
  const isSitesPath = pathname === SITES_PREFIX || pathname.startsWith(`${SITES_PREFIX}/`);

  if (host.kind === "unknown") return notFound(requestId);
  requestHeaders.set(HOST_KIND_HEADER, host.kind);

  if (host.kind === "tenant") {
    requestHeaders.set(SITE_TENANT_HEADER, host.site.tenantId);
    const url = request.nextUrl.clone();
    if (!pathname.startsWith("/api/")) {
      url.pathname = `${SITES_PREFIX}/${host.site.slug}${pathname === "/" ? "" : pathname}`;
    }
    const response = NextResponse.rewrite(url, { request: { headers: requestHeaders } });
    response.headers.set(REQUEST_ID_HEADER, requestId);
    return response;
  }

  // Business sites are reached through their own host only.
  if (isSitesPath) return notFound(requestId);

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
