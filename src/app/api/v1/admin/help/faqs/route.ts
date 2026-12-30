// POST /api/v1/admin/help/faqs { categoryId?, question, answer, status?,
// topics?, sort? } → 201 { id } (Task 12.3). Audited. Any platform admin
// with MFA.
import { revalidateTag } from "next/cache";

import { parseJson, route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { faqInputSchema } from "@/modules/support";
import { HELP_CENTRE_TAG, adminSaveFaq } from "@/modules/support/server";

export const POST = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    const input = await parseJson(request, faqInputSchema);
    const id = await adminSaveFaq(ctx.client, input);
    revalidateTag(HELP_CENTRE_TAG, "max");
    return Response.json({ id }, { status: 201 });
  },
  { name: "/api/v1/admin/help/faqs" },
);
