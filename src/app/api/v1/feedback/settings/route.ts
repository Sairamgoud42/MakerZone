// /api/v1/feedback/settings (FR-CRM-09, Task 11.7), with the CRM module
//   GET  { enabled, delayHours }: whether customers are asked for feedback
//        after a completed visit, and how many hours later (crm.note.view)
//   PUT  { enabled?, delayHours? (0–72) }: changes them (crm.note.update);
//        200 with the settings
import { parseJson, route } from "@/lib/http";
import { feedbackSettingsSchema } from "@/modules/crm";
import { getFeedbackSettings, setFeedbackSettings } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "crm", permission: "crm.note.view" });
    return getFeedbackSettings(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/feedback/settings" },
);

export const PUT = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, feedbackSettingsSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.update" });
    return setFeedbackSettings(ctx.client, ctx.tenant.id, input);
  },
  { name: "/api/v1/feedback/settings" },
);
