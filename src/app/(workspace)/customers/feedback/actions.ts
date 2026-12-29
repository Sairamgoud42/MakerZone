"use server";

// Feedback settings from the workspace (Task 11.7). Same guards and service as
// PUT /api/v1/feedback/settings; the database function checks again and audits.
import { refresh } from "next/cache";

import { runAction, type ActionResult } from "@/lib/http";
import { feedbackSettingsSchema } from "@/modules/crm";
import { setFeedbackSettings } from "@/modules/crm/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

export async function saveFeedbackSettingsAction(values: unknown): Promise<ActionResult> {
  return runAction("feedback.settings", async () => {
    const ctx = await getActionContext();
    const input = feedbackSettingsSchema.parse(values);
    requireAccess(ctx, { module: "crm", permission: "crm.note.update" });
    await setFeedbackSettings(ctx.client, ctx.tenant.id, input);
    refresh();
    return undefined;
  });
}
