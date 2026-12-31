// Runs before every page and API request (Next.js 16 "proxy", formerly middleware).
//  1. gives the request an id (reused by route(), the logger and responses)
//  2. resolves the Host header (Task 3.7, §18.1):
//       workspace / marketing hosts → the app as usual
//       admin.<platform> → the Super Admin portal, rewritten to /super-admin/…
//         (sign-in pages and APIs are served as they are) (Task 4.1)
//       help.<platform> → the help centre, rewritten to /help/… (Task 12.3)
//       a business host (<slug>.<platform> or its working custom domain)
//         → its public site, rewritten to /sites/<slug>/…; page visits go to
//         its main address first when it has made a custom domain the main
//         one (Task 12.4)
//       anything else → 404; a host never falls back to a business
//  3. refreshes the Supabase session cookies on platform hosts (Task 3.2)
// Authorization does NOT happen here: every route and action checks access
// itself (Next.js data-security guidance; Guard in Task 3.8).
import { NextResponse, type NextRequest } from "next/server";

import { HOST_KIND_HEADER, SITE_TENANT_HEADER } from "@/lib/http/host-headers";
import { PRIMARY_REDIRECT_CACHE, primaryHostRedirect } from "@/lib/http/primary-host";
import { REQUEST_ID_HEADER, resolveRequestId } from "@/lib/http/request-id";
import { refreshSession } from "@/lib/supabase/session";
import { resolveHost } from "@/modules/tenants/server";

const SITES_PREFIX = "/sites";
const ADMIN_PREFIX = "/super-admin";
/** Served on the admin host as they are: sign-in pages, the legal pages and API routes. */
const ADMIN_PASSTHROUGH = /^\/(api|auth|login|forgot-password|reset-password|legal)(\/|$)/;
const HELP_PREFIX = "/help";
/** Served on the help host as they are: the help centre's own links, the legal pages and API routes. */
const HELP_PASSTHROUGH = /^\/(api|help|legal)(\/|$)/;

const under = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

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

  if (host.kind === "unknown") return notFound(requestId);
  requestHeaders.set(HOST_KIND_HEADER, host.kind);

  if (host.kind === "tenant") {
    const redirectTo = primaryHostRedirect(
      {
        method: request.method,
        protocol: request.nextUrl.protocol,
        hostname: host.hostname,
        port: /:(\d+)$/.exec(request.headers.get("host") ?? "")?.[1] ?? "",
        pathname,
        search: request.nextUrl.search,
      },
      host.site.primaryHostname,
    );
    if (redirectTo) {
      const response = NextResponse.redirect(redirectTo, 301);
      response.headers.set("cache-control", PRIMARY_REDIRECT_CACHE);
      response.headers.set(REQUEST_ID_HEADER, requestId);
      return response;
    }
    requestHeaders.set(SITE_TENANT_HEADER, host.site.tenantId);
    const url = request.nextUrl.clone();
    if (!pathname.startsWith("/api/")) {
      url.pathname = `${SITES_PREFIX}/${host.site.slug}${pathname === "/" ? "" : pathname}`;
    }
    const response = NextResponse.rewrite(url, { request: { headers: requestHeaders } });
    response.headers.set(REQUEST_ID_HEADER, requestId);
    return response;
  }

  // Business sites and the admin portal are reached through their own hosts only.
  if (under(pathname, SITES_PREFIX) || under(pathname, ADMIN_PREFIX)) return notFound(requestId);

  let rewriteTo: URL | undefined;
  if (host.kind === "admin" && !ADMIN_PASSTHROUGH.test(pathname)) {
    rewriteTo = request.nextUrl.clone();
    rewriteTo.pathname = `${ADMIN_PREFIX}${pathname === "/" ? "" : pathname}`;
  }
  if (
    host.kind === "marketing" &&
    host.hostname.startsWith("help.") &&
    !HELP_PASSTHROUGH.test(pathname)
  ) {
    rewriteTo = request.nextUrl.clone();
    rewriteTo.pathname = `${HELP_PREFIX}${pathname === "/" ? "" : pathname}`;
  }
  const response = await refreshSession(request, requestHeaders, rewriteTo);
  response.headers.set(REQUEST_ID_HEADER, requestId);
  return response;
}

export const config = {
  matcher: [
    // Everything except static assets, image optimisation and the health checks
    // (/api/health and /api/health/ready).
    "/((?!_next/static|_next/image|api/health|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml)$).*)",
  ],
};
