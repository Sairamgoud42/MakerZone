"use server";

// The web tenant/branch switcher. Same schema and service as
// PUT /api/v1/me/active-context; the choice is remembered in cookies, and
// setting them re-renders the page with the new context.
import { AppError } from "@/lib/errors";
import { runAction, type ActionResult } from "@/lib/http";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { switchContextSchema, type ActiveContext } from "@/modules/tenants";
import { switchActiveContext, writeActiveContextCookies } from "@/modules/tenants/server";

export async function switchWorkspaceAction(values: unknown): Promise<ActionResult<ActiveContext>> {
  return runAction("tenants.switch-context", async () => {
    const input = switchContextSchema.parse(values);
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase.auth.getClaims();
    if (!data?.claims) throw new AppError("UNAUTHENTICATED");

    const active = await switchActiveContext(supabase, input);
    await writeActiveContextCookies(active);
    return active;
  });
}
