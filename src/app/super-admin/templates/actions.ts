"use server";

// A platform notification template from the admin page (Super Admins). Same
// service as PATCH /api/v1/admin/notification-templates/{id}.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { platformTemplateInputSchema } from "@/modules/notifications";
import { adminSaveNotificationTemplate } from "@/modules/notifications/server";

import { requireAdminAction } from "../_lib/require-admin-action";

export async function saveTemplateAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("admin.templates.save", async () => {
    const ctx = await requireAdminAction(["super_admin"]);
    const templateId = z.uuid().parse(id);
    const input = platformTemplateInputSchema.parse(values);
    await adminSaveNotificationTemplate(ctx.client, templateId, input);
    refresh();
    return undefined;
  });
}
