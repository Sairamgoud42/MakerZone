// /api/public/consent/{token} (Task 12.8): the choices behind a marketing
// message's link. On the business's own host only (see /api/public/booking);
// 404 for a link of any other business, or an expired one (400 days).
//   GET  { data: { businessName, customerName, marketing, channels } }
//   PUT  { marketing?, email?, sms?, whatsapp? } → { data }: what changes,
//        recorded in the business's consent record as from the link.
//        422 for a channel the business doesn't use; 429 RATE_LIMITED
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { parseJson, parseParams, route } from "@/lib/http";
import { SITE_TENANT_HEADER } from "@/lib/http/host-headers";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { consentChoicesSchema, consentTokenSchema } from "@/modules/privacy";
import { getConsentPreferences, setConsentPreferences } from "@/modules/privacy/server";

const paramsSchema = z.object({ token: consentTokenSchema });

function site(request: Request) {
  const tenantId = request.headers.get(SITE_TENANT_HEADER);
  if (!tenantId) throw new AppError("NOT_FOUND", { message: "This link isn't right." });
  return { tenantId, caller: { ip: requestMetaFromHeaders(request.headers).ip } };
}

export const GET = route(
  async (request, context: RouteContext<"/api/public/consent/[token]">) => {
    const { tenantId, caller } = site(request);
    const { token } = await parseParams(context.params, paramsSchema);
    return { data: await getConsentPreferences(tenantId, token, caller) };
  },
  { name: "/api/public/consent/[token]" },
);

export const PUT = route(
  async (request, context: RouteContext<"/api/public/consent/[token]">) => {
    const { tenantId, caller } = site(request);
    const { token } = await parseParams(context.params, paramsSchema);
    const choices = await parseJson(request, consentChoicesSchema);
    return { data: await setConsentPreferences(tenantId, token, choices, caller) };
  },
  { name: "/api/public/consent/[token]" },
);
