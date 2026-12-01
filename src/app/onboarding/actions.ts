"use server";

// Create a business (§8.A steps 2, 3 and 5). Same service as POST
// /api/v1/tenants: provision_tenant() in one transaction. The new business
// becomes the active one, its welcome notifications go out and the rest of the
// setup continues in the wizard.
import { redirect } from "next/navigation";

import { runAction, type ActionResult } from "@/lib/http";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { dispatchSoon } from "@/modules/notifications/server";
import { provisionTenantSchema } from "@/modules/tenants";
import { provisionTenant, writeActiveContextCookies } from "@/modules/tenants/server";

export async function createBusinessAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("onboarding.create_business", async () => {
    const input = provisionTenantSchema.parse(values);
    const { tenantId } = await provisionTenant(await createSupabaseServerClient(), input);
    await writeActiveContextCookies({ tenantId, branchId: null });
    dispatchSoon();
    return undefined;
  });
  if (result.ok) redirect("/setup");
  return result;
}
