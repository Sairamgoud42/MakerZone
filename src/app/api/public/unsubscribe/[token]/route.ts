// /api/public/unsubscribe/{token} (Task 12.8): the List-Unsubscribe address
// of a marketing email, on the business's own host.
//   POST  one-click unsubscribe (RFC 8058): the mail app posts
//         "List-Unsubscribe=One-Click" without the customer opening a page.
//         Marketing consent is withdrawn (recorded as from the link); 200.
//         404 for a link of another business or an expired one.
//   GET   a mail app that opens the address instead: 303 to the page
//         where the customer chooses (opening it changes nothing).
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { parseParams, route } from "@/lib/http";
import { SITE_TENANT_HEADER } from "@/lib/http/host-headers";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { consentTokenSchema } from "@/modules/privacy";
import { setConsentPreferences } from "@/modules/privacy/server";

const paramsSchema = z.object({ token: consentTokenSchema });

function siteTenant(request: Request): string {
  const tenantId = request.headers.get(SITE_TENANT_HEADER);
  if (!tenantId) throw new AppError("NOT_FOUND", { message: "This link isn't right." });
  return tenantId;
}

export const POST = route(
  async (request, context: RouteContext<"/api/public/unsubscribe/[token]">) => {
    const tenantId = siteTenant(request);
    const { token } = await parseParams(context.params, paramsSchema);
    await setConsentPreferences(
      tenantId,
      token,
      { marketing: false },
      { ip: requestMetaFromHeaders(request.headers).ip },
    );
    return new Response("Unsubscribed.", {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  },
  { name: "/api/public/unsubscribe/[token]" },
);

export const GET = route(
  async (request, context: RouteContext<"/api/public/unsubscribe/[token]">) => {
    siteTenant(request);
    const { token } = await parseParams(context.params, paramsSchema);
    return new Response(null, {
      status: 303,
      headers: { location: `/unsubscribe/${token}`, "cache-control": "no-store" },
    });
  },
  { name: "/api/public/unsubscribe/[token]" },
);
