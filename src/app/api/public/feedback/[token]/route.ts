// /api/public/feedback/{token} (FR-CRM-09, Task 11.7): the link a customer
// was sent after a visit. On a business's own host only (see
// /api/public/booking); 404 for a link of any other business.
//   GET   { data }: the visit it is about and the answer given, if any
//   POST  { rating (1–5), comment? }: the customer's answer, which can be
//         changed until the link expires (30 days; 409 after); 204.
//         429 RATE_LIMITED (Retry-After)
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { parseJson, parseParams, route } from "@/lib/http";
import { SITE_TENANT_HEADER } from "@/lib/http/host-headers";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { feedbackTokenSchema, submitFeedbackSchema } from "@/modules/crm";
import { getFeedbackRequest, submitFeedback } from "@/modules/crm/server";

const paramsSchema = z.object({ token: feedbackTokenSchema });

function site(request: Request) {
  const tenantId = request.headers.get(SITE_TENANT_HEADER);
  if (!tenantId) throw new AppError("NOT_FOUND", { message: "This feedback link isn't right." });
  return { tenantId, caller: { ip: requestMetaFromHeaders(request.headers).ip } };
}

export const GET = route(
  async (request, context: RouteContext<"/api/public/feedback/[token]">) => {
    const { tenantId, caller } = site(request);
    const { token } = await parseParams(context.params, paramsSchema);
    return { data: await getFeedbackRequest(tenantId, token, caller) };
  },
  { name: "/api/public/feedback/[token]" },
);

export const POST = route(
  async (request, context: RouteContext<"/api/public/feedback/[token]">) => {
    const { tenantId, caller } = site(request);
    const { token } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, submitFeedbackSchema);
    await submitFeedback(tenantId, token, input, caller);
  },
  { name: "/api/public/feedback/[token]" },
);
