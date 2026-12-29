import type { RequestContext } from "@/modules/tenants/server";

/**
 * Whether they may see more than their own commission, and so the rules. The
 * context doesn't say that a permission is only for one's own; roles that see
 * everyone's also download or manage it. The database decides what is shown.
 */
export const seesEveryone = (ctx: RequestContext): boolean =>
  ctx.permissions.has("salon.commission.view") &&
  (ctx.permissions.has("salon.commission.export") ||
    ctx.permissions.has("salon.commission.manage"));
