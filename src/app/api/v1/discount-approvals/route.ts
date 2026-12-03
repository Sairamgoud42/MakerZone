// POST /api/v1/discount-approvals { branchId, maxPercent? } (FR-CORE-09)
// A one-time approval code ("ABCD-EFGH") for a bill at that branch
// discounted by up to maxPercent (default 100), valid 15 minutes. The code
// is returned once and stored only as a hash. core.discount.approve in the
// branch.
import { parseJson, route } from "@/lib/http";
import { issueApprovalSchema } from "@/modules/core";
import { issueDiscountApproval } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, issueApprovalSchema);
    requireAccess(ctx, {
      module: "core",
      permission: "core.discount.approve",
      branchId: input.branchId,
    });
    const approval = await issueDiscountApproval(ctx.client, ctx.tenant.id, input);
    return Response.json(approval, { status: 201 });
  },
  { name: "/api/v1/discount-approvals" },
);
