"use server";

// Module activation from the settings page (FR-BA-09). Same guard and service
// as PATCH /api/v1/modules/{key}; set_enabled_modules checks again.
import { refresh } from "next/cache";

import { runAction, type ActionResult } from "@/lib/http";
import { moduleToggleSchema } from "@/modules/tenants";
import { getActionContext, requireAccess, switchModule } from "@/modules/tenants/server";

export async function switchModuleAction(
  key: string,
  enabled: unknown,
): Promise<ActionResult<{ alsoOn: string[] }>> {
  return runAction("modules.switch", async () => {
    const ctx = await getActionContext();
    const input = moduleToggleSchema.parse({ enabled });
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.module.manage" });
    const result = await switchModule(ctx, key, input.enabled);
    refresh(); // navigation follows the enabled modules
    return { alsoOn: result.alsoOn };
  });
}
